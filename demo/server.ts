/**
 * Stand-in for the backend. Prices, packing, permits, blockers and quotes come from the same src/lib
 * code as the real server; only storage and sign-in are simulated, in this browser.
 */
import { priceBasket, type BasketLine } from '../src/lib/basket';
import { DEFAULT_CONFIG, missingToTrade, publicConfig, readConfig, type BusinessConfig } from '../src/lib/business';
import { guessTax, round2 } from '../src/lib/landedCost';
import { classifyItem, packageLabel, planPackages, type ShareBy } from '../src/lib/poolingEngine';
import { DAY_MS, EDITABLE_STAGES, nextStage, nextWindow, type PoolStage } from '../src/lib/poolLifecycle';
import {
  buildPoolView, makeQuote, memberPoolView, toPlanItem,
  type IssueData, type IssueKind, type ItemData, type MemberData, type PoolData, type PoolView, type ReceiptData, type SupplierData,
} from '../src/lib/poolView';
import { stageMessage } from '../src/lib/stageMessages';
import { forPool } from '../src/lib/sequence';
import { findSupplier, supplierKey } from '../src/lib/supplierMatching';
import { cleanReply, demandSummary, supplierOrderView, type SupplierReply } from '../src/lib/supplierOrder';
import type { AuthUserDto } from '../src/services/apiService';
import { createMarket, type Market, type MarketUser, type Store, type Tables } from '../src/lib/marketService';
import { supplierKey as brandKey } from '../src/lib/supplierMatching';
import { STARTER_DISTRIBUTORS } from '../src/lib/starterDistributors';
import { seedMarket } from './sampleMarket';
import { BUSINESS, DIRECTORY, intakeRequest, LABS, PAY_TO, seed } from './sample';

type Row = Record<string, any>;
interface Pool extends PoolData { supplierId: number; hasLink: boolean; reply: (SupplierReply & { repliedAt: string }) | null }
interface Member extends MemberData { poolId: number; key: string }
interface Item extends ItemData { poolId: number; active: boolean; packageKey: string; intakeId?: number }
interface Receipt extends ReceiptData { poolId: number; mimeType: string }
interface Account { id: number; payee: string; details: string; status: string; createdByName: string; approvedByName: string; createdAt: string; mine: boolean }
export interface State {
  nextId: number; cycleDays: number; shareBy: ShareBy; config: BusinessConfig; users: AuthUserDto[]; suppliers: SupplierData[];
  aliases: Array<{ aliasKey: string; supplierId: number }>; pools: Pool[]; members: Member[]; items: Item[]; receipts: Receipt[];
  issues: Array<IssueData & { poolId: number }>; events: Array<{ id: number; poolId: number; kind: string; message: string; createdAt: string }>;
  intake: Row[]; accounts: Account[]; log: Row[]; market: { [K in keyof Tables]: Tables[K][] };
}
type Contact = Omit<MemberData, 'id' | 'quote'>;

class DemoError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const fail = (status: number, message: string): never => { throw new DemoError(status, message); };

const KEY = 'helixpool-demo-7';
const files = new Map<number, string>(); // receipt contents stay in memory only
const SAMPLE_FILE = btoa('Sample receipt for the HelixPool demo');
let S: State;
let session: { userId: number | null; staff: boolean } = { userId: null, staff: false };
export const signInAs = (userId: number | null, staff: boolean) => { session = { userId, staff }; };
const id = () => (S.nextId += 1);
const iso = (d = new Date()) => d.toISOString();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* the demo works without it */ } };

export function startOver() {
  const now = iso();
  S = {
    nextId: 100, cycleDays: 7, shareBy: 'packed', aliases: [], pools: [], members: [], items: [], receipts: [], issues: [], events: [], log: [],
    config: readConfig({ ...BUSINESS, partnerFeeUsd: 20 }, DEFAULT_CONFIG),
    users: LABS.map(({ orders: _orders, ...l }) => ({
      ...l, institutionType: 'research_lab', role: 'buyer', withholdingExempt: false, deliveryCity: 'Kampala', maxFreightUsd: null, contactVerified: true, createdAt: now,
    })),
    suppliers: DIRECTORY,
    intake: [intakeRequest()],
    market: { distributors: [], brands: [], prices: [], requests: [], invites: [], orders: [], shelf: [], files: [], blobs: [], reminders: [], approvals: [] },
    accounts: [{ id: 1, payee: 'importer', details: PAY_TO, status: 'approved', createdByName: 'Demo colleague', approvedByName: 'Demo owner', createdAt: now, mine: false }],
  };
  seed(tools);
  ready = seedQuotes();
  save();
}

// ---------------------------------------------------------------- quotes: the real service over arrays

let ready: Promise<void> = Promise.resolve();
export const whenReady = () => ready;
let clock = 0; // moves back while sample history is made
const fits = (row: object, where: object = {}) => Object.entries(where).every(([k, v]) => (Array.isArray(v) ? v.includes((row as Row)[k]) : (row as Row)[k] === v));
const table = (name: keyof Tables) => S.market[name] as Row[];
const marketStore = {
  find: async (name: keyof Tables, where?: object) => structuredClone(table(name).filter((r) => fits(r, where))),
  add: async (name: keyof Tables, rows: object[]) => structuredClone(rows.map((r) => { const row = { ...structuredClone(r), id: table(name).reduce((m, x) => Math.max(m, x.id), 0) + 1 }; table(name).push(row); return row; })),
  set: async (name: keyof Tables, rowId: number, patch: object) => void Object.assign(table(name).find((r) => r.id === rowId)!, structuredClone(patch)),
  remove: async (name: keyof Tables, where: object) => void ((S.market as Row)[name] = table(name).filter((r) => !fits(r, where))),
  searchPrices: async (words: string[], firms: number[], limit: number) => S.market.prices.filter((p) => firms.includes(p.distributorId) && words.every((w) => p.search.includes(w))).slice(0, limit),
  async alone(_key: string, fn: (s: Store) => Promise<unknown>) {
    const before = structuredClone(S.market);
    try { return await fn(marketStore); } catch (err) { S.market = before; throw err; }
  },
} as unknown as Store;
/** Good enough to tell links apart here. The real server signs them with its secret. */
const sign = (text: string) => { let h = 7; for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 2_147_483_647; return `demo${String(h).padStart(28, '0')}`; };
const market: Market = createMarket({
  store: marketStore, fail, sign, appUrl: '', send: async (to) => (to.email ? 'email' : ''), verified: async () => true, now: () => new Date(Date.now() + clock),
  suppliers: async () => S.suppliers.map((s) => ({ id: s.id, name: s.name, contactEmail: '' })), config: async () => S.config,
});
const marketUser = (userId: number | null): MarketUser => { const u = S.users.find((x) => x.id === userId) ?? fail(401, 'Please sign in.'); return { ...u, contactVerified: true } as MarketUser; };
async function seedQuotes() {
  await seedMarket(market, marketUser, (days) => { clock = days * DAY_MS; });
  for (const { brands, ...d } of STARTER_DISTRIBUTORS) {
    const [row] = await marketStore.add('distributors', [{ ...d, contactName: '', email: '', phone: '', generalSupplies: false, status: 'to_contact', agreedOn: '', planFeeUsd: 0, planUntil: '', accessVersion: 1, promise: null, createdAt: iso() }]);
    await marketStore.add('brands', brands.map((b) => ({ ...b, distributorId: row.id, brandKey: brandKey(b.brand), checkedOn: '', expiresOn: '', fileId: 0, remindedAt: '' })));
  }
  clock = 0;
  save();
}
const linkFor = (d: Tables['distributors']) => `#/partner/p${d.id}.${d.accessVersion}.${sign(`p:${d.id}:${d.accessVersion}`)}`;
export const partnerPages = () => S.market.distributors.filter((d) => d.status === 'approved').map((d) => ({ view: linkFor(d), label: d.name }));

function marketRoute(method: string, path: string, b: Row): Promise<unknown> {
  const parts = path.split('/').slice(1);
  const at = `${method} /${parts.map((p) => (/^\d+$/.test(p) ? '#' : p)).join('/')}`;
  const n = Number(parts.find((p) => /^\d+$/.test(p)));
  const me = () => marketUser(session.userId);
  const open: Record<string, () => Promise<unknown>> = {
    'POST /market/shelf': () => market.shelf(b), 'POST /market/plan': () => market.plan(b), 'POST /market/prices/search': () => market.searchPrices(b), 'GET /market/requests': () => market.listMine(me()), 'POST /market/requests': () => market.createRequest(me(), b),
    'POST /market/requests/#/ask': () => market.askMore(me(), n, b), 'POST /market/requests/#/close': () => market.closeRequest(me(), n), 'POST /market/requests/#/orders': () => market.placeOrder(me(), n, b),
    'POST /market/requests/#/sequences': () => market.showSequences(me(), n, b),
    'POST /market/invites/#/quote': () => market.labQuote(me(), n, b.quote), 'POST /market/orders/#': () => market.labOrder(me(), n, b),
    'POST /market/seller/open': () => market.openInvite(b.token), 'POST /market/seller/quote': () => market.answerInvite(b.token, b.quote), 'POST /market/seller/decline': () => market.declineInvite(b.token, b), 'POST /market/seller/order': () => market.sellerOrder(b.token, b.orderId, b),
    'POST /market/orders/#/again': () => market.reorder(me(), n, b), 'POST /market/orders/#/reminder': () => market.setReminder(me(), n, b), 'GET /market/files/#': () => market.labFile(me(), n), 'GET /market/terms': () => market.terms(),
    'GET /market/approvals': () => market.myApprovals(me()), 'POST /market/approvals': () => market.applyApproval(me(), b),
    'POST /market/partner/approvals': () => market.partnerApprovals(b.token), 'POST /market/partner/approval': () => market.claimApproval(b.token, b),
    'POST /admin/market/approvals/#': () => market.checkApproval(n, b), 'POST /admin/market/requests/#/clear': () => market.clearRequest(n, b),
    'POST /market/seller/file': () => market.sellerFile(b.token, b.fileId), 'POST /market/partner/file': () => market.partnerFile(b.token, b.fileId), 'POST /market/partner/promise': () => market.acceptPromise(b.token, b),
    'POST /admin/market/distributors/#/plan': () => market.recordPlan(n), 'GET /admin/market/files/#': () => market.staffFile(n),
    'POST /market/partner/open': () => market.portal(b.token), 'POST /market/partner/save': () => market.savePartner(b.token, b), 'POST /market/partner/brand': () => market.claimBrand(b.token, b), 'POST /market/partner/prices': () => market.savePrices(b.token, b),
    'POST /market/partner/join': () => market.join(b), 'POST /market/partner/link': () => market.sendPortalLink(b.email),
  };
  const staff: Record<string, () => Promise<unknown>> = {
    'GET /admin/market': () => market.overview(), 'GET /admin/market/shelf': () => market.staffShelf(), 'POST /admin/market/shelf': () => market.addShelfItem(b), 'POST /admin/market/shelf/hide': () => market.hideShelfItem(b), 'POST /admin/market/shelf/#/show': () => market.showShelfItem(n), 'POST /admin/market/requests/#/plan': () => market.staffPlan(n), 'POST /admin/market/requests/#/ask': () => market.staffAddSellers(n, b),
    'POST /admin/market/invites/#/quote': () => market.staffQuote(n, b.quote), 'POST /admin/market/invites/#': () => market.staffInvite(n, b), 'POST /admin/market/distributors': () => market.saveDistributor(null, b), 'PATCH /admin/market/distributors/#': () => market.saveDistributor(n, b),
    'POST /admin/market/distributors/#/status': () => market.setStatus(n, b.status), 'POST /admin/market/distributors/#/brands': () => market.staffBrand(n, b), 'POST /admin/market/distributors/#/link': () => market.portalLink(n, b.renew === true), 'POST /admin/market/brands/#': () => market.checkBrand(n, b),
  };
  return (open[at] ?? (session.staff ? staff[at] : undefined) ?? (() => fail(404, 'This part is not in the demo.')))();
}

const tools = {
  get state() { return S; },
  order: (userId: number, line: Partial<BasketLine>) => addItem(labContact(userId), basketLine(line)),
  close: (poolId: number) => closePool(poolBy(poolId), new Date(), false),
  readyToQuote(poolId: number, freightQuoteUsd: number, localCostUsd: number) {
    live(poolId).forEach((i) => Object.assign(i, { needsReview: false, reviewReasons: [], priceConfirmed: true, taxConfirmed: true }));
    const readyDate = iso(new Date(Date.now() + 9 * DAY_MS)).slice(0, 10);
    Object.assign(poolBy(poolId), { freightQuoteUsd, localCostUsd, stockConfirmed: true, readyDate });
  },
  advance: (poolId: number, to: PoolStage) => advance(poolId, to),
  pay(poolId: number, userId: number, verify: boolean) {
    const m = view(poolId).members.find((x) => x.userId === userId)!;
    addReceipt(poolId, m, { amountUsd: m.dueUsd, reference: `DEMO-${m.id}`, fileName: 'sample-receipt.pdf', mimeType: 'application/pdf' }, verify);
  },
  update: (poolId: number, patch: Partial<Pool>) => void Object.assign(poolBy(poolId), patch),
  steps: (poolId: number) => view(poolId).steps.map((s) => s.id),
  rollPools: () => rollPools(),
};
export type Tools = typeof tools;

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { S = JSON.parse(raw); return; }
  } catch { /* fall through to fresh data */ }
  startOver();
}

/** Pretend the week is over: every open pool reaches its closing time now. */
export function skipToClosing(): number {
  const now = new Date();
  const open = S.pools.filter((p) => p.stage === 'open');
  const filled = open.filter((p) => live(p.id).length > 0).length;
  open.forEach((p) => { p.closesAt = iso(now); });
  rollPools(now);
  save();
  return filled;
}
/** Orders a supplier could be confirming now. */
export const supplierOrders = () => S.pools.filter((p) => p.stage === 'closed').map((p) => ({ token: `demo-${p.id}`, label: `${supplierOf(p).name}, ${p.poolCode}` }));

// ---------------------------------------------------------------- weekly rhythm

const live = (poolId: number) => S.items.filter((i) => i.poolId === poolId && i.active);
const log = (poolId: number, kind: string, message: string) => void S.events.push({ id: id(), poolId, kind, message, createdAt: iso() });
const poolBy = (poolId: number) => S.pools.find((p) => p.id === poolId) ?? fail(404, 'Pool not found.');
const supplierOf = (pool: Pool) => S.suppliers.find((s) => s.id === pool.supplierId)!;
const openPoolOf = (supplierId: number) => S.pools.find((p) => p.supplierId === supplierId && p.stage === 'open');
const approved = (payee: string) => S.accounts.find((a) => a.payee === payee && a.status === 'approved')?.details ?? '';
const payees = (pool: Pool) => (S.config.buyingModel === 'distributor' ? { main: 'importer', fee: '' } : { main: `supplier:${pool.supplierId}`, fee: 'helixpool' });

function openPool(s: SupplierData, closesAt: Date) {
  const poolId = id();
  S.pools.push({
    id: poolId, poolCode: `${supplierKey(s.name).toUpperCase().slice(0, 8) || 'POOL'}-${String(poolId).padStart(4, '0')}`, supplierId: s.id, stage: 'open',
    closesAt: iso(closesAt), shareBy: S.shareBy, freightQuoteUsd: null, localCostUsd: null, stockConfirmed: false, readyDate: '', paymentDueAt: null,
    supplierOrderRef: '', carrier: '', trackingNumber: '', clearing: [], hasLink: false, reply: null,
  });
}
function closePool(pool: Pool, now: Date, early: boolean) {
  pool.stage = 'closed';
  log(pool.id, 'stage', early ? 'Closed early by the admin team' : 'Closed on schedule');
  openPool(supplierOf(pool), early ? new Date(now.getTime() + S.cycleDays * DAY_MS) : nextWindow(new Date(pool.closesAt), S.cycleDays, now).closesAt);
  notify(pool.id, 'closed');
}
function rollPools(now = new Date()) {
  for (const pool of S.pools.filter((p) => p.stage === 'open' && new Date(p.closesAt) <= now)) {
    if (live(pool.id).length > 0) closePool(pool, now, false);
    else pool.closesAt = iso(nextWindow(new Date(pool.closesAt), S.cycleDays, now).closesAt);
  }
  for (const s of S.suppliers) {
    if (!openPoolOf(s.id) && findSupplier(s.name, S.suppliers, S.aliases)?.id === s.id) openPool(s, new Date(now.getTime() + S.cycleDays * DAY_MS));
  }
}

const view = (poolId: number): PoolView => {
  const pool = poolBy(poolId);
  const pay = payees(pool);
  return buildPoolView({
    pool, supplier: supplierOf(pool), items: live(poolId), members: S.members.filter((m) => m.poolId === poolId),
    receipts: S.receipts.filter((r) => r.poolId === poolId), issues: S.issues.filter((i) => i.poolId === poolId),
    config: S.config, hasPaymentDetails: approved(pay.main) !== '' && (!pay.fee || approved(pay.fee) !== ''),
  });
};

/** The real app messages every lab here. The demo writes the first message in the history instead. */
function notify(poolId: number, to: PoolStage) {
  const v = view(poolId);
  const m = v.members.find((x) => x.itemCount > 0);
  const text = m && stageMessage(to, v, m);
  if (text) log(poolId, 'message', `Demo, not sent. Message to ${m.institution}: "${text}"`);
}

// ---------------------------------------------------------------- ordering

function reshuffle(poolId: number) {
  const items = live(poolId);
  const plan = planPackages(items.map(toPlanItem));
  for (const item of items) {
    const key = plan.packageKeyByItem.get(item.id)!;
    if (key === item.packageKey) continue;
    log(poolId, 'packing', item.packageKey ? `Moved "${item.productName}" from ${packageLabel(item.packageKey)} to ${packageLabel(key)}` : `Sorted "${item.productName}" into ${packageLabel(key)}`);
    item.packageKey = key;
  }
}
function memberFor(poolId: number, c: Contact, key: string): Member {
  const found = S.members.find((m) => m.poolId === poolId && m.key === key);
  if (found) return Object.assign(found, c);
  const member: Member = { ...c, id: id(), poolId, key, quote: null };
  S.members.push(member);
  return member;
}
const contactOf = (m: MemberData): Contact => {
  const { userId, name, institution, email, phone, deliveryCity, tin, maxFreightUsd, withholdingExempt, contactVerified } = m;
  return { userId, name, institution, email, phone, deliveryCity, tin, maxFreightUsd, withholdingExempt, contactVerified };
};
const labContact = (userId: number): Contact => {
  const u = S.users.find((x) => x.id === userId)!;
  return contactOf({ ...u, userId, name: u.fullName, institution: u.businessName, quote: null });
};

function addItem(contact: Contact, line: BasketLine, byStaff = false, intakeId?: number) {
  rollPools();
  let supplier = findSupplier(line.supplierName, S.suppliers, S.aliases);
  if (!supplier) {
    supplier = { id: id(), name: line.supplierName, region: 'Not set', category: 'Reagents', description: byStaff ? '' : 'Suggested by a lab', contactEmail: '', contactPhone: '', approved: byStaff };
    S.suppliers.push(supplier);
    rollPools();
  }
  if (S.config.launchSupplierIds.length > 0 && !byStaff && !S.config.launchSupplierIds.includes(supplier.id)) fail(409, `We are not ordering from ${supplier.name} yet. Contact us and we will add your vote for it.`);
  const pool = openPoolOf(supplier.id)!;
  const member = memberFor(pool.id, contact, contact.userId ? `u:${contact.userId}` : `p:${contact.phone || contact.email}`);
  const c = classifyItem({ productName: line.productName, declaredTemperature: line.temperature, declaredHazard: line.hazard });
  const tax = guessTax(line.productName);
  S.items.push({
    id: id(), poolId: pool.id, memberId: member.id, productName: line.productName, sku: line.sku, quantity: line.quantity, unitPriceUsd: line.unitPriceUsd,
    priceConfirmed: false, unitWeightG: line.unitWeightG ?? c.suggestedWeightG, weightEstimated: line.unitWeightG === null, dims: line.dims,
    temperature: c.temperature, hazard: c.hazard, needsReview: true, reviewReasons: c.reviewReasons, reasons: c.reasons, care: c.care, note: line.note,
    endUse: line.endUse, hsCode: tax.hsCode, dutyPct: tax.dutyPct, vatExempt: false, levyExempt: false, taxConfirmed: false, permits: {}, active: true, packageKey: '', intakeId,
  });
  log(pool.id, 'order', `${contact.institution} added ${line.quantity} × ${line.productName}`);
  reshuffle(pool.id);
  return pool.id;
}

const itemBy = (itemId: number) => {
  const item = S.items.find((i) => i.id === itemId && i.active) ?? fail(404, 'Item not found.');
  return { item, pool: poolBy(item.poolId), member: S.members.find((m) => m.id === item.memberId)! };
};
const assertEditable = (pool: Pool) => { if (!EDITABLE_STAGES.includes(pool.stage)) fail(409, 'Quotes have gone out, so items and prices are fixed.'); };

function moveOut(pool: Pool, member: Member, items: Item[], action: string) {
  if (action === 'roll' && pool.stage === 'open') fail(409, 'This item is already in the open pool.');
  rollPools();
  const target = action === 'roll' ? openPoolOf(pool.supplierId)! : null;
  for (const item of items) {
    if (!target) { item.active = false; item.intakeId = undefined; log(pool.id, 'order', `Removed "${item.productName}"`); continue; }
    Object.assign(item, { memberId: memberFor(target.id, contactOf(member), member.key).id, poolId: target.id, packageKey: '', priceConfirmed: false });
    log(pool.id, 'order', `Moved "${item.productName}" to next pool ${target.poolCode}`);
  }
  if (target) reshuffle(target.id);
  reshuffle(pool.id);
  if (pool.stage !== 'open' && live(pool.id).length === 0) { pool.stage = 'cancelled'; log(pool.id, 'stage', 'Cancelled because no items are left'); }
}
function moveMember(poolId: number, member: Member | undefined, action: string, byLab: boolean) {
  const pool = poolBy(poolId);
  if (!member) return fail(404, 'Order not found.');
  if (!(byLab ? ['payment_due'] : [...EDITABLE_STAGES, 'payment_due']).includes(pool.stage)) fail(409, 'Payments for this pool are settled, so this order can no longer be taken out.');
  if (S.receipts.some((r) => r.memberId === member.id && r.status !== 'rejected')) fail(409, byLab ? 'You have already sent a receipt. Contact us and we will sort out a refund.' : `${member.institution} has sent a payment receipt. Reject it first if the money was returned.`);
  member.quote = null;
  log(poolId, 'order', byLab ? `${member.institution} declined its quote${action === 'roll' ? ' and asked for next week' : ''}` : `${member.institution} moved to next week`);
  moveOut(pool, member, live(poolId).filter((i) => i.memberId === member.id), action);
}

function advance(poolId: number, to: PoolStage) {
  const pool = poolBy(poolId);
  if (pool.stage === 'open' || nextStage(pool.stage) !== to) fail(409, 'This pool has moved on. Refresh to see its current stage.');
  const v = view(poolId);
  if (v.blockers.length > 0) fail(409, v.blockers.join(' '));
  const now = new Date();
  if (to === 'payment_due') {
    const pay = payees(pool);
    const details = { payTo: approved(pay.main), feePayTo: pay.fee ? approved(pay.fee) : '' };
    for (const m of v.members.filter((x) => x.itemCount > 0)) S.members.find((x) => x.id === m.id)!.quote = makeQuote(v, m, S.config, details, now);
    pool.paymentDueAt = iso(new Date(now.getTime() + S.config.paymentDays * DAY_MS));
  }
  pool.stage = to;
  log(poolId, 'stage', `Moved to: ${to.replace('_', ' ')}`);
  notify(poolId, to);
}

function addReceipt(poolId: number, member: { id: number } | undefined, b: Row, verified: boolean) {
  const row = S.members.find((m) => m.id === member?.id && m.poolId === poolId);
  if (!row) return fail(404, 'Order not found.');
  if (poolBy(poolId).stage !== 'payment_due' || !row.quote) fail(409, 'Receipts can be added once your final quote has been sent.');
  const amountUsd = num(b.amountUsd, 0.01, 1e7, 'Enter the amount you paid in USD.') ?? fail(400, 'Enter the amount you paid in USD.');
  const reference = need(b, 'reference', 'Enter the bank reference from the receipt.');
  if (S.receipts.some((r) => r.status !== 'rejected' && r.reference.toLowerCase() === reference.toLowerCase())) fail(409, 'That bank reference was already used on another receipt. Check it and try again.');
  const receipt: Receipt = { id: id(), poolId, memberId: row.id, amountUsd: round2(amountUsd), reference, fileName: str(b, 'fileName') || 'receipt', mimeType: b.mimeType, status: verified ? 'verified' : 'submitted', adminNote: '', createdAt: iso() };
  if (b.contentBase64) files.set(receipt.id, b.contentBase64);
  S.receipts.push(receipt);
  log(poolId, 'payment', `${row.institution}: receipt for $${receipt.amountUsd.toFixed(2)} ${verified ? 'recorded and verified' : 'received'}`);
}

// ---------------------------------------------------------------- reading what was typed

const str = (b: Row, key: string) => String(b[key] ?? '').trim();
const need = (b: Row, key: string, message: string) => str(b, key) || fail(400, message);
function num(value: unknown, min: number, max: number, message: string): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : fail(400, message);
}
const quantityOf = (b: Row) => {
  const n = num(b.quantity ?? 1, 1, 10_000, 'Quantity must be between 1 and 10,000.');
  return n !== null && Number.isInteger(n) ? n : fail(400, 'Enter a whole number for the quantity.');
};
const dimsOf = (d: Row | undefined) => (d && d.l && d.w && d.h ? { l: Number(d.l), w: Number(d.w), h: Number(d.h) } : null);
const basketLine = (b: Row, draft = false): BasketLine => ({
  supplierName: str(b, 'supplierName'), sku: str(b, 'sku'), quantity: quantityOf(b),
  unitPriceUsd: num(b.unitPriceUsd, 0, 1e6, 'Enter a valid price in USD.'), unitWeightG: num(b.unitWeightG, 1, 1e6, 'Weight must be between 1 g and 1,000 kg.'),
  dims: dimsOf(b.dims), temperature: b.temperature || 'unknown', hazard: b.hazard || 'unknown', endUse: b.endUse || 'unknown', ...made(b, draft),
});
const made = (b: Row, draft: boolean) => { try { return forPool({ productName: str(b, 'productName'), note: str(b, 'note') }, b.seq, draft); } catch (err) { return fail(400, (err as Error).message); } };
const linesOf = (b: Row) => (b.lines as Row[]).map((l) => {
  const line = basketLine(l);
  if (!line.supplierName) fail(400, 'Choose the supplier for every item.');
  if (!line.productName) fail(400, 'Enter the product name.');
  return line;
});

// ---------------------------------------------------------------- routes

function route(method: string, path: string, b: Row): unknown {
  const at = `${method} ${path}`;
  const m = (pattern: string) => {
    const hit = at.match(new RegExp(`^${pattern.replaceAll('#', '(\\d+)')}$`));
    return hit && hit.slice(1).map(Number);
  };
  let p: number[] | null;
  const me = () => S.users.find((u) => u.id === session.userId) ?? fail(401, 'Please sign in.');
  const myMember = (poolId: number) => S.members.find((x) => x.poolId === poolId && x.userId === me().id);
  const supplierPool = () => {
    const pool = S.pools.find((x) => `demo-${x.id}` === b.token);
    return pool ?? fail(404, 'This link has expired or was replaced. Please ask HelixPool for a new one.');
  };

  // ----- Labs
  if (at === 'GET /auth/me') return { user: S.users.find((u) => u.id === session.userId) ?? null };
  if (at === 'POST /auth/logout') { session.userId = null; return; }
  if (path.startsWith('/auth/') && method === 'POST') fail(400, 'Creating accounts and signing in are not part of the demo. Choose a lab under "View as" at the top.');
  if (at === 'PATCH /auth/profile') {
    const tin = str(b, 'tin').replace(/\s/g, '');
    if (tin && !/^\d{10}$/.test(tin)) fail(400, 'A Ugandan TIN has 10 digits.');
    const user = Object.assign(me(), {
      fullName: need(b, 'fullName', 'Enter your name.'), businessName: need(b, 'businessName', 'Enter your lab or institution.'), phone: need(b, 'phone', 'Enter a WhatsApp or phone number.'),
      institutionType: b.institutionType, tin, withholdingExempt: b.withholdingExempt === true, deliveryCity: str(b, 'deliveryCity'), maxFreightUsd: num(b.maxFreightUsd, 1, 1e5, 'Enter a valid transport limit in USD.'),
    });
    S.members.filter((x) => x.userId === user.id && EDITABLE_STAGES.includes(poolBy(x.poolId).stage)).forEach((x) => Object.assign(x, labContact(user.id)));
    return { user };
  }
  if (at === 'GET /weekly-pools') {
    const launch = S.config.launchSupplierIds;
    return {
      cycleDays: S.cycleDays, shareBy: S.shareBy, config: publicConfig(S.config), canReadFiles: false,
      suppliers: S.suppliers.filter((s) => s.approved).sort((x, y) => x.name.localeCompare(y.name)).map((s) => {
        const pool = openPoolOf(s.id);
        const items = pool ? live(pool.id) : [];
        return {
          id: s.id, name: s.name, country: s.region, category: s.category, sells: s.description, takingOrders: launch.length === 0 || launch.includes(s.id),
          pool: pool ? { poolCode: pool.poolCode, closesAt: pool.closesAt, labCount: new Set(items.map((i) => i.memberId)).size, itemCount: items.length } : null,
        };
      }),
    };
  }
  if (at === 'POST /weekly-pools/estimate') {
    return priceBasket({
      lines: b.lines.map(basketLine), suppliers: S.suppliers, aliases: S.aliases, config: S.config, shareBy: S.shareBy, withholdingExempt: b.withholdingExempt === true,
      pools: S.pools.filter((x) => x.stage === 'open').map((x) => ({ supplierId: x.supplierId, poolCode: x.poolCode, closesAt: x.closesAt, items: live(x.id).map(toPlanItem) })),
    });
  }
  if (at === 'POST /weekly-pools/track') {
    const pool = S.pools.find((x) => x.poolCode === str(b, 'code').toUpperCase()) ?? fail(404, 'We could not find that code. It looks like IDT-0042 and is on your order.');
    return { poolCode: pool.poolCode, stage: pool.stage, supplierName: supplierOf(pool).name };
  }
  if (at === 'POST /weekly-pools/supplier-link') {
    const pool = supplierPool();
    const recent = S.items.filter((i) => i.active && poolBy(i.poolId).supplierId === pool.supplierId && ['paid', 'ordered', 'shipped', 'arrived', 'completed'].includes(poolBy(i.poolId).stage));
    return { order: supplierOrderView(view(pool.id), S.config), demand: demandSummary(recent), reply: pool.reply, canReply: pool.stage === 'closed' };
  }
  if (at === 'POST /weekly-pools/supplier-link/answer') {
    const pool = supplierPool();
    if (pool.stage !== 'closed') fail(409, 'This order has been confirmed already. Please email us about any change.');
    const reply = cleanReply(b.reply, live(pool.id).map((i) => i.id));
    if (typeof reply === 'string') return fail(400, reply);
    pool.reply = { ...reply, repliedAt: iso() };
    return log(pool.id, 'supplier', 'The supplier answered through the private link');
  }
  if (at === 'GET /weekly-pools/mine') {
    const user = me();
    return {
      pools: S.pools.filter((x) => S.members.some((y) => y.poolId === x.id && y.userId === user.id)).sort((x, y) => y.id - x.id).flatMap((x) => {
        const v = view(x.id);
        const mine = v.members.find((y) => y.userId === user.id);
        return mine ? [memberPoolView(v, mine)] : [];
      }),
    };
  }
  if (at === 'POST /weekly-pools/orders') {
    const user = me();
    const lines = linesOf(b);
    if (lines.some((l) => l.endUse === 'unknown')) fail(400, 'Choose what each item is for. Customs will ask.');
    return market.guardControlled(user.id, lines).then(() => {
      Object.assign(user, { deliveryCity: need(b, 'deliveryCity', 'Enter your delivery city.'), maxFreightUsd: num(b.maxFreightUsd, 1, 1e5, 'Enter a valid transport limit in USD.') });
      lines.forEach((l) => addItem(labContact(user.id), l));
      return { added: lines.length };
    });
  }
  if ((p = m('(?:PATCH|DELETE) /weekly-pools/items/#'))) {
    const { item, pool, member } = itemBy(p[0]);
    if (member.userId !== me().id) fail(404, 'Item not found.');
    if (pool.stage !== 'open') fail(409, 'This pool has closed, so the order is final. Contact us if something is wrong.');
    if (method === 'DELETE') item.active = false; else item.quantity = quantityOf(b);
    log(pool.id, 'order', method === 'DELETE' ? `Removed "${item.productName}"` : `Quantity of "${item.productName}" changed to ${item.quantity}`);
    return reshuffle(pool.id);
  }
  if ((p = m('POST /weekly-pools/#/receipts'))) return addReceipt(p[0], myMember(p[0]), b, false);
  if ((p = m('POST /weekly-pools/#/decline'))) return moveMember(p[0], myMember(p[0]), b.action, true);
  if ((p = m('POST /weekly-pools/#/issues'))) {
    const member = myMember(p[0]) ?? fail(404, 'Order not found.');
    S.issues.push({ id: id(), poolId: p[0], memberId: member.id, kind: b.kind as IssueKind, details: need(b, 'details', 'Tell us what is wrong.'), status: 'open', resolution: '', refundUsd: 0, createdAt: iso() });
    return log(p[0], 'issue', `${member.institution} reported a problem: ${b.kind}`);
  }

  // ----- Staff
  if (at === 'GET /admin/status') return { needsSetup: false, setupCodeReady: true };
  if (at === 'POST /admin/login') fail(400, 'Staff sign-in is not part of the demo. Choose "HelixPool staff" under "View as" at the top.');
  if (!session.staff) fail(401, 'Please sign in again.');
  const staff = { id: 1, name: 'Demo owner', email: 'owner@example.test', role: 'owner', active: true, secondStep: true, mustChangePassword: false };
  if (method !== 'GET') S.log.unshift({ id: id(), staffName: staff.name, action: `${method} ${path.replace('/admin/', '')}`, detail: '', createdAt: iso() });
  if (at === 'GET /admin/me') return { staff };
  if (at === 'POST /admin/logout') { session.staff = false; return; }
  if (at === 'GET /admin/team') return { staff: [staff, { ...staff, id: 2, name: 'Demo colleague', email: 'colleague@example.test', role: 'staff' }], log: S.log.slice(0, 200) };
  if (path.startsWith('/admin/team') || path.startsWith('/admin/second-step')) fail(400, 'Changing staff accounts is not part of the demo.');
  if (at === 'GET /admin/labs') {
    return { labs: S.users.map((u) => ({ id: u.id, name: u.fullName, institution: u.businessName, email: u.email, phone: u.phone, city: u.deliveryCity, tin: u.tin, verified: u.contactVerified, joined: u.createdAt })) };
  }
  if ((p = m('POST /admin/labs/#/reset-code'))) return { code: '000000' };
  if (at === 'GET /admin/payment-details') return { alone: false, accounts: S.accounts.filter((a) => a.status !== 'retired').sort((x, y) => y.id - x.id) };
  if (at === 'POST /admin/payment-details') {
    S.accounts.push({ id: id(), payee: b.payee, details: need(b, 'details', 'Enter the bank details.'), status: 'pending', createdByName: staff.name, approvedByName: '', createdAt: iso(), mine: true });
    return;
  }
  if ((p = m('POST /admin/payment-details/#/discard'))) { S.accounts.find((a) => a.id === p![0])!.status = 'retired'; return; }
  if (m('POST /admin/payment-details/#/approve')) fail(403, 'Someone else must approve details that you entered.');

  if (at === 'GET /admin/pooling') {
    return {
      cycleDays: S.cycleDays, shareBy: S.shareBy, config: S.config, missing: missingToTrade(S.config, iso().slice(0, 10)), messaging: true,
      suppliers: S.suppliers.map(({ id: supplierId, name, approved: ok, contactEmail, contactPhone }) => ({ id: supplierId, name, approved: ok, contactEmail, contactPhone })).sort((x, y) => x.name.localeCompare(y.name)),
      pools: S.pools.map((x) => view(x.id)).sort((x, y) => x.closesAt.localeCompare(y.closesAt)).map((v) => {
        const active = v.members.filter((x) => x.itemCount > 0);
        const paid = v.stage === 'cancelled' ? [] : v.members.filter((x) => x.paid);
        return {
          id: v.id, poolCode: v.poolCode, supplierId: v.supplier.id, supplierName: v.supplier.name, stage: v.stage, closesAt: v.closesAt, labCount: active.length,
          itemCount: v.items.length, packageCount: v.packages.length, goodsKg: v.goodsKg, goodsUsd: v.goodsUsd, freightUsd: v.freightUsd, freightIsEstimate: v.freightIsEstimate,
          needsReview: v.items.filter((i) => i.needsReview).length, receiptsToCheck: v.members.flatMap((x) => x.receipts).filter((r) => r.status === 'submitted').length,
          openIssues: v.members.flatMap((x) => x.issues).filter((i) => i.status === 'open').length,
          feesEarnedUsd: paid.reduce((s, x) => s + x.cost.feeUsd, 0), paidLabs: paid.length, feeMonth: (v.members.find((x) => x.quote)?.quote?.issuedAt ?? v.closesAt).slice(0, 7),
          overdue: v.stage === 'payment_due' ? active.filter((x) => x.overdue && !x.paid).length : 0, blockers: v.blockers,
        };
      }),
    };
  }
  if (at === 'PATCH /admin/pooling/settings') {
    const days = num(b.cycleDays, 5, 7, 'Choose 5 to 7 days.');
    if (days) S.cycleDays = days;
    if (b.shareBy) { S.shareBy = b.shareBy; S.pools.filter((x) => x.stage === 'open').forEach((x) => { x.shareBy = b.shareBy; }); }
    if (b.config) { try { S.config = readConfig(b.config, S.config); } catch (err) { fail(400, (err as Error).message); } }
    return;
  }
  if ((p = m('GET /admin/pooling/pools/#'))) {
    const v = view(p[0]);
    return { ...v, supplierReply: poolBy(p[0]).reply, order: supplierOrderView(v, S.config), events: S.events.filter((e) => e.poolId === p![0]).reverse().slice(0, 100) };
  }
  if ((p = m('POST /admin/pooling/pools/#/close'))) {
    if (live(p[0]).length === 0) fail(409, 'This pool is empty, so there is nothing to order yet.');
    return closePool(poolBy(p[0]), new Date(), true);
  }
  if ((p = m('POST /admin/pooling/pools/#/advance'))) return advance(p[0], b.toStage);
  if ((p = m('POST /admin/pooling/pools/#/supplier-link'))) {
    poolBy(p[0]).hasLink = true;
    log(p[0], 'supplier', 'Made a private link for the supplier');
    return { token: `demo-${p[0]}` };
  }
  if ((p = m('POST /admin/pooling/pools/#/use-reply'))) {
    const pool = poolBy(p[0]);
    assertEditable(pool);
    const reply = pool.reply ?? fail(409, 'The supplier has not answered yet.');
    for (const i of live(pool.id)) {
      const line = reply.lines[i.id];
      if (line && line.unitPriceUsd !== null) Object.assign(i, { unitPriceUsd: line.unitPriceUsd, priceConfirmed: line.inStock, taxConfirmed: line.hsCode && line.hsCode !== i.hsCode ? false : i.taxConfirmed, hsCode: line.hsCode || i.hsCode });
    }
    Object.assign(pool, { freightQuoteUsd: reply.freightUsd, readyDate: reply.readyDate, stockConfirmed: live(pool.id).every((i) => reply.lines[i.id]?.inStock) });
    return log(pool.id, 'supplier', "Used the supplier's prices, transport charge and ready date");
  }
  if ((p = m('POST /admin/pooling/pools/#/withdraw-quotes'))) {
    if (S.receipts.some((r) => r.poolId === p![0] && r.status !== 'rejected')) fail(409, 'A lab has already paid, so its price cannot change. Cancel the pool and refund instead.');
    S.members.filter((x) => x.poolId === p![0]).forEach((x) => { x.quote = null; });
    Object.assign(poolBy(p[0]), { stage: 'closed', paymentDueAt: null });
    return log(p[0], 'stage', 'Quotes taken back for correction');
  }
  if ((p = m('POST /admin/pooling/pools/#/cancel'))) {
    const reason = need(b, 'reason', 'Say why. Labs will see this.');
    const v = view(p[0]);
    if (v.members.some((x) => x.receipts.some((r) => r.status === 'submitted'))) fail(409, 'Check the waiting receipts first, so we know what to refund.');
    for (const x of v.members.filter((y) => y.verifiedUsd > 0)) S.issues.push({ id: id(), poolId: p[0], memberId: x.id, kind: 'refund', details: `Pool cancelled: ${reason}`, status: 'open', resolution: '', refundUsd: x.verifiedUsd, createdAt: iso() });
    poolBy(p[0]).stage = 'cancelled';
    return log(p[0], 'stage', `Cancelled: ${reason}`);
  }
  if ((p = m('POST /admin/pooling/pools/#/members/#/move'))) return moveMember(p[0], S.members.find((x) => x.id === p![1]), b.action, false);
  if ((p = m('POST /admin/pooling/pools/#/members/#/receipts'))) return addReceipt(p[0], { id: p[1] }, b, true);
  if ((p = m('PATCH /admin/pooling/pools/#'))) {
    const pool = poolBy(p[0]);
    const patch: Partial<Pool> = {};
    if ('freightQuoteUsd' in b) patch.freightQuoteUsd = num(b.freightQuoteUsd, 0, 1e6, 'Enter a valid transport charge in USD.');
    if ('localCostUsd' in b) patch.localCostUsd = num(b.localCostUsd, 0, 1e6, 'Enter valid clearing and handling charges in USD.');
    if ('stockConfirmed' in b) patch.stockConfirmed = b.stockConfirmed === true;
    for (const key of ['readyDate', 'supplierOrderRef', 'carrier', 'trackingNumber'] as const) if (key in b) patch[key] = str(b, key);
    if (Array.isArray(b.clearing)) patch.clearing = b.clearing;
    const fixed = (['freightQuoteUsd', 'localCostUsd', 'stockConfirmed', 'readyDate'] as const).some((k) => k in patch && patch[k] !== pool[k]);
    if (fixed && !EDITABLE_STAGES.includes(pool.stage)) fail(409, 'Quotes have gone out, so these costs are fixed.');
    Object.assign(pool, patch);
    return;
  }
  if ((p = m('PATCH /admin/pooling/items/#'))) {
    const { item, pool } = itemBy(p[0]);
    assertEditable(pool);
    const next = { temperature: b.temperature || item.temperature, hazard: b.hazard || item.hazard };
    if (b.approve && (next.temperature === 'unknown' || next.hazard === 'unknown')) fail(400, 'Choose the storage temperature and hazard class before approving.');
    Object.assign(item, next);
    if ('quantity' in b) item.quantity = quantityOf(b);
    const grams = num(b.unitWeightG, 1, 1e6, 'Weight must be between 1 g and 1,000 kg.');
    if (grams !== null) Object.assign(item, { unitWeightG: grams, weightEstimated: false });
    if ('unitPriceUsd' in b) { item.unitPriceUsd = num(b.unitPriceUsd, 0, 1e6, 'Enter a valid price in USD.'); item.priceConfirmed = item.unitPriceUsd !== null; }
    for (const key of ['endUse', 'vatExempt', 'levyExempt', 'permits'] as const) if (key in b) Object.assign(item, { [key]: b[key] });
    const duty = num(b.dutyPct, 0, 100, 'Duty must be between 0 and 100%.');
    if (duty !== null) item.dutyPct = duty;
    if ('hsCode' in b) { item.hsCode = str(b, 'hsCode').replace(/[^\d.]/g, ''); item.taxConfirmed = item.hsCode !== '' && duty !== null; }
    if (b.approve) Object.assign(item, { needsReview: false, reviewReasons: [] });
    log(pool.id, 'order', b.approve ? `Storage and hazard checked for "${item.productName}"` : `Updated "${item.productName}"`);
    return reshuffle(pool.id);
  }
  if ((p = m('POST /admin/pooling/items/#/move'))) {
    const { item, pool, member } = itemBy(p[0]);
    assertEditable(pool);
    return moveOut(pool, member, [item], b.action);
  }
  if (at === 'POST /admin/pooling/orders') {
    const contact: Contact = {
      userId: null, name: need(b, 'name', "Enter the customer's name."), institution: need(b, 'institution', 'Enter the lab or institution.'), email: str(b, 'email'), phone: str(b, 'phone'),
      deliveryCity: need(b, 'deliveryCity', 'Enter the delivery city.'), tin: str(b, 'tin'), withholdingExempt: false, maxFreightUsd: null, contactVerified: true,
    };
    if (!/\d/.test(contact.phone) && !contact.email) fail(400, 'Enter a phone number or an email address.');
    return { added: linesOf(b).map((l) => addItem(contact, l, true)).length };
  }
  if ((p = m('POST /admin/pooling/receipts/#/decision'))) {
    const receipt = S.receipts.find((r) => r.id === p![0]) ?? fail(404, 'Receipt not found.');
    if (poolBy(receipt.poolId).stage !== 'payment_due') fail(409, 'Payments for this pool are already settled.');
    Object.assign(receipt, { status: b.status, adminNote: str(b, 'note') });
    return log(receipt.poolId, 'payment', `Receipt for $${receipt.amountUsd.toFixed(2)} ${b.status}`);
  }
  if ((p = m('GET /admin/pooling/receipts/#/file'))) {
    const receipt = S.receipts.find((r) => r.id === p![0])!;
    return { fileName: receipt.fileName, mimeType: receipt.mimeType, contentBase64: files.get(receipt.id) ?? SAMPLE_FILE };
  }
  if ((p = m('POST /admin/pooling/issues/#/resolve'))) {
    const issue = S.issues.find((i) => i.id === p![0])!;
    const refund = num(b.refundUsd, 0, 1e6, 'Enter a valid refund in USD.');
    Object.assign(issue, { status: 'resolved', resolution: need(b, 'resolution', 'Say how it was settled. The lab will see this.'), refundUsd: refund ?? issue.refundUsd });
    return log(issue.poolId, 'issue', `Problem settled: ${issue.resolution}`);
  }
  if (at === 'POST /admin/pooling/suppliers') {
    const name = need(b, 'name', "Enter the supplier's name.");
    if (S.suppliers.some((s) => supplierKey(s.name) === supplierKey(name))) fail(409, 'That supplier is already on the list.');
    S.suppliers.push({ id: id(), name, region: str(b, 'country'), category: 'Reagents', description: str(b, 'sells'), contactEmail: str(b, 'contactEmail'), contactPhone: str(b, 'contactPhone'), approved: true });
    return rollPools();
  }
  if ((p = m('PATCH /admin/pooling/suppliers/#'))) {
    const s = S.suppliers.find((x) => x.id === p![0])!;
    for (const key of ['contactEmail', 'contactPhone', 'approved'] as const) if (key in b) Object.assign(s, { [key]: b[key] });
    return;
  }
  if (at === 'POST /admin/pooling/suppliers/merge') return mergeSuppliers(Number(b.fromId), Number(b.toId));

  // ----- Orders that came by message
  if (at === 'GET /admin/intake') {
    return { requests: S.intake.map((r) => ({ ...r, lineItems: r.lineItems.map((l: Row) => ({ ...l, pooledInto: S.pools.find((x) => live(x.id).some((i) => i.intakeId === l.id))?.poolCode ?? null })) })) };
  }
  if (at === 'POST /admin/parse-order' || at === 'POST /admin/intake') fail(400, 'Reading a pasted order uses AI on the real server, so it is not part of this demo. Use the sample request below.');
  if ((p = m('PATCH /admin/intake/items/#'))) {
    const request = S.intake.find((r) => r.lineItems.some((l: Row) => l.id === p![0])) ?? fail(404, 'Line item not found.');
    const line = request.lineItems.find((l: Row) => l.id === p![0]);
    Object.assign(line, b);
    request.status = request.lineItems.some((l: Row) => l.approved) ? 'approved' : 'pending_review';
    return { item: line };
  }
  if ((p = m('DELETE /admin/intake/#'))) { S.intake = S.intake.filter((r) => r.id !== p![0]); return; }
  if ((p = m('POST /admin/pooling/intake/#'))) {
    const request = S.intake.find((r) => r.id === p![0])!;
    const waiting = request.lineItems.filter((l: Row) => !S.items.some((i) => i.active && i.intakeId === l.id));
    const ready = waiting.filter((l: Row) => l.approved);
    if (ready.length === 0) fail(400, 'Approve at least one item first.');
    const contact: Contact = { userId: null, name: request.name, institution: request.institution, email: request.email, phone: request.whatsapp, deliveryCity: request.deliveryCity, tin: '', withholdingExempt: false, maxFreightUsd: null, contactVerified: true };
    for (const l of ready) addItem(contact, basketLine({ ...l, supplierName: l.supplier, productName: l.description, sku: l.supplierSku, unitWeightG: l.estWeightG, temperature: l.temperatureRegime }), true, l.id);
    if (ready.length === waiting.length) request.status = 'batched';
    return { added: ready.length };
  }
  return fail(404, 'This part is not in the demo.');
}

function mergeSuppliers(fromId: number, toId: number) {
  if (fromId === toId) fail(400, 'Choose two different suppliers.');
  const from = S.suppliers.find((s) => s.id === fromId) ?? fail(404, 'Supplier not found.');
  const source = openPoolOf(fromId);
  const target = openPoolOf(toId) ?? fail(409, 'That supplier has already been merged into another one.');
  S.aliases = S.aliases.filter((a) => a.aliasKey !== supplierKey(from.name)).map((a) => (a.supplierId === fromId ? { ...a, supplierId: toId } : a));
  S.aliases.push({ aliasKey: supplierKey(from.name), supplierId: toId });
  if (!source) return;
  for (const i of live(source.id)) {
    const member = S.members.find((x) => x.id === i.memberId)!;
    Object.assign(i, { memberId: memberFor(target.id, contactOf(member), member.key).id, poolId: target.id, packageKey: '' });
  }
  source.stage = 'cancelled';
  log(target.id, 'order', `Took over orders from ${from.name}`);
  reshuffle(target.id);
}

/** Answer the app's own /api calls here in the page. Nothing leaves the browser. */
export function install() {
  load();
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://demo.invalid');
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    try {
      await ready;
      const method = (init?.method ?? 'GET').toUpperCase();
      rollPools();
      const path = url.pathname.slice(4);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const result = await (/^\/(admin\/)?market(\/|$)/.test(path) ? marketRoute : route)(method, path, body);
      save();
      return reply(200, result ?? { ok: true });
    } catch (err) {
      if (err instanceof DemoError) return reply(err.status, { error: err.message });
      console.error(err);
      return reply(500, { error: 'Something went wrong in the demo. Try "Start over".' });
    }
  };
}
