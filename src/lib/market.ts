/**
 * The quote service: one list from a lab goes to the distributors that can supply it, and comparable
 * quotes come back. Plain rules only, shared by the server, the screens and the demo.
 */
import { noBases, seqGaps, summary, type SeqShown } from './sequence.ts';
import { findSupplier, supplierKey } from './supplierMatching.ts';
import { brandLive, ENOUGH_QUOTES, TARGET_HOURS, wonOrders, type Batch, type Claim, type ColdRecord, type Promised } from './trust.ts';
import type { EndUse } from './ugandaPermits.ts';

export const COUNTRIES = ['Uganda', 'Kenya', 'Rwanda', 'Tanzania'] as const;
export const CURRENCIES = ['USD', 'UGX'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DAY = 86_400_000;

export interface RequestItem {
  id: number;
  productName: string;
  brand: string;
  sku: string;
  packSize: string;
  quantity: number;
  temperature: string;
  endUse: EndUse;
  /** The lab accepts a comparable product from another brand. */
  alternativesOk: boolean;
  note: string;
  /** A price the lab already saw. Never sent to distributors. */
  knownPriceUsd: number | null;
  /** Set when it was picked from the marketplace shelf. */
  catalogueId?: string;
  /** Set when it is made to a sequence: what the maker must know, and the sequences. */
  seq?: SeqShown;
}
export interface Contact { name: string; institution: string; email: string; phone: string }

export interface QuoteLine { price: number | null; offered: string; sku: string; differs: boolean }
export interface Quote {
  currency: Currency;
  /** By item id. A null price means they cannot supply it. */
  lines: Record<string, QuoteLine>;
  delivery: number;
  /** Tax still to be added on goods and delivery. 0 when the prices already include it. */
  taxPct: number;
  days: number;
  validUntil: string;
  coldChain: string;
  paymentTerms: string;
  note: string;
  at: string;
  /** Who typed it in. Only a distributor's own answers count towards its record. */
  by: 'distributor' | 'lab' | 'staff';
  /** Shortest shelf life on arrival, in months. */
  shelfMonths?: number;
  /** The seller's written promise on faulty goods. Missing when it never agreed. */
  promise?: Promised | null;
}

export type DistributorStatus = 'to_contact' | 'pending' | 'approved' | 'paused';
export interface Distributor {
  id: number; name: string; city: string; countries: string[]; contactName: string; email: string; phone: string; website: string; about: string;
  generalSupplies: boolean; status: DistributorStatus; agreedOn: string; planFeeUsd: number; planUntil: string; notes: string; accessVersion: number; createdAt: string;
  promise: Promised | null;
}
export interface Brand { id: number; distributorId: number; brand: string; brandKey: string; proof: string; checkedOn: string; expiresOn: string; fileId: number; remindedAt: string }
export interface Price {
  id: number; distributorId: number; brand: string; brandKey: string; productName: string; sku: string; skuKey: string; packSize: string;
  price: number; currency: Currency; temperature: string; search: string; listedOn: string;
}
export interface QuoteRequest {
  id: number; code: string; userId: number; status: 'open' | 'closed'; contact: Contact; country: string; city: string; neededBy: string; replyBy: string;
  note: string; items: RequestItem[]; allowMore: boolean; publicBuyer: boolean; createdAt: string;
  /** When more sellers were asked because quotes were missing. */
  widenedAt: string;
  /** The order this list repeats, or 0. */
  repeatOf: number;
  /** Why nothing has gone out yet: a controlled item our team must look at first. Empty once it is cleared. */
  heldReason: string;
}
export type InviteStatus = 'queued' | 'sent' | 'viewed' | 'quoted' | 'declined';
export interface Invite {
  id: number; requestId: number;
  /** 0 when the request goes to the maker because no distributor is known. */
  distributorId: number;
  sellerName: string; sellerEmail: string; itemIds: number[]; status: InviteStatus;
  /** How it was delivered. Empty means a person still has to send it. */
  channel: string; linkVersion: number; sentAt: string; viewedAt: string; repliedAt: string; remindedAt: string; reminders: number;
  declineReason: string; referral: string; quote: Quote | null; history: Quote[]; createdAt: string;
}
export const ORDER_STATUSES = ['with_office', 'placed', 'accepted', 'dispatched', 'delivered', 'declined', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_LABELS: Record<OrderStatus, string> = {
  with_office: 'With your procurement office', placed: 'Sent, waiting for the seller to accept', accepted: 'Accepted', dispatched: 'On its way',
  delivered: 'Delivered', declined: 'Declined by the seller', cancelled: 'Cancelled',
};
export type Condition = 'good' | 'missing' | 'damaged' | 'warm' | 'wrong' | 'expired';
export const CONDITION_LABELS: Record<Condition, string> = {
  good: 'Everything arrived as ordered', missing: 'Something is missing', damaged: 'Something is damaged', warm: 'It arrived too warm', wrong: 'Wrong item or batch', expired: 'Expired, or too little shelf life',
};
export interface MarketOrder {
  id: number; code: string; requestId: number; inviteId: number; userId: number; distributorId: number; sellerName: string; status: OrderStatus;
  itemIds: number[]; quote: Quote; poNumber: string; promisedOn: string; tracking: string; lots: string; deliveredOn: string;
  condition: Condition | ''; problem: string; problemReply: string; problemSettled: boolean; remindedAt: string; createdAt: string;
  events: Array<{ at: string; text: string }>;
  placedAt: string; batches: Batch[]; cold: ColdRecord | null; claim: Claim | null; repeatOf: number;
  /** When each kind of late answer was chased, so nobody is asked twice. */
  chased: Record<string, string>;
}

export const today = (now = new Date()) => now.toISOString().slice(0, 10);
export const addDays = (date: string, n: number) => today(new Date(Date.parse(date) + n * DAY));
export const skuKey = (sku: string) => sku.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const money = (n: number, currency: Currency) =>
  currency === 'USD' ? `$${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `UGX ${Math.round(n).toLocaleString('en-GB')}`;
const round = (n: number, currency: Currency) => (currency === 'USD' ? Math.round((n + Number.EPSILON) * 100) / 100 : Math.round(n));

/** A change staff made to the shelf: an added item, or a built-in one they hid. */
export interface ShelfChange { id: number; hides: string; itemGroup: string; name: string; packs: string[]; temperature: string; makers: string[]; use: string }

// ---------------------------------------------------------------- the list

/** What a distributor would have to ask before quoting. Empty means ready to send. */
export function gaps(item: Pick<RequestItem, 'productName' | 'brand' | 'sku' | 'packSize' | 'alternativesOk' | 'seq'>): string[] {
  // The amount is one of the questions, and any maker can make a sequence.
  if (item.seq) return seqGaps(item.seq);
  const missing: string[] = [];
  const sized = item.packSize || item.sku || /\d\s?(?:u|units?|µl|ul|ml|l|µg|ug|mg|g|kg|nmol|µmol|umol|bp|mer|rxns?|reactions?|preps?|tests?|assays?|tubes?|pcs|pack|cm|mm)\b/i.test(item.productName);
  if (!sized) missing.push('pack size');
  if (!item.sku && !item.brand && !item.alternativesOk) missing.push('brand or catalogue number');
  return missing;
}

export const eligible = (d: Distributor, country: string, planOk: boolean) =>
  d.status === 'approved' && d.agreedOn !== '' && (d.email !== '' || d.phone !== '') && d.countries.includes(country) && planOk;

export interface Match { distributorId: number; itemIds: number[]; brands: Array<Pick<Brand, 'id' | 'brand' | 'proof' | 'checkedOn' | 'expiresOn' | 'fileId'>>; general: boolean }
/** What is known about an item with no set maker: who makes such items, and who lists one. */
export interface AnyMaker { makes: (itemId: number, brandKey: string) => boolean; listedBy: (itemId: number, distributorId: number) => boolean }

/** Who can supply which items. Checked brands first; general suppliers only for items without a known brand holder. */
export function matchDistributors(items: RequestItem[], distributors: Distributor[], brands: Brand[], listed: Price[], any?: AnyMaker, on = today()): { matches: Match[]; unmatched: number[] } {
  const checked = brands.filter((b) => brandLive(b, on));
  const show = ({ id, brand, proof, checkedOn, expiresOn, fileId }: Brand) => ({ id, brand, proof, checkedOn, expiresOn, fileId });
  const covered = new Set<number>();
  const matches = distributors.map((d) => {
    const mine = checked.filter((b) => b.distributorId === d.id);
    const used = new Map<string, Match['brands'][number]>();
    const itemIds = items.filter((item) => {
      const key = item.brand ? supplierKey(item.brand) : listed.find((p) => p.distributorId === d.id && item.sku && p.skuKey === skuKey(item.sku))?.brandKey;
      const brand = key ? mine.find((b) => b.brandKey === key) : undefined;
      if (brand) used.set(brand.brandKey, show(brand));
      if (brand || item.brand || !(item.alternativesOk || item.seq) || !any) return Boolean(brand);
      const fits = mine.filter((b) => any.makes(item.id, b.brandKey));
      fits.forEach((b) => used.set(b.brandKey, show(b)));
      return fits.length > 0 || any.listedBy(item.id, d.id);
    }).map((i) => i.id);
    // Any maker will do, so general sellers may quote for it as well.
    itemIds.filter((i) => items.find((x) => x.id === i)!.brand || items.find((x) => x.id === i)!.sku).forEach((i) => covered.add(i));
    return { distributorId: d.id, itemIds, brands: [...used.values()], general: false };
  });
  // A seller of gloves and tubes does not need to see anyone's sequences.
  for (const d of distributors.filter((x) => x.generalSupplies)) {
    const match = matches.find((m) => m.distributorId === d.id)!;
    const extra = items.filter((i) => !covered.has(i.id) && !match.itemIds.includes(i.id) && !i.seq && (!i.brand || i.alternativesOk)).map((i) => i.id);
    if (extra.length === 0) continue;
    match.general = true;
    match.itemIds = [...match.itemIds, ...extra].sort((a, b) => a - b);
  }
  const reached = new Set(matches.flatMap((m) => m.itemIds));
  return { matches: matches.filter((m) => m.itemIds.length > 0), unmatched: items.filter((i) => !reached.has(i.id)).map((i) => i.id) };
}

/** Group items nobody covers by their maker, so the lab can write to the maker. */
export function makersFor(items: RequestItem[], unmatched: number[], suppliers: Array<{ id: number; name: string; contactEmail: string }>) {
  const groups = new Map<string, { name: string; email: string; itemIds: number[] }>();
  for (const item of items.filter((i) => unmatched.includes(i.id) && i.brand)) {
    const known = findSupplier(item.brand, suppliers, []);
    const key = known ? `id:${known.id}` : supplierKey(item.brand);
    const group = groups.get(key) ?? { name: known?.name ?? item.brand, email: known?.contactEmail ?? '', itemIds: [] };
    group.itemIds.push(item.id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------- the message

/** Emails say how many sequences and what is asked. The sequences stay on the private page. */
export const itemLine = (i: RequestItem) =>
  `- ${i.quantity} x ${i.seq ? noBases(i.productName) : i.productName}${i.packSize ? `, ${i.packSize}` : ''}${i.brand ? `, ${i.brand}` : ''}${i.sku ? `, cat. no. ${i.sku}` : ''}${i.seq ? `\n  ${noBases(summary(i.seq))}` : i.alternativesOk ? ' (an equivalent is fine)' : ''}`;

/** The exact words a seller receives. The lab reads them on screen before anything is sent. */
export function requestText(
  r: Pick<QuoteRequest, 'code' | 'contact' | 'items' | 'city' | 'country' | 'replyBy' | 'neededBy' | 'note'>, sellerName: string, itemIds: number[], maker: boolean, link: string, kind: 'new' | 'reminder' = 'new',
) {
  const { contact } = r;
  return {
    subject: `${kind === 'reminder' ? 'Reminder: ' : ''}Quotation request ${r.code} from ${contact.institution}`,
    body: [
      `Dear ${sellerName},`,
      `${contact.name} at ${contact.institution} in ${r.city}, ${r.country} ${kind === 'reminder' ? 'is still waiting for' : 'would like'} a quotation for:`,
      r.items.filter((x) => itemIds.includes(x.id)).map(itemLine).join('\n'),
      ...(r.items.some((x) => itemIds.includes(x.id) && x.seq && (x.seq.facts ?? x.seq.seqs).length) ? ['The sequences are on the private page below.'] : []),
      ...(r.note ? [`Note from the lab: ${r.note}`] : []),
      `Please answer by ${r.replyBy}.${r.neededBy ? ` The lab needs the goods by ${r.neededBy}.` : ''}`,
      ...(maker ? [`We know of no authorised distributor of yours in ${r.country}. If you have one, please tell us on the page below. Otherwise, please quote directly.`] : []),
      `Answer here in about two minutes. No account or payment is needed:\n${link}`,
      `Questions about the items: ${contact.name}, ${contact.email}${contact.phone && `, ${contact.phone}`}.`,
      'The lab checked this request and asked us to send it.\nHelixPool',
    ].join('\n\n'),
  };
}

// ---------------------------------------------------------------- quotes

export function totals(quote: Quote, items: Array<Pick<RequestItem, 'id' | 'quantity'>>, itemIds = items.map((i) => i.id)) {
  const wanted = items.filter((i) => itemIds.includes(i.id));
  const offered = wanted.filter((i) => quote.lines[i.id]?.price != null);
  const goods = round(offered.reduce((s, i) => s + quote.lines[i.id].price! * i.quantity, 0), quote.currency);
  const delivery = offered.length ? quote.delivery : 0;
  const tax = round(((goods + delivery) * quote.taxPct) / 100, quote.currency);
  return { goods, delivery, tax, total: round(goods + delivery + tax, quote.currency), covered: offered.length, asked: wanted.length, differs: offered.some((i) => quote.lines[i.id].differs) };
}

export interface Row { inviteId: number; total: number; currency: Currency; usd: number | null; covered: number; asked: number; differs: boolean; expired: boolean; full: boolean; cheapest: boolean; fastest: boolean }
/** Rank only like with like: full, unexpired quotes for exactly the items asked. */
export function compare(invites: Array<Pick<Invite, 'id' | 'quote'>>, items: RequestItem[], ugxPerUsd: number | null, on = today()): Row[] {
  const rows = invites.filter((i) => i.quote).map((i) => {
    const q = i.quote!;
    const t = totals(q, items);
    const usd = q.currency === 'USD' ? t.total : ugxPerUsd ? t.total / ugxPerUsd : null;
    const expired = q.validUntil < on;
    return { inviteId: i.id, total: t.total, currency: q.currency, usd, covered: t.covered, asked: t.asked, differs: t.differs, expired, full: t.covered === t.asked && !t.differs && !expired, days: q.days };
  });
  const ranked = rows.filter((r) => r.full);
  const oneCurrency = new Set(ranked.map((r) => r.currency)).size === 1;
  const comparable = ranked.length > 1 && (oneCurrency || ranked.every((r) => r.usd !== null));
  const value = (r: (typeof rows)[number]) => (oneCurrency ? r.total : r.usd ?? 0);
  const low = Math.min(...ranked.map(value));
  const quick = Math.min(...ranked.map((r) => r.days));
  return rows
    .map(({ days, ...r }, i) => ({ ...r, cheapest: comparable && r.full && value(rows[i]) === low, fastest: ranked.length > 1 && r.full && days === quick }))
    .sort((a, b) => Number(b.full) - Number(a.full) || b.covered - a.covered || (a.usd ?? Infinity) - (b.usd ?? Infinity));
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const number = (v: unknown, min: number, max: number, message: string) => {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || typeof v === 'object' || !Number.isFinite(n) || n < min || n > max) throw new Error(message);
  return n;
};
export const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && today(new Date(Date.parse(v))) === v;

/** Check a quote as typed. Throws a plain message the seller can act on. */
export function readQuote(raw: unknown, itemIds: number[], items: RequestItem[], by: Quote['by'], now = new Date()): Quote {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const given = (r.lines && typeof r.lines === 'object' ? r.lines : {}) as Record<string, Record<string, unknown> | undefined>;
  const currency = CURRENCIES.find((c) => c === r.currency) ?? 'USD';
  const lines: Quote['lines'] = {};
  for (const id of itemIds) {
    const item = items.find((i) => i.id === id)!;
    const l = given[id] ?? {};
    const cannot = l.cannot === true;
    const differs = l.differs === true && !cannot;
    const offered = str(l.offered, 200);
    if (differs && !offered) throw new Error(`Say which product you offer instead of "${item.productName}".`);
    lines[id] = {
      price: cannot ? null : number(l.price, 0.01, 1e10, `Enter a price for "${item.productName}", or tick that you cannot supply it.`),
      offered: differs ? offered : '', sku: str(l.sku, 80), differs,
    };
  }
  if (Object.values(lines).every((l) => l.price === null)) throw new Error('You ticked that you cannot supply any item. Use "We cannot quote" instead.');
  const validUntil = str(r.validUntil, 10);
  if (!isDate(validUntil) || validUntil < today(now)) throw new Error('Enter the last day this quote is valid. It cannot be in the past.');
  return {
    currency, lines, validUntil, by, at: now.toISOString(),
    delivery: number(r.delivery, 0, 1e10, 'Enter the delivery charge. Use 0 if it is included.'),
    taxPct: r.taxIncluded === true ? 0 : number(r.taxPct, 0, 100, 'Enter the tax to add, or tick that prices include tax.'),
    days: Math.round(number(r.days, 0, 365, 'Enter the days from order to delivery, from 0 to 365.')),
    shelfMonths: Math.round(number(r.shelfMonths || 0, 0, 60, 'Enter the shelf life in months, from 0 to 60.')), coldChain: str(r.coldChain, 300), paymentTerms: str(r.paymentTerms, 300), note: str(r.note, 600),
  };
}

// ---------------------------------------------------------------- track record

/** Hours between two moments, leaving out Saturdays and Sundays. */
export function workingHours(from: string, to: string): number {
  let hours = 0;
  const end = Date.parse(to);
  for (let t = Date.parse(from); t < end; ) {
    const next = Math.min(end, (Math.floor(t / DAY) + 1) * DAY);
    if (![0, 6].includes(new Date(t).getUTCDay())) hours += (next - t) / 3_600_000;
    t = next;
  }
  return hours;
}
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const ENOUGH = 3;
export interface Score { asked: number; answeredPct: number | null; answerHours: number | null; delivered: number; onTimePct: number | null; problems: number; fastPct: number | null; cold: number; coldOk: number; settled: number }
/** Built only from what happened here. Percentages stay hidden until there is enough to be fair. */
export function scoreFor(invites: Invite[], orders: MarketOrder[], replyBy: (requestId: number) => string, on = today()): Score {
  const due = invites.filter((i) => i.sentAt && (i.repliedAt || replyBy(i.requestId) < on));
  // A lab or staff typing in an emailed quote still counts as an answer, but not towards speed.
  const answered = due.filter((i) => i.repliedAt);
  const own = answered.filter((i) => i.history.concat(i.quote ?? []).every((q) => q.by === 'distributor'));
  const done = orders.filter((o) => o.status === 'delivered');
  const typed = answered.length - own.length;
  const problems = done.filter((o) => o.problem !== '');
  const cold = done.filter((o) => o.cold);
  return {
    asked: due.length, delivered: done.length, problems: problems.length, settled: problems.filter((o) => o.problemSettled).length,
    cold: cold.length, coldOk: cold.filter((o) => o.condition !== 'warm').length,
    // Silence counts against it. Quotes someone else typed in say nothing about speed.
    fastPct: due.length - typed >= ENOUGH ? Math.round((own.filter((i) => workingHours(i.sentAt, i.repliedAt) <= TARGET_HOURS).length / (due.length - typed)) * 100) : null,
    answeredPct: due.length >= ENOUGH ? Math.round((answered.length / due.length) * 100) : null,
    answerHours: own.length >= ENOUGH ? median(own.map((i) => workingHours(i.sentAt, i.repliedAt))) : null,
    onTimePct: done.length >= ENOUGH ? Math.round((done.filter((o) => o.deliveredOn <= o.promisedOn).length / done.length) * 100) : null,
  };
}
export function scoreText(s: Score): string {
  const parts = [
    s.answeredPct !== null && `answers ${s.answeredPct}% of requests`,
    s.answerHours !== null && `usually within ${s.answerHours < 24 ? `${Math.max(1, Math.round(s.answerHours))} working hours` : `${Math.round(s.answerHours / 24)} working ${Math.round(s.answerHours / 24) === 1 ? 'day' : 'days'}`}`,
    s.onTimePct !== null && `${s.onTimePct}% of ${s.delivered} orders on time`,
    s.delivered >= ENOUGH && (s.problems ? `${s.problems} with a problem, ${s.settled} put right` : 'no problems'),
  ].filter(Boolean);
  const text = parts.join(', ');
  return text ? text[0].toUpperCase() + text.slice(1) : 'New here, no track record yet';
}

export interface ResultRow { label: string; value: number | null; unit: '%' | 'days' | ''; go: number; stop: number; lowIsGood?: boolean; detail: string }
/** The go or stop numbers for the first months. */
export function results(requests: QuoteRequest[], invites: Invite[], orders: MarketOrder[], distributors: Distributor[], freeOrders = 3, on = today()): ResultRow[] {
  const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);
  const quoted = (r: QuoteRequest) => invites.filter((i) => i.requestId === r.id && i.quote);
  const sent = requests.filter((r) => invites.some((i) => i.requestId === r.id && i.sentAt));
  const settled = sent.filter((r) => r.replyBy < on || quoted(r).length >= 2);
  const first = sent.flatMap((r) => {
    const mine = invites.filter((i) => i.requestId === r.id);
    const at = mine.filter((i) => i.quote).map((i) => i.repliedAt).sort()[0];
    return at ? [workingHours(mine.filter((i) => i.sentAt).map((i) => i.sentAt).sort()[0] ?? at, at) / 24] : [];
  });
  const firstDays = median(first);
  const ordered = new Set(orders.filter((o) => !['cancelled', 'declined', 'with_office'].includes(o.status)).map((o) => o.requestId));
  const perLab = new Map<number, number>();
  requests.forEach((r) => perLab.set(r.userId, (perLab.get(r.userId) ?? 0) + 1));
  orders.filter((o) => o.repeatOf).forEach((o) => perLab.set(o.userId, (perLab.get(o.userId) ?? 0) + 1));
  const again = [...perLab.values()].filter((n) => n > 1).length;
  const partners = distributors.filter((d) => d.status === 'approved');
  const paying = partners.filter((d) => d.planFeeUsd > 0 && d.planUntil >= on);
  const proven = partners.filter((d) => wonOrders(orders.filter((o) => o.distributorId === d.id)).length >= freeOrders);
  // Two quotes inside the target, for requests old enough to judge.
  const start = (r: QuoteRequest) => invites.filter((i) => i.requestId === r.id && i.sentAt).map((i) => i.sentAt).sort()[0] ?? '';
  const inTime = (r: QuoteRequest) => quoted(r).filter((i) => workingHours(start(r), i.repliedAt) <= TARGET_HOURS).length >= ENOUGH_QUOTES;
  const judged = sent.filter((r) => inTime(r) || workingHours(start(r), `${on}T00:00:00Z`) > TARGET_HOURS);
  const claims = orders.filter((o) => o.status === 'delivered' && o.problem);
  return [
    { label: 'Two quotes within 48 working hours', value: pct(judged.filter(inTime).length, judged.length), unit: '%', go: 60, stop: 30, detail: `${judged.filter(inTime).length} of ${judged.length}` },
    { label: 'Requests with two or more quotes', value: pct(settled.filter((r) => quoted(r).length >= 2).length, settled.length), unit: '%', go: 60, stop: 30, detail: `${settled.length} settled of ${requests.length}` },
    { label: 'Typical time to the first quote', value: firstDays === null ? null : Math.round(firstDays * 10) / 10, unit: 'days', go: 2, stop: 5, lowIsGood: true, detail: `${first.length} with a quote, working days` },
    { label: 'Requests that became orders', value: pct(settled.filter((r) => ordered.has(r.id)).length, settled.length), unit: '%', go: 30, stop: 10, detail: `${ordered.size} ordered` },
    { label: 'Labs that came back', value: pct(again, perLab.size), unit: '%', go: 50, stop: 20, detail: `${again} of ${perLab.size} labs` },
    { label: 'Problems put right', value: pct(claims.filter((o) => o.problemSettled).length, claims.length), unit: '%', go: 90, stop: 70, detail: `${claims.filter((o) => o.problemSettled).length} of ${claims.length}` },
    { label: 'Proven distributors that pay', value: pct(paying.length, Math.max(paying.length, proven.length)), unit: '%', go: 40, stop: 1, detail: `${paying.length} of ${proven.length} with ${freeOrders} won orders, $${paying.reduce((s, d) => s + d.planFeeUsd, 0)} a month` },
  ];
}

// ---------------------------------------------------------------- price lists

const COLUMNS: Record<'productName' | 'brand' | 'sku' | 'packSize' | 'price' | 'temperature', RegExp> = {
  productName: /product|description|item|name/i, brand: /brand|maker|manufacturer|supplier/i, sku: /cat|sku|code|ref/i,
  packSize: /pack|size|unit\b/i, price: /price|usd|ugx|cost/i, temperature: /stor|temp/i,
};
export type PriceDraft = Omit<Price, 'id' | 'distributorId'>;
/** Read a price list pasted from a spreadsheet or saved as CSV. The first row must name the columns. */
export function readPriceList(cells: string[][], currency: Currency, listedOn: string): { rows: PriceDraft[]; skipped: number } {
  const header = cells[0] ?? [];
  const taken = new Set<number>();
  const at = (re: RegExp) => { const i = header.findIndex((h, n) => !taken.has(n) && re.test(h)); if (i >= 0) taken.add(i); return i; };
  // Specific columns first, because "Unit price" and "Product code" fit more than one name.
  const cols = { price: at(COLUMNS.price), sku: at(COLUMNS.sku), brand: at(COLUMNS.brand), packSize: at(COLUMNS.packSize), temperature: at(COLUMNS.temperature), productName: at(COLUMNS.productName) };
  if (cols.productName < 0 || cols.price < 0) throw new Error('The first row must name the columns. It needs at least Product and Price.');
  const rows: PriceDraft[] = [];
  let skipped = 0;
  for (const row of cells.slice(1, 5001)) {
    const get = (i: number, max: number) => (i >= 0 ? (row[i] ?? '').trim().slice(0, max) : '');
    const price = Number(get(cols.price, 30).replace(/[^\d.]/g, ''));
    const productName = get(cols.productName, 200);
    if (!productName || !(price > 0)) { skipped += 1; continue; }
    const [brand, sku, packSize, temperature] = [get(cols.brand, 120), get(cols.sku, 80), get(cols.packSize, 80), get(cols.temperature, 60)];
    rows.push({ productName, brand, brandKey: brand ? supplierKey(brand) : '', sku, skuKey: skuKey(sku), packSize, price, currency, temperature, listedOn, search: `${productName} ${brand} ${sku} ${skuKey(sku)}`.toLowerCase() });
  }
  if (rows.length === 0) throw new Error('We found no rows with a product and a price.');
  return { rows, skipped };
}
