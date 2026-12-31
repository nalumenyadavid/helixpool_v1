import { asc, eq } from 'drizzle-orm';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { db } from '../db/index.ts';
import { merchantUsers, supplierAliases, suppliers } from '../db/schema.ts';
import { priceBasket, type BasketLine } from '../lib/basket.ts';
import { missingToTrade, publicConfig } from '../lib/business.ts';
import { HAZARDS, TEMPERATURES, type Dimensions, type Hazard, type Temperature } from '../lib/poolingEngine.ts';
import { MAX_CYCLE_DAYS, MIN_CYCLE_DAYS, POOL_STAGES, type PoolStage } from '../lib/poolLifecycle.ts';
import { toPlanItem, type IssueKind, type PermitRecord } from '../lib/poolView.ts';
import { supplierOrderView } from '../lib/supplierOrder.ts';
import { supplierKey } from '../lib/supplierMatching.ts';
import { forPool } from '../lib/sequence.ts';
import { END_USES, type EndUse } from '../lib/ugandaPermits.ts';
import { messagingReady } from '../notifications/service.ts';
import { copyToOpenOrders, requireJwtUser, type AuthedRequest } from './accounts.ts';
import { bodyOf, idFrom, ipOf, limit, optionalNumber, PoolError, requiredText, sendError, text, type Body } from './http.ts';
import { canReadFiles, parseOrder } from './orderParser.ts';
import { market } from './marketRoutes.ts';
import {
  addItems, addReceipt, adminMoveItem, adminUpdateItem, advancePool, answerSupplierLink, cancelPool, closePoolEarly,
  createSupplierLink, customerChangeItem, decideReceipt, getAdminPoolView, getPoolView, getReceiptFile, getSettings, listMyPools,
  listPoolViews, mergeSuppliers, moveMember, poolIntakeRequest, readSupplierLink, reportIssue, resolveIssue, rollPools,
  trackPool, updateConfig, updatePool, updateSettings, useSupplierReply, withdrawQuotes,
  type NewItem, type NewReceipt, type PoolPatch,
} from './weeklyPools.ts';

const RECEIPT_TYPES: Record<string, (file: Buffer) => boolean> = {
  'application/pdf': (f) => f.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/png': (f) => f.subarray(1, 4).toString('latin1') === 'PNG',
  'image/jpeg': (f) => f[0] === 0xff && f[1] === 0xd8,
  'image/webp': (f) => f.subarray(8, 12).toString('latin1') === 'WEBP',
};
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const MAX_LINES = 60;

// ---------------------------------------------------------------------------
// Reading untrusted input
// ---------------------------------------------------------------------------

function quantityFrom(body: Body): number {
  const quantity = optionalNumber(body, 'quantity', 1, 10_000, 'Quantity must be between 1 and 10,000.');
  if (quantity === null || !Number.isInteger(quantity)) throw new PoolError(400, 'Enter a whole number for the quantity.');
  return quantity;
}

function choice<T extends string>(body: Body, key: string, options: readonly T[], fallback: T): T {
  const value = body[key];
  if (value === undefined || value === '') return fallback;
  if (!options.includes(value as T)) throw new PoolError(400, `Choose a valid ${key}.`);
  return value as T;
}

function dimsFrom(body: Body): Dimensions | null {
  const raw = body.dims;
  if (!raw || typeof raw !== 'object') return null;
  const read = (key: string) => optionalNumber(raw as Body, key, 0.1, 300, 'Each side must be between 0.1 and 300 cm.');
  const [l, w, h] = [read('l'), read('w'), read('h')];
  if (l === null && w === null && h === null) return null;
  if (l === null || w === null || h === null) throw new PoolError(400, 'Enter length, width and height, or leave all three empty.');
  return { l, w, h };
}

const weightFrom = (body: Body) => {
  const grams = optionalNumber(body, 'unitWeightG', 1, 1_000_000, 'Weight must be between 1 g and 1,000 kg.');
  return grams === null ? null : Math.round(grams);
};
const priceFrom = (body: Body) => optionalNumber(body, 'unitPriceUsd', 0, 1_000_000, 'Enter a valid price in USD.');

function lineFrom(body: Body, draft: boolean): BasketLine {
  const read = draft ? (key: string, max: number, _message: string) => text(body, key, max) : (key: string, max: number, message: string) => requiredText(body, key, max, message);
  return {
    supplierName: read('supplierName', 160, 'Choose the supplier for every item.'),
    sku: text(body, 'sku', 80),
    quantity: quantityFrom(body),
    unitPriceUsd: priceFrom(body),
    unitWeightG: weightFrom(body),
    dims: dimsFrom(body),
    temperature: choice<Temperature>(body, 'temperature', TEMPERATURES, 'unknown'),
    hazard: choice<Hazard>(body, 'hazard', HAZARDS, 'unknown'),
    endUse: choice<EndUse>(body, 'endUse', END_USES, 'unknown'),
    ...made(body, { productName: read('productName', 200, 'Enter the product name.'), note: text(body, 'note', 500) }, draft),
  };
}
/** Items made to a sequence keep the maker's details in their note. */
function made(body: Body, line: { productName: string; note: string }, draft: boolean) {
  try { return forPool(line, body.seq, draft); } catch (err) { throw new PoolError(400, (err as Error).message); }
}
function linesFrom(body: Body, draft = false): NewItem[] {
  if (!Array.isArray(body.lines) || body.lines.length === 0) throw new PoolError(400, 'Add at least one item.');
  if (body.lines.length > MAX_LINES) throw new PoolError(400, `Send up to ${MAX_LINES} items at a time.`);
  return body.lines.map((line, i) => {
    try {
      return lineFrom(line && typeof line === 'object' ? (line as Body) : {}, draft);
    } catch (err) {
      throw err instanceof PoolError && (body.lines as unknown[]).length > 1 ? new PoolError(err.status, `Item ${i + 1}: ${err.message}`) : err;
    }
  });
}

function permitsFrom(body: Body): Record<string, PermitRecord> {
  const raw = body.permits && typeof body.permits === 'object' ? (body.permits as Record<string, unknown>) : {};
  return Object.fromEntries(Object.entries(raw).filter(([id]) => /^[a-z-]{1,40}$/.test(id)).slice(0, 20).map(([id, value]) => {
    const record = (value && typeof value === 'object' ? value : {}) as Body;
    const status = choice(record, 'status', ['have', 'not_needed'] as const, 'have');
    return [id, { status, reference: requiredText(record, 'reference', 200, status === 'have' ? 'Enter the permit number.' : 'Say who confirmed the permit is not needed.') }];
  }));
}

function receiptFrom(body: Body): NewReceipt {
  const amountUsd = optionalNumber(body, 'amountUsd', 0.01, 10_000_000, 'Enter the amount you paid in USD.');
  if (amountUsd === null) throw new PoolError(400, 'Enter the amount you paid in USD.');
  const mimeType = text(body, 'mimeType', 60).toLowerCase();
  const file = Buffer.from(typeof body.contentBase64 === 'string' ? body.contentBase64 : '', 'base64');
  if (file.length === 0) throw new PoolError(400, 'Attach the receipt.');
  if (file.length > MAX_RECEIPT_BYTES) throw new PoolError(400, 'The receipt must be smaller than 5 MB.');
  if (!RECEIPT_TYPES[mimeType]?.(file)) throw new PoolError(400, 'Attach the receipt as a PDF, PNG, JPEG or WebP file.');
  return {
    amountUsd: Math.round(amountUsd * 100) / 100,
    reference: requiredText(body, 'reference', 120, 'Enter the bank reference from the receipt.'),
    fileName: text(body, 'fileName', 120).replace(/[^\w.\- ]/g, '_') || 'receipt',
    mimeType,
    contentBase64: file.toString('base64'),
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function createWeeklyPoolRouters(ready: () => Promise<void>, requireStaff: RequestHandler) {
  const handle = (fn: (req: AuthedRequest, body: Body) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await ready();
      res.json((await fn(req, bodyOf(req))) ?? { ok: true });
    } catch (err) {
      sendError(req, res, err);
    }
  };

  // ----- Labs -----
  const customer = Router();

  customer.get('/', handle(async () => {
    await rollPools();
    const [views, settings, all] = await Promise.all([listPoolViews('open'), getSettings(), db.select().from(suppliers).orderBy(asc(suppliers.name))]);
    const { launchSupplierIds } = settings.config;
    return {
      cycleDays: settings.cycleDays,
      shareBy: settings.shareBy,
      config: publicConfig(settings.config),
      canReadFiles: canReadFiles(),
      suppliers: all.filter((s) => s.approved).map((s) => {
        const v = views.find((x) => x.supplier.id === s.id);
        return {
          id: s.id, name: s.name, country: s.region, category: s.category, sells: s.description,
          takingOrders: launchSupplierIds.length === 0 || launchSupplierIds.includes(s.id),
          // Totals only: who ordered what stays between the lab and HelixPool.
          pool: v ? { poolCode: v.poolCode, closesAt: v.closesAt, labCount: v.members.length, itemCount: v.items.length } : null,
        };
      }),
    };
  }));

  /** Storage, papers and price for a basket. Open to visitors, so a lab sees the price before joining. */
  customer.post('/estimate', handle(async (req, body) => {
    await limit(`estimate:${ipOf(req)}`, 1200, 60);
    const lines = linesFrom(body, true);
    const [all, aliases, views, { config, shareBy }] = await Promise.all([
      db.select().from(suppliers), db.select().from(supplierAliases), listPoolViews('open'), getSettings(),
    ]);
    return priceBasket({
      lines, aliases, config, shareBy, suppliers: all, withholdingExempt: body.withholdingExempt === true,
      pools: views.map((v) => ({ supplierId: v.supplier.id, poolCode: v.poolCode, closesAt: v.closesAt, items: v.items.map(toPlanItem) })),
    });
  }));

  customer.post('/track', handle(async (req, body) => {
    await limit(`track:${ipOf(req)}`, 60, 15);
    return trackPool(requiredText(body, 'code', 40, 'Enter your order code.'));
  }));

  // The token travels in the body, so it stays out of server and proxy logs.
  customer.post('/supplier-link', handle(async (req, body) => {
    await limit(`supplier-link:${ipOf(req)}`, 60, 15);
    return readSupplierLink(text(body, 'token', 100));
  }));
  customer.post('/supplier-link/answer', handle(async (req, body) => {
    await limit(`supplier-link:${ipOf(req)}`, 60, 15);
    await answerSupplierLink(text(body, 'token', 100), body.reply);
  }));

  customer.get('/mine', requireJwtUser, handle(async (req) => {
    await rollPools();
    return { pools: await listMyPools(req.authUser!.id) };
  }));

  customer.post('/read-file', requireJwtUser, handle(async (req, body) => {
    await limit(`read-file:${req.authUser!.id}`, 15, 60);
    return parseOrder(body);
  }));

  customer.post('/orders', requireJwtUser, handle(async (req, body) => {
    const lines = linesFrom(body);
    if (lines.some((l) => l.endUse === 'unknown')) throw new PoolError(400, 'Choose what each item is for. Customs will ask.');
    await market.guardControlled(req.authUser!.id, lines);
    const [user] = await db.update(merchantUsers).set({
      deliveryCity: requiredText(body, 'deliveryCity', 80, 'Enter your delivery city.'),
      maxFreightUsd: optionalNumber(body, 'maxFreightUsd', 1, 100_000, 'Enter a valid transport limit in USD.'),
    }).where(eq(merchantUsers.id, req.authUser!.id)).returning();
    const added = await addItems({
      userId: user.id, name: user.fullName, institution: user.businessName, email: user.email, phone: user.phone,
      deliveryCity: user.deliveryCity, tin: user.tin, withholdingExempt: user.withholdingExempt,
      maxFreightUsd: user.maxFreightUsd, contactVerified: user.contactVerifiedAt !== null,
    }, lines);
    await copyToOpenOrders(user);
    return { added: added.length };
  }));

  customer.patch('/items/:id', requireJwtUser, handle((req, body) => customerChangeItem(req.authUser!.id, idFrom(req), quantityFrom(body))));
  customer.delete('/items/:id', requireJwtUser, handle((req) => customerChangeItem(req.authUser!.id, idFrom(req), null)));
  customer.post('/:id/receipts', requireJwtUser, handle((req, body) => addReceipt(idFrom(req), { userId: req.authUser!.id }, receiptFrom(body))));
  customer.post('/:id/decline', requireJwtUser, handle((req, body) =>
    moveMember(idFrom(req), { userId: req.authUser!.id }, choice(body, 'action', ['drop', 'roll'] as const, 'drop'))
  ));
  customer.post('/:id/issues', requireJwtUser, handle((req, body) => reportIssue(
    idFrom(req), req.authUser!.id,
    choice<IssueKind>(body, 'kind', ['missing', 'damaged', 'warm', 'wrong', 'other'], 'other'),
    requiredText(body, 'details', 1000, 'Tell us what is wrong.')
  )));

  // ----- Staff -----
  const admin = Router();
  admin.use(requireStaff);

  admin.get('/', handle(async () => {
    await rollPools();
    const [views, settings, all] = await Promise.all([listPoolViews('all'), getSettings(), db.select().from(suppliers).orderBy(asc(suppliers.name))]);
    return {
      ...settings,
      missing: missingToTrade(settings.config, new Date().toISOString().slice(0, 10)),
      messaging: messagingReady(),
      suppliers: all.map((s) => ({ id: s.id, name: s.name, approved: s.approved, contactEmail: s.contactEmail, contactPhone: s.contactPhone })),
      pools: views.map((v) => ({
        id: v.id, poolCode: v.poolCode, supplierId: v.supplier.id, supplierName: v.supplier.name, stage: v.stage, closesAt: v.closesAt,
        labCount: v.members.filter((m) => m.itemCount > 0).length,
        itemCount: v.items.length, packageCount: v.packages.length, goodsKg: v.goodsKg, goodsUsd: v.goodsUsd,
        freightUsd: v.freightUsd, freightIsEstimate: v.freightIsEstimate,
        needsReview: v.items.filter((i) => i.needsReview).length,
        receiptsToCheck: v.members.flatMap((m) => m.receipts).filter((r) => r.status === 'submitted').length,
        openIssues: v.members.flatMap((m) => m.issues).filter((i) => i.status === 'open').length,
        /** HelixPool's fee on orders whose payment is confirmed. A cancelled pool earns nothing. */
        feesEarnedUsd: v.stage === 'cancelled' ? 0 : v.members.filter((m) => m.paid).reduce((s, m) => s + m.cost.feeUsd, 0),
        paidLabs: v.stage === 'cancelled' ? 0 : v.members.filter((m) => m.paid).length,
        feeMonth: (v.members.find((m) => m.quote)?.quote?.issuedAt ?? v.closesAt).slice(0, 7),
        overdue: v.stage === 'payment_due' ? v.members.filter((m) => m.itemCount > 0 && m.overdue && !m.paid).length : 0,
        blockers: v.blockers,
      })),
    };
  }));

  admin.patch('/settings', handle(async (_req, body) => {
    const message = `Choose ${MIN_CYCLE_DAYS} to ${MAX_CYCLE_DAYS} days.`;
    const cycleDays = optionalNumber(body, 'cycleDays', MIN_CYCLE_DAYS, MAX_CYCLE_DAYS, message);
    if (cycleDays !== null && !Number.isInteger(cycleDays)) throw new PoolError(400, message);
    const shareBy = 'shareBy' in body ? choice(body, 'shareBy', ['item', 'packed'] as const, 'packed') : undefined;
    if (cycleDays !== null || shareBy) await updateSettings({ ...(cycleDays === null ? {} : { cycleDays }), ...(shareBy ? { shareBy } : {}) });
    if (body.config) await updateConfig(body.config);
  }));

  admin.get('/pools/:id', handle(async (req) => {
    const [view, { config }] = await Promise.all([getAdminPoolView(idFrom(req)), getSettings()]);
    return { ...view, order: supplierOrderView(view, config) };
  }));
  admin.post('/pools/:id/close', handle((req) => closePoolEarly(idFrom(req))));
  admin.post('/pools/:id/advance', handle((req, body) => advancePool(idFrom(req), choice<PoolStage>(body, 'toStage', POOL_STAGES, 'open'))));
  admin.post('/pools/:id/withdraw-quotes', handle((req) => withdrawQuotes(idFrom(req))));
  admin.post('/pools/:id/cancel', handle((req, body) => cancelPool(idFrom(req), requiredText(body, 'reason', 300, 'Say why. Labs will see this.'))));
  admin.post('/pools/:id/supplier-link', handle((req) => createSupplierLink(idFrom(req))));
  admin.post('/pools/:id/use-reply', handle((req) => useSupplierReply(idFrom(req))));
  admin.post('/pools/:id/members/:memberId/move', handle((req, body) =>
    moveMember(idFrom(req), { memberId: idFrom(req, 'memberId') }, choice(body, 'action', ['drop', 'roll'] as const, 'roll'))
  ));

  admin.patch('/pools/:id', handle(async (req, body) => {
    const patch: PoolPatch = {};
    if ('freightQuoteUsd' in body) patch.freightQuoteUsd = optionalNumber(body, 'freightQuoteUsd', 0, 1_000_000, 'Enter a valid transport charge in USD.');
    if ('localCostUsd' in body) patch.localCostUsd = optionalNumber(body, 'localCostUsd', 0, 1_000_000, 'Enter valid clearing and handling charges in USD.');
    if ('stockConfirmed' in body) patch.stockConfirmed = body.stockConfirmed === true;
    if ('readyDate' in body) {
      patch.readyDate = text(body, 'readyDate', 10);
      if (patch.readyDate && !(/^\d{4}-\d{2}-\d{2}$/.test(patch.readyDate) && !Number.isNaN(Date.parse(patch.readyDate)))) throw new PoolError(400, 'Enter a valid ready date.');
    }
    if ('supplierOrderRef' in body) patch.supplierOrderRef = text(body, 'supplierOrderRef', 120);
    if ('carrier' in body) patch.carrier = text(body, 'carrier', 80);
    if ('trackingNumber' in body) patch.trackingNumber = text(body, 'trackingNumber', 120);
    if (Array.isArray(body.clearing)) patch.clearing = [...new Set(body.clearing.map(String))].filter((id) => /^[a-z]{1,20}$/.test(id)).slice(0, 20);
    await updatePool(idFrom(req), patch);
  }));

  admin.patch('/items/:id', handle((req, body) => adminUpdateItem(idFrom(req), {
    temperature: 'temperature' in body ? choice<Temperature>(body, 'temperature', TEMPERATURES, 'unknown') : undefined,
    hazard: 'hazard' in body ? choice<Hazard>(body, 'hazard', HAZARDS, 'unknown') : undefined,
    quantity: 'quantity' in body ? quantityFrom(body) : undefined,
    unitWeightG: weightFrom(body) ?? undefined,
    dims: 'dims' in body ? dimsFrom(body) : undefined,
    unitPriceUsd: 'unitPriceUsd' in body ? priceFrom(body) : undefined,
    endUse: 'endUse' in body ? choice<EndUse>(body, 'endUse', END_USES, 'unknown') : undefined,
    hsCode: 'hsCode' in body ? text(body, 'hsCode', 14).replace(/[^\d.]/g, '') : undefined,
    dutyPct: optionalNumber(body, 'dutyPct', 0, 100, 'Duty must be between 0 and 100%.') ?? undefined,
    vatExempt: 'vatExempt' in body ? body.vatExempt === true : undefined,
    levyExempt: 'levyExempt' in body ? body.levyExempt === true : undefined,
    permits: 'permits' in body ? permitsFrom(body) : undefined,
    approve: body.approve === true,
  })));
  admin.post('/items/:id/move', handle((req, body) => adminMoveItem(idFrom(req), choice(body, 'action', ['drop', 'roll'] as const, 'roll'))));

  /** Enter an order for a lab that wrote or phoned instead of using the site. */
  admin.post('/orders', handle(async (_req, body) => {
    const contact = {
      userId: null,
      name: requiredText(body, 'name', 120, "Enter the customer's name."),
      institution: requiredText(body, 'institution', 160, 'Enter the lab or institution.'),
      email: text(body, 'email', 160),
      phone: text(body, 'phone', 40),
      deliveryCity: requiredText(body, 'deliveryCity', 80, 'Enter the delivery city.'),
      tin: text(body, 'tin', 20), withholdingExempt: false, maxFreightUsd: null,
      // Staff have just been in touch with them.
      contactVerified: true,
    };
    if (!/\d/.test(contact.phone) && !contact.email) throw new PoolError(400, 'Enter a phone number or an email address.');
    return { added: (await addItems(contact, linesFrom(body), true)).length };
  }));
  admin.post('/intake/:id', handle(async (req) => ({ added: await poolIntakeRequest(idFrom(req)) })));

  admin.post('/pools/:id/members/:memberId/receipts', handle((req, body) => addReceipt(idFrom(req), { memberId: idFrom(req, 'memberId') }, receiptFrom(body))));
  admin.post('/receipts/:id/decision', handle((req, body) => {
    const status = choice(body, 'status', ['verified', 'rejected'] as const, 'rejected');
    if (status === 'verified' && body.seenInBank !== true) throw new PoolError(400, 'Tick that the money is in the bank account. A receipt alone is not proof.');
    return decideReceipt(idFrom(req), status, text(body, 'note', 300));
  }));
  admin.get('/receipts/:id/file', handle(async (req) => {
    const receipt = await getReceiptFile(idFrom(req));
    return { fileName: receipt.fileName, mimeType: receipt.mimeType, contentBase64: receipt.contentBase64 };
  }));
  admin.post('/issues/:id/resolve', handle((req, body) => resolveIssue(
    idFrom(req), requiredText(body, 'resolution', 500, 'Say how it was settled. The lab will see this.'),
    optionalNumber(body, 'refundUsd', 0, 1_000_000, 'Enter a valid refund in USD.')
  )));

  admin.post('/suppliers', handle(async (_req, body) => {
    const name = requiredText(body, 'name', 160, "Enter the supplier's name.");
    const all = await db.select({ name: suppliers.name }).from(suppliers);
    if (all.some((s) => supplierKey(s.name) === supplierKey(name))) throw new PoolError(409, 'That supplier is already on the list.');
    await db.insert(suppliers).values({
      name, region: text(body, 'country', 80), category: 'Reagents', leadTimeDays: 0, reliabilityScore: 0, minOrderUsd: 0,
      contactEmail: text(body, 'contactEmail', 160), contactPhone: text(body, 'contactPhone', 40), verified: false,
      description: text(body, 'sells', 300), isDemo: false, approved: true,
    });
  }));
  admin.patch('/suppliers/:id', handle(async (req, body) => {
    await db.update(suppliers).set({
      ...('contactEmail' in body ? { contactEmail: text(body, 'contactEmail', 160) } : {}),
      ...('contactPhone' in body ? { contactPhone: text(body, 'contactPhone', 40) } : {}),
      ...('approved' in body ? { approved: body.approved === true } : {}),
    }).where(eq(suppliers.id, idFrom(req)));
  }));
  admin.post('/suppliers/merge', handle((_req, body) => mergeSuppliers(Number(body.fromId) || 0, Number(body.toId) || 0)));

  return { customer, admin };
}
