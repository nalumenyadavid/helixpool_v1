import crypto from 'node:crypto';
import { and, asc, desc, eq, getTableColumns, gt, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  intakeLineItems,
  intakeRequests,
  orderIssues,
  poolingSettings,
  supplierAliases,
  supplierLinks,
  suppliers,
  weeklyPoolEvents,
  weeklyPoolItems,
  weeklyPoolMembers,
  weeklyPoolReceipts,
  weeklyPools,
} from '../db/schema.ts';
import { readConfig, type BusinessConfig } from '../lib/business.ts';
import { guessTax, round2 } from '../lib/landedCost.ts';
import {
  classifyItem,
  packageLabel,
  planPackages,
  type Dimensions,
  type Hazard,
  type ShareBy,
  type Temperature,
} from '../lib/poolingEngine.ts';
import { DAY_MS, EDITABLE_STAGES, nextStage, nextWindow, type PoolStage } from '../lib/poolLifecycle.ts';
import {
  buildPoolView,
  makeQuote,
  memberPoolView,
  toPlanItem,
  type IssueKind,
  type ItemData,
  type MemberData,
  type PermitRecord,
  type PoolView,
  type Quote,
} from '../lib/poolView.ts';
import { stageMessage } from '../lib/stageMessages.ts';
import { cleanReply, demandSummary, supplierOrderView, type SupplierReply } from '../lib/supplierOrder.ts';
import { findSupplier, supplierKey } from '../lib/supplierMatching.ts';
import { type EndUse } from '../lib/ugandaPermits.ts';
import { deliverViaWaterfall } from '../notifications/service.ts';
import { PoolError, sha256 } from './http.ts';
import { approvedPaymentDetails } from './staff.ts';

export { PoolError };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PoolRow = typeof weeklyPools.$inferSelect;
type MemberRow = typeof weeklyPoolMembers.$inferSelect;
type ItemRow = typeof weeklyPoolItems.$inferSelect;

const parseList = (json: string) => JSON.parse(json) as string[];
const parseDims = (json: string | null) => (json ? (JSON.parse(json) as Dimensions) : null);

const itemData = (row: ItemRow): ItemData => ({
  id: row.id, memberId: row.memberId, productName: row.productName, sku: row.sku, quantity: row.quantity,
  unitPriceUsd: row.unitPriceUsd, priceConfirmed: row.priceConfirmed, unitWeightG: row.unitWeightG,
  weightEstimated: row.weightEstimated, dims: parseDims(row.dimsJson), temperature: row.temperature as Temperature,
  hazard: row.hazard as Hazard, needsReview: row.needsReview, reviewReasons: parseList(row.reviewReasonsJson),
  reasons: parseList(row.reasonsJson), care: parseList(row.careJson), note: row.note, endUse: row.endUse as EndUse,
  hsCode: row.hsCode, dutyPct: row.dutyPct, vatExempt: row.vatExempt, levyExempt: row.levyExempt,
  taxConfirmed: row.taxConfirmed, permits: JSON.parse(row.permitsJson) as Record<string, PermitRecord>,
});
const memberData = (row: MemberRow): MemberData => ({
  id: row.id, userId: row.userId, name: row.name, institution: row.institution, email: row.email, phone: row.phone,
  deliveryCity: row.deliveryCity, tin: row.tin, maxFreightUsd: row.maxFreightUsd, withholdingExempt: row.withholdingExempt,
  contactVerified: row.contactVerified, quote: row.quoteJson ? (JSON.parse(row.quoteJson) as Quote) : null,
});

// ============================================================================
// Weekly rhythm
// ============================================================================

export interface Settings { cycleDays: number; shareBy: ShareBy; config: BusinessConfig }
export async function getSettings(tx: Tx | typeof db = db): Promise<Settings> {
  const [row] = await tx.select().from(poolingSettings).where(eq(poolingSettings.id, 1));
  return {
    cycleDays: row?.cycleDays ?? 7,
    shareBy: (row?.shareBy as ShareBy) ?? 'packed',
    config: readConfig(JSON.parse(row?.configJson ?? '{}')),
  };
}

export async function updateConfig(raw: unknown) {
  await db.transaction(async (tx) => {
    await tx.select().from(poolingSettings).where(eq(poolingSettings.id, 1)).for('update');
    const { config } = await getSettings(tx);
    let next: BusinessConfig;
    try {
      next = readConfig(raw, config);
    } catch (err) {
      throw new PoolError(400, err instanceof Error ? err.message : 'Those settings are not valid.');
    }
    await tx.update(poolingSettings).set({ configJson: JSON.stringify(next) }).where(eq(poolingSettings.id, 1));
  });
}

/** A new sharing rule applies to open pools and later ones; closed pools keep the rule they had. */
export async function updateSettings(patch: { cycleDays?: number; shareBy?: ShareBy }) {
  await db.transaction(async (tx) => {
    await tx.update(poolingSettings).set(patch).where(eq(poolingSettings.id, 1));
    if (patch.shareBy) {
      await tx.update(weeklyPools).set({ shareBy: patch.shareBy }).where(eq(weeklyPools.stage, 'open'));
    }
  });
}

async function openPool(tx: Tx | typeof db, supplier: { id: number; name: string }, opensAt: Date, closesAt: Date) {
  const { shareBy } = await getSettings(tx);
  const [created] = await tx
    .insert(weeklyPools)
    .values({ poolCode: crypto.randomUUID(), supplierId: supplier.id, opensAt, closesAt, shareBy })
    .onConflictDoNothing()
    .returning({ id: weeklyPools.id });
  if (!created) return; // another request opened it first
  const prefix = supplierKey(supplier.name).toUpperCase().slice(0, 8) || 'POOL';
  await tx
    .update(weeklyPools)
    .set({ poolCode: `${prefix}-${String(created.id).padStart(4, '0')}` })
    .where(eq(weeklyPools.id, created.id));
}

/** Close an open pool and immediately open the next, empty one for the same supplier. */
async function closeAndReopen(tx: Tx, pool: PoolRow, now: Date, cycleDays: number, early: boolean) {
  const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, pool.supplierId));
  await tx
    .update(weeklyPools)
    .set({ stage: 'closed', closedAt: now, updatedAt: now })
    .where(eq(weeklyPools.id, pool.id));
  await logEvent(tx, pool.id, 'stage', early ? 'Closed early by the admin team' : 'Closed on schedule');
  const window = early
    ? { opensAt: now, closesAt: new Date(now.getTime() + cycleDays * DAY_MS) }
    : nextWindow(pool.closesAt, cycleDays, now);
  await openPool(tx, supplier, window.opensAt, window.closesAt);
}

/**
 * Close every pool whose time is up, whatever its size, and make sure each supplier has an open
 * one. Runs every minute and before each pooling request, so the deadline holds even if the
 * server was asleep when it passed.
 */
export async function rollPools(now = new Date()): Promise<void> {
  const { cycleDays } = await getSettings();
  const due = await db
    .select({ id: weeklyPools.id })
    .from(weeklyPools)
    .where(and(eq(weeklyPools.stage, 'open'), lte(weeklyPools.closesAt, now)));

  for (const { id } of due) {
    const closed = await db.transaction(async (tx) => {
      const pool = await lockPool(tx, id);
      if (pool.stage !== 'open' || pool.closesAt > now) return false;
      const items = await activeItems(tx, id);
      if (items.length === 0) {
        // Nobody ordered: keep the same empty pool and move it to the next window.
        await tx
          .update(weeklyPools)
          .set({ ...nextWindow(pool.closesAt, cycleDays, now), updatedAt: now })
          .where(eq(weeklyPools.id, id));
        return false;
      }
      await closeAndReopen(tx, pool, now, cycleDays, false);
      return true;
    });
    if (closed) await notifyStage(id, 'closed');
  }

  const [allSuppliers, aliases, open] = await Promise.all([
    db.select().from(suppliers),
    db.select().from(supplierAliases),
    db.select({ supplierId: weeklyPools.supplierId }).from(weeklyPools).where(eq(weeklyPools.stage, 'open')),
  ]);
  const haveOpen = new Set(open.map((p) => p.supplierId));
  for (const supplier of allSuppliers) {
    if (haveOpen.has(supplier.id)) continue;
    // Spelled-differently duplicates and merged suppliers share the main supplier's pool.
    if (findSupplier(supplier.name, allSuppliers, aliases)?.id !== supplier.id) continue;
    await openPool(db, supplier, now, new Date(now.getTime() + cycleDays * DAY_MS));
  }
}

async function lockPool(tx: Tx, poolId: number): Promise<PoolRow> {
  const [pool] = await tx.select().from(weeklyPools).where(eq(weeklyPools.id, poolId)).for('update');
  if (!pool) throw new PoolError(404, 'Pool not found.');
  return pool;
}

function activeItems(tx: Tx | typeof db, poolId: number): Promise<ItemRow[]> {
  return tx
    .select()
    .from(weeklyPoolItems)
    .where(and(eq(weeklyPoolItems.poolId, poolId), eq(weeklyPoolItems.status, 'active')))
    .orderBy(asc(weeklyPoolItems.id));
}

async function logEvent(tx: Tx | typeof db, poolId: number, kind: string, message: string) {
  await tx.insert(weeklyPoolEvents).values({ poolId, kind, message });
}

// ============================================================================
// Sorting into packages
// ============================================================================

/** Re-plan a pool's packages after any change and record every item that moved. */
async function reshuffle(tx: Tx, poolId: number): Promise<void> {
  const items = await activeItems(tx, poolId);
  const plan = planPackages(items.map((i) => toPlanItem(itemData(i))));
  for (const item of items) {
    const key = plan.packageKeyByItem.get(item.id)!;
    if (key === item.packageKey) continue;
    await tx.update(weeklyPoolItems).set({ packageKey: key }).where(eq(weeklyPoolItems.id, item.id));
    await logEvent(
      tx,
      poolId,
      'packing',
      item.packageKey
        ? `Moved "${item.productName}" from ${packageLabel(item.packageKey)} to ${packageLabel(key)}`
        : `Sorted "${item.productName}" into ${packageLabel(key)}`
    );
  }
  await tx.update(weeklyPools).set({ updatedAt: new Date() }).where(eq(weeklyPools.id, poolId));
}

// ============================================================================
// Ordering
// ============================================================================

export interface NewItem {
  supplierName: string;
  productName: string;
  sku: string;
  quantity: number;
  unitPriceUsd: number | null;
  unitWeightG: number | null;
  dims: Dimensions | null;
  temperature: Temperature;
  hazard: Hazard;
  note: string;
  endUse: EndUse;
  extraReviewReason?: string;
  intakeLineItemId?: number;
}

export interface Contact {
  userId: number | null;
  name: string;
  institution: string;
  email: string;
  phone: string;
  deliveryCity: string;
  tin: string;
  withholdingExempt: boolean;
  maxFreightUsd: number | null;
  contactVerified: boolean;
}

function contactKey(contact: Contact): string {
  if (contact.userId !== null) return `u:${contact.userId}`;
  const phone = contact.phone.replace(/\D/g, '');
  return phone ? `p:${phone}` : `e:${contact.email.trim().toLowerCase()}`;
}

async function supplierFor(tx: Tx, name: string, byStaff: boolean) {
  const all = await tx.select().from(suppliers);
  const aliases = await tx.select().from(supplierAliases);
  const match = findSupplier(name, all, aliases);
  if (match) return match;
  const [created] = await tx
    .insert(suppliers)
    .values({
      name,
      region: 'Not set',
      verified: false,
      leadTimeDays: 0,
      reliabilityScore: 0,
      minOrderUsd: 0,
      description: byStaff ? '' : 'Suggested by a lab',
      approved: byStaff,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [existing] = await tx.select().from(suppliers).where(eq(suppliers.name, name));
  return existing;
}

/** Add a whole basket at once: either every line goes in or none does. */
export async function addItems(contact: Contact, inputs: NewItem[], byStaff = false) {
  await rollPools();
  return db.transaction(async (tx) => {
    const added: Array<{ poolId: number; itemId: number }> = [];
    // The same order every time, so two baskets can never wait for each other.
    for (const input of [...inputs].sort((a, b) => supplierKey(a.supplierName).localeCompare(supplierKey(b.supplierName)))) {
      added.push(await addItem(tx, contact, input, byStaff));
    }
    return added;
  });
}

async function addItem(tx: Tx, contact: Contact, input: NewItem, byStaff: boolean): Promise<{ poolId: number; itemId: number }> {
    const { cycleDays, config } = await getSettings(tx);
    const supplier = await supplierFor(tx, input.supplierName, byStaff);
    if (config.launchSupplierIds.length > 0 && !byStaff && !config.launchSupplierIds.includes(supplier.id)) {
      throw new PoolError(409, `We are not ordering from ${supplier.name} yet. Contact us and we will add your vote for it.`);
    }
    const now = new Date();
    const findOpen = () =>
      tx
        .select()
        .from(weeklyPools)
        .where(and(eq(weeklyPools.supplierId, supplier.id), eq(weeklyPools.stage, 'open')))
        .for('update');
    let [pool] = await findOpen();
    if (!pool) {
      await openPool(tx, supplier, now, new Date(now.getTime() + cycleDays * DAY_MS));
      [pool] = await findOpen();
    }
    if (!pool || pool.closesAt <= now) {
      throw new PoolError(409, 'This pool closed a moment ago. Please send your order again to join the next one.');
    }

    const member = await upsertMember(tx, pool.id, contact);
    const c = classifyItem({
      productName: input.productName,
      declaredTemperature: input.temperature,
      declaredHazard: input.hazard,
    });
    const reviewReasons = [...c.reviewReasons, ...(input.extraReviewReason ? [input.extraReviewReason] : [])];
    const tax = guessTax(input.productName);
    const [item] = await tx
      .insert(weeklyPoolItems)
      .values({
        poolId: pool.id,
        memberId: member.id,
        productName: input.productName,
        sku: input.sku,
        quantity: input.quantity,
        unitPriceUsd: input.unitPriceUsd,
        unitWeightG: input.unitWeightG ?? c.suggestedWeightG,
        weightEstimated: input.unitWeightG === null,
        dimsJson: input.dims ? JSON.stringify(input.dims) : null,
        temperature: c.temperature,
        hazard: c.hazard,
        // A person confirms every item. The software only suggests.
        needsReview: true,
        reviewReasonsJson: JSON.stringify(reviewReasons),
        reasonsJson: JSON.stringify(c.reasons),
        careJson: JSON.stringify(c.care),
        note: input.note,
        endUse: input.endUse,
        hsCode: tax.hsCode,
        dutyPct: tax.dutyPct,
        intakeLineItemId: input.intakeLineItemId ?? null,
      })
      .returning({ id: weeklyPoolItems.id });
    await logEvent(tx, pool.id, 'order', `${contact.institution} added ${input.quantity} × ${input.productName}`);
    await reshuffle(tx, pool.id);
    return { poolId: pool.id, itemId: item.id };
}

async function upsertMember(tx: Tx, poolId: number, contact: Contact, key = contactKey(contact)) {
  const details = {
    name: contact.name,
    institution: contact.institution,
    email: contact.email,
    phone: contact.phone,
    deliveryCity: contact.deliveryCity,
    tin: contact.tin,
    withholdingExempt: contact.withholdingExempt,
    maxFreightUsd: contact.maxFreightUsd,
    contactVerified: contact.contactVerified,
  };
  const [member] = await tx
    .insert(weeklyPoolMembers)
    .values({ poolId, userId: contact.userId, contactKey: key, ...details })
    .onConflictDoUpdate({
      target: [weeklyPoolMembers.poolId, weeklyPoolMembers.contactKey],
      set: details,
    })
    .returning();
  return member;
}

/** Load an item with its pool locked, so nothing else can change either until we finish. */
async function lockItem(tx: Tx, itemId: number) {
  const [found] = await tx.select().from(weeklyPoolItems).where(eq(weeklyPoolItems.id, itemId));
  if (!found) throw new PoolError(404, 'Item not found.');
  const pool = await lockPool(tx, found.poolId);
  // Read again under the lock: it may have been moved or removed while we waited.
  const [item] = await tx.select().from(weeklyPoolItems).where(eq(weeklyPoolItems.id, itemId));
  if (item.status !== 'active' || item.poolId !== pool.id) {
    throw new PoolError(409, 'This item has just changed. Refresh and try again.');
  }
  const [member] = await tx.select().from(weeklyPoolMembers).where(eq(weeklyPoolMembers.id, item.memberId));
  return { item, pool, member };
}

export async function customerChangeItem(userId: number, itemId: number, quantity: number | null) {
  await rollPools();
  await db.transaction(async (tx) => {
    const { item, pool, member } = await lockItem(tx, itemId);
    if (member.userId !== userId) throw new PoolError(404, 'Item not found.');
    if (pool.stage !== 'open') {
      throw new PoolError(409, 'This pool has closed, so the order is final. Contact us if something is wrong.');
    }
    if (quantity === null) {
      await dropItem(tx, item);
    } else {
      await tx.update(weeklyPoolItems).set({ quantity }).where(eq(weeklyPoolItems.id, item.id));
      await logEvent(tx, pool.id, 'order', `Quantity of "${item.productName}" changed to ${quantity}`);
    }
    await reshuffle(tx, pool.id);
  });
}

async function dropItem(tx: Tx, item: ItemRow) {
  await tx
    .update(weeklyPoolItems)
    .set({ status: 'removed', packageKey: '', intakeLineItemId: null })
    .where(eq(weeklyPoolItems.id, item.id));
  await logEvent(tx, item.poolId, 'order', `Removed "${item.productName}"`);
}

// ============================================================================
// Admin actions
// ============================================================================

export interface ItemPatch {
  temperature?: Temperature;
  hazard?: Hazard;
  quantity?: number;
  unitWeightG?: number;
  dims?: Dimensions | null;
  unitPriceUsd?: number | null;
  endUse?: EndUse;
  hsCode?: string;
  dutyPct?: number;
  vatExempt?: boolean;
  levyExempt?: boolean;
  permits?: Record<string, PermitRecord>;
  approve?: boolean;
}

export async function adminUpdateItem(itemId: number, patch: ItemPatch) {
  await db.transaction(async (tx) => {
    const { item, pool } = await lockItem(tx, itemId);
    assertEditable(pool);
    const temperature = patch.temperature ?? (item.temperature as Temperature);
    const hazard = patch.hazard ?? (item.hazard as Hazard);
    if (patch.approve && (temperature === 'unknown' || hazard === 'unknown')) {
      throw new PoolError(400, 'Choose the storage temperature and hazard class before approving.');
    }
    await tx
      .update(weeklyPoolItems)
      .set({
        temperature,
        hazard,
        quantity: patch.quantity ?? item.quantity,
        unitWeightG: patch.unitWeightG ?? item.unitWeightG,
        weightEstimated: patch.unitWeightG === undefined ? item.weightEstimated : false,
        dimsJson: patch.dims === undefined ? item.dimsJson : patch.dims && JSON.stringify(patch.dims),
        unitPriceUsd: patch.unitPriceUsd === undefined ? item.unitPriceUsd : patch.unitPriceUsd,
        // Staff type the price the supplier gave them, so it counts as confirmed.
        priceConfirmed: patch.unitPriceUsd === undefined ? item.priceConfirmed : patch.unitPriceUsd !== null,
        endUse: patch.endUse ?? item.endUse,
        hsCode: patch.hsCode ?? item.hsCode,
        dutyPct: patch.dutyPct ?? item.dutyPct,
        vatExempt: patch.vatExempt ?? item.vatExempt,
        levyExempt: patch.levyExempt ?? item.levyExempt,
        taxConfirmed: patch.hsCode === undefined ? item.taxConfirmed : patch.hsCode !== '' && patch.dutyPct !== undefined,
        permitsJson: patch.permits ? JSON.stringify(patch.permits) : item.permitsJson,
        ...(patch.approve ? { needsReview: false, reviewReasonsJson: '[]' } : {}),
      })
      .where(eq(weeklyPoolItems.id, item.id));
    await logEvent(
      tx,
      pool.id,
      'order',
      patch.approve ? `Storage and hazard checked for "${item.productName}"` : `Updated "${item.productName}"`
    );
    await reshuffle(tx, pool.id);
  });
}

function assertEditable(pool: PoolRow) {
  if (!EDITABLE_STAGES.includes(pool.stage as PoolStage)) {
    throw new PoolError(409, 'Quotes have gone out, so items and prices are fixed.');
  }
}

async function openPoolOf(tx: Tx, supplierId: number): Promise<PoolRow> {
  const [target] = await tx
    .select()
    .from(weeklyPools)
    .where(and(eq(weeklyPools.supplierId, supplierId), eq(weeklyPools.stage, 'open')))
    .for('update');
  if (!target) throw new PoolError(409, 'There is no open pool for this supplier yet. Try again in a minute.');
  return target;
}

async function moveOut(tx: Tx, pool: PoolRow, member: MemberRow, items: ItemRow[], action: 'drop' | 'roll') {
  if (action === 'roll' && pool.stage === 'open') throw new PoolError(409, 'This item is already in the open pool.');
  const target = action === 'roll' ? await openPoolOf(tx, pool.supplierId) : null;
  for (const item of items) {
    if (!target) {
      await dropItem(tx, item);
      continue;
    }
    await moveItem(tx, item, member, target.id);
    await logEvent(tx, pool.id, 'order', `Moved "${item.productName}" to next pool ${target.poolCode}`);
    await logEvent(tx, target.id, 'order', `Received "${item.productName}" from ${pool.poolCode}`);
  }
  if (target) await reshuffle(tx, target.id);
  await reshuffle(tx, pool.id);
  if (pool.stage !== 'open' && (await activeItems(tx, pool.id)).length === 0) {
    await tx.update(weeklyPools).set({ stage: 'cancelled' }).where(eq(weeklyPools.id, pool.id));
    await logEvent(tx, pool.id, 'stage', 'Cancelled because no items are left');
  }
}

/** Drop an item, or roll it into the supplier's currently open pool. Only before quotes go out. */
export async function adminMoveItem(itemId: number, action: 'drop' | 'roll') {
  if (action === 'roll') await rollPools();
  await db.transaction(async (tx) => {
    const { item, pool, member } = await lockItem(tx, itemId);
    assertEditable(pool);
    await moveOut(tx, pool, member, [item], action);
  });
}

async function lockMember(tx: Tx, poolId: number, who: { memberId: number } | { userId: number }) {
  const pool = await lockPool(tx, poolId);
  const [member] = await tx
    .select()
    .from(weeklyPoolMembers)
    .where(
      and(
        eq(weeklyPoolMembers.poolId, poolId),
        'userId' in who ? eq(weeklyPoolMembers.userId, who.userId) : eq(weeklyPoolMembers.id, who.memberId)
      )
    );
  if (!member) throw new PoolError(404, 'Order not found.');
  return { pool, member };
}

/**
 * Take a lab's whole order out of a pool: staff do it for a lab that did not pay or is over its
 * transport limit, and a lab can do it to decline its quote. The other labs' quotes never change.
 */
export async function moveMember(poolId: number, who: { memberId: number } | { userId: number }, action: 'drop' | 'roll') {
  if (action === 'roll') await rollPools();
  await db.transaction(async (tx) => {
    const { pool, member } = await lockMember(tx, poolId, who);
    const byLab = 'userId' in who;
    if (!(byLab ? ['payment_due'] : [...EDITABLE_STAGES, 'payment_due']).includes(pool.stage as PoolStage)) {
      throw new PoolError(409, 'Payments for this pool are settled, so this order can no longer be taken out.');
    }
    const paid = await tx
      .select({ id: weeklyPoolReceipts.id })
      .from(weeklyPoolReceipts)
      .where(and(eq(weeklyPoolReceipts.memberId, member.id), inArray(weeklyPoolReceipts.status, ['submitted', 'verified'])));
    if (paid.length > 0) {
      throw new PoolError(409, byLab
        ? 'You have already sent a receipt. Contact us and we will sort out a refund.'
        : `${member.institution} has sent a payment receipt. Reject it first if the money was returned.`);
    }
    const mine = (await activeItems(tx, poolId)).filter((i) => i.memberId === member.id);
    if (mine.length === 0) throw new PoolError(409, 'There is nothing left in this order.');
    await tx.update(weeklyPoolMembers).set({ quoteJson: null }).where(eq(weeklyPoolMembers.id, member.id));
    await logEvent(tx, poolId, 'order', byLab
      ? `${member.institution} declined its quote${action === 'roll' ? ' and asked for next week' : ''}`
      : `${member.institution} ${action === 'roll' ? 'moved to next week' : 'taken out'}`);
    await moveOut(tx, pool, member, mine, action);
  });
}

async function moveItem(tx: Tx, item: ItemRow, member: MemberRow, targetPoolId: number) {
  const target = await upsertMember(tx, targetPoolId, member, member.contactKey);
  // Last week's price may no longer hold, so the supplier confirms it again.
  await tx
    .update(weeklyPoolItems)
    .set({ poolId: targetPoolId, memberId: target.id, packageKey: '', priceConfirmed: false })
    .where(eq(weeklyPoolItems.id, item.id));
}

export async function closePoolEarly(poolId: number) {
  const { cycleDays } = await getSettings();
  await db.transaction(async (tx) => {
    const pool = await lockPool(tx, poolId);
    if (pool.stage !== 'open') throw new PoolError(409, 'This pool is already closed.');
    if ((await activeItems(tx, poolId)).length === 0) {
      throw new PoolError(409, 'This pool is empty, so there is nothing to order yet.');
    }
    await closeAndReopen(tx, pool, new Date(), cycleDays, true);
  });
  await notifyStage(poolId, 'closed');
}

export interface PoolPatch {
  freightQuoteUsd?: number | null;
  localCostUsd?: number | null;
  stockConfirmed?: boolean;
  readyDate?: string;
  supplierOrderRef?: string;
  carrier?: string;
  trackingNumber?: string;
  clearing?: string[];
}

export async function updatePool(poolId: number, patch: PoolPatch) {
  await db.transaction(async (tx) => {
    const pool = await lockPool(tx, poolId);
    const { clearing, ...fields } = patch;
    const fixed = (['freightQuoteUsd', 'localCostUsd', 'stockConfirmed', 'readyDate'] as const)
      .filter((key) => fields[key] !== undefined && fields[key] !== pool[key]);
    if (fixed.length > 0 && !EDITABLE_STAGES.includes(pool.stage as PoolStage)) {
      throw new PoolError(409, 'Quotes have gone out, so these costs are fixed.');
    }
    const money = (n: number | null | undefined) => (n === null || n === undefined ? 'cleared' : `set to $${n.toFixed(2)}`);
    if (fixed.includes('freightQuoteUsd')) await logEvent(tx, poolId, 'payment', `Transport charge ${money(fields.freightQuoteUsd)}`);
    if (fixed.includes('localCostUsd')) await logEvent(tx, poolId, 'payment', `Clearing, handling and bank charges ${money(fields.localCostUsd)}`);
    await tx
      .update(weeklyPools)
      .set({ ...fields, ...(clearing ? { clearingJson: JSON.stringify(clearing) } : {}), updatedAt: new Date() })
      .where(eq(weeklyPools.id, poolId));
  });
}

const payeesFor = (config: BusinessConfig, supplierId: number) => ({
  main: config.buyingModel === 'distributor' ? ('importer' as const) : (`supplier:${supplierId}` as const),
  /** The importer collects HelixPool's fee on the same invoice. When labs import, they pay it separately. */
  fee: config.buyingModel === 'distributor' ? null : ('helixpool' as const),
});

export async function advancePool(poolId: number, to: PoolStage) {
  await db.transaction(async (tx) => {
    const pool = await lockPool(tx, poolId);
    if (pool.stage === 'open' || nextStage(pool.stage as PoolStage) !== to) {
      throw new PoolError(409, 'This pool has moved on. Refresh to see its current stage.');
    }
    const view = await loadPoolView(tx, pool);
    if (view.blockers.length > 0) throw new PoolError(409, view.blockers.join(' '));
    const now = new Date();
    if (to === 'payment_due') {
      // Fix every price, and the bank details with it. Nothing changes them after this.
      const { config } = await getSettings(tx);
      const payees = payeesFor(config, pool.supplierId);
      const pay = {
        payTo: await approvedPaymentDetails(payees.main, tx),
        feePayTo: payees.fee ? await approvedPaymentDetails(payees.fee, tx) : '',
      };
      for (const member of view.members.filter((m) => m.itemCount > 0)) {
        await tx
          .update(weeklyPoolMembers)
          .set({ quoteJson: JSON.stringify(makeQuote(view, member, config, pay, now)) })
          .where(eq(weeklyPoolMembers.id, member.id));
      }
      await tx.update(weeklyPools).set({ paymentDueAt: new Date(now.getTime() + config.paymentDays * DAY_MS) }).where(eq(weeklyPools.id, poolId));
    }
    await tx.update(weeklyPools).set({ stage: to, updatedAt: now }).where(eq(weeklyPools.id, poolId));
    await logEvent(tx, poolId, 'stage', `Moved to: ${to.replace('_', ' ')}`);
  });
  await notifyStage(poolId, to);
}

/** Take back quotes that nobody has paid yet, to correct them. */
export async function withdrawQuotes(poolId: number) {
  await db.transaction(async (tx) => {
    const pool = await lockPool(tx, poolId);
    if (pool.stage !== 'payment_due') throw new PoolError(409, 'There are no quotes to take back.');
    const receipts = await tx
      .select({ id: weeklyPoolReceipts.id })
      .from(weeklyPoolReceipts)
      .where(and(eq(weeklyPoolReceipts.poolId, poolId), inArray(weeklyPoolReceipts.status, ['submitted', 'verified'])));
    if (receipts.length > 0) throw new PoolError(409, 'A lab has already paid, so its price cannot change. Cancel the pool and refund instead.');
    await tx.update(weeklyPoolMembers).set({ quoteJson: null }).where(eq(weeklyPoolMembers.poolId, poolId));
    await tx.update(weeklyPools).set({ stage: 'closed', paymentDueAt: null }).where(eq(weeklyPools.id, poolId));
    await logEvent(tx, poolId, 'stage', 'Quotes taken back for correction');
  });
  await notifyMembers(poolId, (about) => `Please do not pay the quote for your ${about} yet. We are correcting it and will send a new one.`);
}

/** Stop a pool before anything is bought, and record what each lab must get back. */
export async function cancelPool(poolId: number, reason: string) {
  await db.transaction(async (tx) => {
    const pool = await lockPool(tx, poolId);
    if (!['closed', 'payment_due', 'paid'].includes(pool.stage)) {
      throw new PoolError(409, 'Only a pool that has not been bought from the supplier can be cancelled.');
    }
    const view = await loadPoolView(tx, pool);
    if (view.members.some((m) => m.receipts.some((r) => r.status === 'submitted'))) {
      throw new PoolError(409, 'Check the waiting receipts first, so we know what to refund.');
    }
    for (const member of view.members.filter((m) => m.verifiedUsd > 0)) {
      await tx.insert(orderIssues).values({
        poolId, memberId: member.id, kind: 'refund', details: `Pool cancelled: ${reason}`, refundUsd: member.verifiedUsd,
      });
    }
    await tx.update(weeklyPools).set({ stage: 'cancelled', updatedAt: new Date() }).where(eq(weeklyPools.id, poolId));
    await logEvent(tx, poolId, 'stage', `Cancelled: ${reason}`);
  });
  await notifyMembers(poolId, (about, m) => `Your ${about} was cancelled: ${reason}. ${m.verifiedUsd > 0 ? `We owe you a refund of $${m.verifiedUsd.toFixed(2)}.` : 'You have nothing to pay.'}`);
}

// ============================================================================
// Problems and refunds
// ============================================================================

export async function reportIssue(poolId: number, userId: number, kind: IssueKind, details: string) {
  await db.transaction(async (tx) => {
    const { pool, member } = await lockMember(tx, poolId, { userId });
    if (!['shipped', 'arrived', 'completed'].includes(pool.stage)) {
      throw new PoolError(409, 'You can report a problem once the order has shipped.');
    }
    await tx.insert(orderIssues).values({ poolId, memberId: member.id, kind, details });
    await logEvent(tx, poolId, 'issue', `${member.institution} reported a problem: ${kind}`);
  });
}

export async function resolveIssue(issueId: number, resolution: string, refundUsd: number | null) {
  const [found] = await db.select().from(orderIssues).where(eq(orderIssues.id, issueId));
  if (!found) throw new PoolError(404, 'Report not found.');
  await db
    .update(orderIssues)
    .set({ status: 'resolved', resolution, refundUsd: refundUsd ?? found.refundUsd })
    .where(eq(orderIssues.id, issueId));
  await logEvent(db, found.poolId, 'issue', `Problem settled: ${resolution}`);
}

// ============================================================================
// The supplier's private link
// ============================================================================

const LINK_DAYS = 14;

export async function createSupplierLink(poolId: number): Promise<{ token: string }> {
  const [pool] = await db.select().from(weeklyPools).where(eq(weeklyPools.id, poolId));
  if (pool?.stage !== 'closed') throw new PoolError(409, 'Make the link after the pool closes and before quotes go out.');
  const token = crypto.randomBytes(24).toString('base64url');
  await db.transaction(async (tx) => {
    // Only the newest link works.
    await tx.update(supplierLinks).set({ expiresAt: new Date(0) }).where(eq(supplierLinks.poolId, poolId));
    await tx.insert(supplierLinks).values({ poolId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + LINK_DAYS * DAY_MS) });
    await logEvent(tx, poolId, 'supplier', 'Made a private link for the supplier');
  });
  return { token };
}

async function linkFrom(token: string) {
  const [link] = await db
    .select()
    .from(supplierLinks)
    .where(and(eq(supplierLinks.tokenHash, sha256(token)), gt(supplierLinks.expiresAt, new Date())));
  if (!link) throw new PoolError(404, 'This link has expired or was replaced. Please ask HelixPool for a new one.');
  return link;
}

export async function readSupplierLink(token: string) {
  const link = await linkFrom(token);
  const [view, { config }] = await Promise.all([getPoolView(link.poolId), getSettings()]);
  // What labs ordered from this supplier lately, without saying who, so it can plan stock.
  const recent = await db
    .select({ productName: weeklyPoolItems.productName, quantity: weeklyPoolItems.quantity })
    .from(weeklyPoolItems)
    .innerJoin(weeklyPools, eq(weeklyPoolItems.poolId, weeklyPools.id))
    .where(and(
      eq(weeklyPools.supplierId, view.supplier.id),
      inArray(weeklyPools.stage, ['paid', 'ordered', 'shipped', 'arrived', 'completed']),
      gt(weeklyPools.closesAt, new Date(Date.now() - 90 * DAY_MS))
    ));
  return { order: supplierOrderView(view, config), demand: demandSummary(recent), reply: link.replyJson ? (JSON.parse(link.replyJson) as SupplierReply) : null, canReply: view.stage === 'closed' };
}

export async function answerSupplierLink(token: string, raw: unknown) {
  const link = await linkFrom(token);
  const view = await getPoolView(link.poolId);
  if (view.stage !== 'closed') throw new PoolError(409, 'This order has been confirmed already. Please email us about any change.');
  const reply = cleanReply(raw, view.items.map((i) => i.id));
  if (typeof reply === 'string') throw new PoolError(400, reply);
  await db.update(supplierLinks).set({ replyJson: JSON.stringify(reply), repliedAt: new Date() }).where(eq(supplierLinks.id, link.id));
  await logEvent(db, link.poolId, 'supplier', 'The supplier answered through the private link');
}

async function latestReply(poolId: number): Promise<{ reply: SupplierReply; repliedAt: Date } | null> {
  const [link] = await db
    .select()
    .from(supplierLinks)
    .where(and(eq(supplierLinks.poolId, poolId), isNotNull(supplierLinks.replyJson)))
    .orderBy(desc(supplierLinks.id))
    .limit(1);
  return link ? { reply: JSON.parse(link.replyJson!) as SupplierReply, repliedAt: link.repliedAt! } : null;
}

/** Staff have read the supplier's answer and want its prices, transport charge and date. */
export async function useSupplierReply(poolId: number) {
  const latest = await latestReply(poolId);
  if (!latest) throw new PoolError(409, 'The supplier has not answered yet.');
  await db.transaction(async (tx) => {
    const pool = await lockPool(tx, poolId);
    assertEditable(pool);
    const { reply } = latest;
    for (const item of await activeItems(tx, poolId)) {
      const line = reply.lines[item.id];
      if (line?.unitPriceUsd !== null && line?.unitPriceUsd !== undefined) {
        await tx.update(weeklyPoolItems).set({
          unitPriceUsd: line.unitPriceUsd, priceConfirmed: line.inStock,
          hsCode: line.hsCode || item.hsCode, taxConfirmed: line.hsCode && line.hsCode !== item.hsCode ? false : item.taxConfirmed,
        }).where(eq(weeklyPoolItems.id, item.id));
      }
    }
    const allInStock = (await activeItems(tx, poolId)).every((i) => reply.lines[i.id]?.inStock);
    await tx.update(weeklyPools).set({ freightQuoteUsd: reply.freightUsd, readyDate: reply.readyDate, stockConfirmed: allInStock }).where(eq(weeklyPools.id, poolId));
    await logEvent(tx, poolId, 'supplier', "Used the supplier's prices, transport charge and ready date");
  });
}

export async function mergeSuppliers(fromId: number, toId: number) {
  if (fromId === toId) throw new PoolError(400, 'Choose two different suppliers.');
  await rollPools();
  await db.transaction(async (tx) => {
    const rows = await tx.select().from(suppliers).where(inArray(suppliers.id, [fromId, toId]));
    const from = rows.find((s) => s.id === fromId);
    const to = rows.find((s) => s.id === toId);
    if (!from || !to) throw new PoolError(404, 'Supplier not found.');
    const open = await tx
      .select()
      .from(weeklyPools)
      .where(and(inArray(weeklyPools.supplierId, [fromId, toId]), eq(weeklyPools.stage, 'open')))
      .orderBy(asc(weeklyPools.id))
      .for('update');
    const source = open.find((p) => p.supplierId === fromId);
    const target = open.find((p) => p.supplierId === toId);
    if (!target) throw new PoolError(409, `${to.name} has already been merged into another supplier.`);

    await tx.update(supplierAliases).set({ supplierId: toId }).where(eq(supplierAliases.supplierId, fromId));
    await tx
      .insert(supplierAliases)
      .values({ aliasKey: supplierKey(from.name), supplierId: toId })
      .onConflictDoUpdate({ target: supplierAliases.aliasKey, set: { supplierId: toId } });
    if (source) {
      const members = await tx.select().from(weeklyPoolMembers).where(eq(weeklyPoolMembers.poolId, source.id));
      for (const item of await activeItems(tx, source.id)) {
        await moveItem(tx, item, members.find((m) => m.id === item.memberId)!, target.id);
      }
      await tx.update(weeklyPools).set({ stage: 'cancelled' }).where(eq(weeklyPools.id, source.id));
      await logEvent(tx, source.id, 'stage', `Merged into ${target.poolCode}`);
      await logEvent(tx, target.id, 'order', `Took over orders from ${from.name}`);
      await reshuffle(tx, target.id);
    }
  });
}

/** Send a request's approved lines from the intake queue into their suppliers' open pools. */
export async function poolIntakeRequest(requestId: number): Promise<number> {
  const [request] = await db.select().from(intakeRequests).where(eq(intakeRequests.id, requestId));
  if (!request) throw new PoolError(404, 'Request not found.');
  const [lines, pooled] = await Promise.all([
    db.select().from(intakeLineItems).where(eq(intakeLineItems.requestId, requestId)),
    pooledIntakeLines(),
  ]);
  const waiting = lines.filter((l) => l.sealedBatchId === null && !pooled.has(l.id));
  const ready = waiting.filter((l) => l.approved);
  if (ready.length === 0) throw new PoolError(400, 'Approve at least one item first.');

  const inputs: NewItem[] = [];
  for (const line of ready) {
    const hazard = intakeHazard(line.hazardClass);
    const isPlaceholderSize = line.estDimsCmJson === '{"l":15,"w":10,"h":5}';
    inputs.push({
      supplierName: line.supplier,
      productName: line.description,
      sku: line.supplierSku,
      quantity: line.quantity,
      unitPriceUsd: line.unitPriceUsd,
      unitWeightG: line.estWeightG,
      dims: isPlaceholderSize ? null : parseDims(line.estDimsCmJson),
      temperature: line.temperatureRegime as Temperature,
      hazard: hazard.value,
      extraReviewReason: hazard.reviewReason,
      endUse: 'unknown',
      note: '',
      intakeLineItemId: line.id,
    });
  }
  await addItems({
    userId: null, name: request.name, institution: request.institution, email: request.email, phone: request.whatsapp,
    deliveryCity: request.deliveryCity, tin: '', withholdingExempt: false, maxFreightUsd: null, contactVerified: true,
  }, inputs, true);
  if (ready.length === waiting.length) {
    await db.update(intakeRequests).set({ status: 'batched' }).where(eq(intakeRequests.id, requestId));
  }
  return ready.length;
}

/** The intake queue stores hazards as free text; anything unfamiliar goes to a person. */
function intakeHazard(raw: string): { value: Hazard; reviewReason?: string } {
  const text = raw.trim().toLowerCase();
  if (['', 'standard', 'none', 'unknown', 'non-hazardous'].includes(text)) return { value: 'unknown' };
  if (/flamm/.test(text)) return { value: 'flammable' };
  if (/corros/.test(text)) return { value: 'corrosive' };
  if (/toxic|poison/.test(text)) return { value: 'toxic' };
  if (/oxidi/.test(text)) return { value: 'oxidiser' };
  if (/bio|infect/.test(text)) return { value: 'biological' };
  return { value: 'unknown', reviewReason: `The order lists this hazard: ${raw.trim()}. Choose the matching class.` };
}

/** Intake line id → code of the pool it is in. */
export async function pooledIntakeLines(): Promise<Map<number, string>> {
  const rows = await db
    .select({ lineId: weeklyPoolItems.intakeLineItemId, poolCode: weeklyPools.poolCode })
    .from(weeklyPoolItems)
    .innerJoin(weeklyPools, eq(weeklyPoolItems.poolId, weeklyPools.id))
    .where(isNotNull(weeklyPoolItems.intakeLineItemId));
  return new Map(rows.map((r) => [r.lineId!, r.poolCode]));
}

// ============================================================================
// Payment receipts
// ============================================================================

export interface NewReceipt {
  amountUsd: number;
  reference: string;
  fileName: string;
  mimeType: string;
  contentBase64: string;
}

export async function addReceipt(
  poolId: number,
  who: { userId: number } | { memberId: number },
  receipt: NewReceipt
) {
  await db.transaction(async (tx) => {
    const { pool, member } = await lockMember(tx, poolId, who);
    if (pool.stage !== 'payment_due') {
      throw new PoolError(409, 'Receipts can be added once your final quote has been sent.');
    }
    if (!member.quoteJson) throw new PoolError(409, 'This order is no longer in the pool, so there is nothing to pay.');
    const reference = receipt.reference.replace(/\W/g, '').toLowerCase();
    if (reference) {
      const used = await tx.select({ reference: weeklyPoolReceipts.reference }).from(weeklyPoolReceipts)
        .where(inArray(weeklyPoolReceipts.status, ['submitted', 'verified']));
      if (used.some((r) => r.reference.replace(/\W/g, '').toLowerCase() === reference)) {
        throw new PoolError(409, 'That bank reference was already used on another receipt. Check it and try again.');
      }
    }
    // A receipt recorded by the admin team has been checked by them already.
    const byAdmin = 'memberId' in who;
    await tx
      .insert(weeklyPoolReceipts)
      .values({ poolId, memberId: member.id, ...receipt, status: byAdmin ? 'verified' : 'submitted' });
    await logEvent(
      tx,
      poolId,
      'payment',
      `${member.institution}: receipt for $${receipt.amountUsd.toFixed(2)} ${byAdmin ? 'recorded and verified' : 'received'}`
    );
  });
}

export async function decideReceipt(receiptId: number, status: 'verified' | 'rejected', adminNote: string) {
  const [found] = await db
    .select({ poolId: weeklyPoolReceipts.poolId })
    .from(weeklyPoolReceipts)
    .where(eq(weeklyPoolReceipts.id, receiptId));
  if (!found) throw new PoolError(404, 'Receipt not found.');
  await db.transaction(async (tx) => {
    const pool = await lockPool(tx, found.poolId);
    if (pool.stage !== 'payment_due') throw new PoolError(409, 'Payments for this pool are already settled.');
    const [receipt] = await tx
      .update(weeklyPoolReceipts)
      .set({ status, adminNote })
      .where(eq(weeklyPoolReceipts.id, receiptId))
      .returning({ amountUsd: weeklyPoolReceipts.amountUsd });
    await logEvent(tx, pool.id, 'payment', `Receipt for $${receipt.amountUsd.toFixed(2)} ${status}`);
  });
}

export async function getReceiptFile(receiptId: number) {
  const [row] = await db.select().from(weeklyPoolReceipts).where(eq(weeklyPoolReceipts.id, receiptId));
  if (!row) throw new PoolError(404, 'Receipt not found.');
  return row;
}

// ============================================================================
// Reading pools
// ============================================================================

// Everything except the file itself, which is only loaded when someone opens it.
const { contentBase64: _file, ...receiptColumns } = getTableColumns(weeklyPoolReceipts);

type SupplierRow = typeof suppliers.$inferSelect;

async function loadPoolView(tx: Tx | typeof db, pool: PoolRow, known?: { settings: Settings }): Promise<PoolView> {
  // One at a time: inside a transaction these all share a single connection.
  const items = await activeItems(tx, pool.id);
  const members = await tx
    .select()
    .from(weeklyPoolMembers)
    .where(eq(weeklyPoolMembers.poolId, pool.id))
    .orderBy(asc(weeklyPoolMembers.id));
  const receipts = await tx
    .select(receiptColumns)
    .from(weeklyPoolReceipts)
    .where(eq(weeklyPoolReceipts.poolId, pool.id))
    .orderBy(asc(weeklyPoolReceipts.id));
  const issues = await tx.select().from(orderIssues).where(eq(orderIssues.poolId, pool.id)).orderBy(asc(orderIssues.id));
  const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, pool.supplierId));
  const { config } = known?.settings ?? (await getSettings(tx));
  const payees = payeesFor(config, pool.supplierId);
  const hasPaymentDetails = pool.stage === 'closed'
    && (await approvedPaymentDetails(payees.main, tx)) !== '' && (!payees.fee || (await approvedPaymentDetails(payees.fee, tx)) !== '');
  return assemble(pool, supplier, items, members, receipts, issues, config, hasPaymentDetails);
}

function assemble(
  pool: PoolRow, supplier: SupplierRow, items: ItemRow[], members: MemberRow[],
  receipts: Array<Omit<typeof weeklyPoolReceipts.$inferSelect, 'contentBase64'>>, issues: Array<typeof orderIssues.$inferSelect>,
  config: BusinessConfig, hasPaymentDetails: boolean
): PoolView {
  return buildPoolView({
    pool: {
      id: pool.id, poolCode: pool.poolCode, stage: pool.stage as PoolStage, closesAt: pool.closesAt.toISOString(),
      shareBy: pool.shareBy as ShareBy, freightQuoteUsd: pool.freightQuoteUsd, localCostUsd: pool.localCostUsd,
      stockConfirmed: pool.stockConfirmed, readyDate: pool.readyDate, paymentDueAt: pool.paymentDueAt?.toISOString() ?? null,
      supplierOrderRef: pool.supplierOrderRef, carrier: pool.carrier, trackingNumber: pool.trackingNumber,
      clearing: parseList(pool.clearingJson),
    },
    supplier: {
      id: supplier.id, name: supplier.name, region: supplier.region, category: supplier.category,
      description: supplier.description, contactEmail: supplier.contactEmail, contactPhone: supplier.contactPhone, approved: supplier.approved,
    },
    items: items.map(itemData),
    members: members.map(memberData),
    receipts: receipts.map((r) => ({
      id: r.id, memberId: r.memberId, amountUsd: r.amountUsd, reference: r.reference, fileName: r.fileName,
      status: r.status as 'submitted' | 'verified' | 'rejected', adminNote: r.adminNote, createdAt: r.createdAt.toISOString(),
    })),
    issues: issues.map((i) => ({ ...i, kind: i.kind as IssueKind, status: i.status as 'open' | 'resolved', createdAt: i.createdAt.toISOString() })),
    config,
    hasPaymentDetails,
  });
}

export async function listPoolViews(filter: 'open' | 'all'): Promise<PoolView[]> {
  const rows = await db
    .select()
    .from(weeklyPools)
    .where(filter === 'open' ? eq(weeklyPools.stage, 'open') : sql`${weeklyPools.stage} <> 'cancelled'`)
    .orderBy(asc(weeklyPools.closesAt), asc(weeklyPools.id));
  // Most open pools are empty, so load the details only for pools that someone has joined.
  const [members, allSuppliers] = await Promise.all([
    db.selectDistinct({ poolId: weeklyPoolMembers.poolId }).from(weeklyPoolMembers),
    db.select().from(suppliers),
  ]);
  const settings = await getSettings();
  const joined = new Set(members.map((m) => m.poolId));
  const supplierById = new Map(allSuppliers.map((s) => [s.id, s]));
  return Promise.all(
    rows.map((pool) =>
      joined.has(pool.id)
        ? loadPoolView(db, pool, { settings })
        : assemble(pool, supplierById.get(pool.supplierId)!, [], [], [], [], settings.config, false)
    )
  );
}

export async function getPoolView(poolId: number) {
  const [pool] = await db.select().from(weeklyPools).where(eq(weeklyPools.id, poolId));
  if (!pool) throw new PoolError(404, 'Pool not found.');
  const [view, events] = await Promise.all([
    loadPoolView(db, pool),
    db
      .select()
      .from(weeklyPoolEvents)
      .where(eq(weeklyPoolEvents.poolId, poolId))
      .orderBy(desc(weeklyPoolEvents.id))
      .limit(100),
  ]);
  return { ...view, events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })) };
}

export async function getAdminPoolView(poolId: number) {
  const [view, latest] = await Promise.all([getPoolView(poolId), latestReply(poolId)]);
  return { ...view, supplierReply: latest && { ...latest.reply, repliedAt: latest.repliedAt.toISOString() } };
}

/** Where an order is, from its code alone. Says nothing about who ordered or what. */
export async function trackPool(poolCode: string) {
  const [row] = await db
    .select({ poolCode: weeklyPools.poolCode, stage: weeklyPools.stage, supplierName: suppliers.name, approved: suppliers.approved })
    .from(weeklyPools)
    .innerJoin(suppliers, eq(weeklyPools.supplierId, suppliers.id))
    .where(eq(weeklyPools.poolCode, poolCode.trim().toUpperCase()));
  if (!row?.approved) throw new PoolError(404, 'We could not find that code. It looks like IDT-0042 and is on your order.');
  return { poolCode: row.poolCode, stage: row.stage as PoolStage, supplierName: row.supplierName };
}

/** The pools a customer has ordered in, showing only their own items and money. */
export async function listMyPools(userId: number) {
  const mine = await db
    .select({ poolId: weeklyPoolMembers.poolId })
    .from(weeklyPoolMembers)
    .where(eq(weeklyPoolMembers.userId, userId));
  if (mine.length === 0) return [];
  const rows = await db
    .select()
    .from(weeklyPools)
    .where(inArray(weeklyPools.id, mine.map((m) => m.poolId)))
    .orderBy(desc(weeklyPools.id));
  const views = await Promise.all(rows.map((pool) => loadPoolView(db, pool)));
  return views.flatMap((v) => {
    const me = v.members.find((m) => m.userId === userId);
    if (!me) return [];
    return [memberPoolView(v, me)];
  });
}

// ============================================================================
// Messages to members
// ============================================================================

type Member = PoolView['members'][number];

const notifyStage = (poolId: number, to: PoolStage) => notifyMembers(poolId, (_about, member, view) => stageMessage(to, view, member));

async function notifyMembers(poolId: number, write: (about: string, member: Member, view: PoolView) => string | null) {
  try {
    const view = await getPoolView(poolId);
    const about = `${view.supplier.name} order ${view.poolCode}`;
    const results = await Promise.all(
      view.members.map((member) => {
        const messageBody = member.itemCount > 0 ? write(about, member, view) : null;
        return messageBody ? deliverViaWaterfall({ whatsapp: member.phone, email: member.email, messageBody }) : null;
      })
    );
    const attempted = results.filter((r) => r !== null);
    if (attempted.length === 0) return;
    const sent = attempted.filter((r) => r.deliveryStatus === 'sent').length;
    await logEvent(
      db,
      poolId,
      'message',
      `Update sent to ${sent} of ${attempted.length} labs${
        sent < attempted.length ? '. Contact the others yourself, or connect WhatsApp, SMS or email in the app secrets.' : ''
      }`
    );
  } catch (err) {
    // The stage change is already saved; a messaging problem must not undo or hide it.
    console.error('Could not notify pool members:', err);
  }
}

/** Remind labs once, a day before the last day to pay. */
export async function remindUnpaid() {
  const due = await db
    .select()
    .from(weeklyPools)
    .where(and(eq(weeklyPools.stage, 'payment_due'), lte(weeklyPools.paymentDueAt, new Date(Date.now() + DAY_MS))));
  for (const { id } of due) {
    const mine = await db.transaction(async (tx) => {
      await lockPool(tx, id);
      const [sent] = await tx.select({ id: weeklyPoolEvents.id }).from(weeklyPoolEvents)
        .where(and(eq(weeklyPoolEvents.poolId, id), eq(weeklyPoolEvents.kind, 'reminder'))).limit(1);
      if (!sent) await logEvent(tx, id, 'reminder', 'Reminded labs that have not paid');
      return !sent;
    });
    if (!mine) continue;
    await notifyMembers(id, (about, m) => (m.paid || m.receipts.some((r) => r.status === 'submitted')
      ? null
      : `Reminder: your quote for ${about} is due soon. Sign in to HelixPool to pay, decline, or move to next week. We never send bank details by message.`));
  }
}
