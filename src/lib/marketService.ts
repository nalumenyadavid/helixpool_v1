/**
 * Everything the quote service does, written once. The server runs it on PostgreSQL and the demo in the
 * browser, so both behave the same. It never handles money: labs pay the seller directly.
 */
import type { BusinessConfig } from './business.ts';
import {
  addDays, compare, CONDITION_LABELS, COUNTRIES, eligible, gaps, isDate, itemLine, makersFor, matchDistributors, money, ORDER_LABELS, readPriceList, readQuote, requestText,
  results, scoreFor, skuKey, today, totals, workingHours,
  type Brand, type Condition, type Contact, type Currency, type Distributor, type Invite, type MarketOrder, type OrderStatus, type Price, type Quote,
  type QuoteRequest, type RequestItem, type Score, type ShelfChange,
} from './market.ts';
import {
  addWorkingDays, brandLive, CHASE_AT, endsSoon, ENOUGH_QUOTES, isCold, LASTS, lastDayToReport, OUTCOME_LABELS, planFor, promised, promiseText, readUpload, REMEDY_LABELS, reminderDates, shortDated, TARGET_HOURS, wonOrders,
  type Batch, type Claim, type Outcome, type Reminder, type Remedy, type StoredFile, type Upload,
} from './trust.ts';
import { CATALOGUE, GROUPS, isListed, makes, slug, type CatalogueItem } from './catalogue.ts';
import { approvalEndsSoon, approvalLive, APPROVAL_KINDS, APPROVALS, buyerStatement, controlFor, controlGaps, liveKinds, type Approval, type ApprovalKind, type Control } from './controlled.ts';
import { hide, listsKind, noBases, readDetails, ruleWords, SEQ_KINDS, SEQ_MAKERS } from './sequence.ts';
import { supplierKey } from './supplierMatching.ts';
import { classifyItem, TEMPERATURE_LABELS, TEMPERATURES, type Temperature } from './poolingEngine.ts';
import { END_USES, permitsFor, type EndUse } from './ugandaPermits.ts';

export interface Tables { approvals: Approval; distributors: Distributor; brands: Brand; prices: Price; requests: QuoteRequest; invites: Invite; orders: MarketOrder; shelf: ShelfChange; files: StoredFile; blobs: { id: number; fileId: number; content: string }; reminders: Reminder }
type Where<T> = { [K in keyof T]?: T[K] | Array<T[K]> };
export interface Store {
  find<N extends keyof Tables>(table: N, where?: Where<Tables[N]>): Promise<Array<Tables[N]>>;
  add<N extends keyof Tables>(table: N, rows: Array<Omit<Tables[N], 'id'>>): Promise<Array<Tables[N]>>;
  set<N extends keyof Tables>(table: N, id: number, patch: Partial<Tables[N]>): Promise<void>;
  remove<N extends keyof Tables>(table: N, where: Where<Tables[N]>): Promise<void>;
  searchPrices(words: string[], distributorIds: number[], limit: number): Promise<Price[]>;
  /** Run alone: nobody else changes the same thing until it ends, and a failure undoes all of it. */
  alone<R>(key: string, fn: (store: Store) => Promise<R>): Promise<R>;
}
export interface MarketUser { id: number; fullName: string; businessName: string; institutionType: string; email: string; phone: string; contactVerified: boolean }
export interface Message { subject: string; body: string; replyTo?: string }
export interface Deps {
  store: Store;
  fail: (status: number, message: string) => never;
  sign: (text: string) => string;
  /** Returns how it went out, or an empty string when nobody could be reached automatically. */
  send: (to: { email: string; phone: string }, message: Message) => Promise<string>;
  verified: (userId: number) => Promise<boolean>;
  suppliers: () => Promise<Array<{ id: number; name: string; contactEmail: string }>>;
  config: () => Promise<BusinessConfig>;
  appUrl: string;
  now?: () => Date;
}

type Raw = Record<string, unknown>;
const raw = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 100) : []);
export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

const MAX_ITEMS = 40;
const MAX_ASKED = 8;
const MAX_LETTERS_ASKED = 400_000;
const REQUESTS_PER_DAY = 10;
const BEFORE_SELLER_ACTS: OrderStatus[] = ['with_office', 'placed'];
const NOT_LIVE: OrderStatus[] = ['declined', 'cancelled'];
const FILES_PER_ORDER = 10;

export function createMarket(deps: Deps) {
  const { store, fail } = deps;
  const now = () => deps.now?.() ?? new Date();
  const iso = () => now().toISOString();
  const on = () => today(now());
  const need = (v: unknown, max: number, message: string) => str(v, max) || fail(400, message);
  const checked = <R>(fn: () => R): R => { try { return fn(); } catch (err) { return fail(400, (err as Error).message); } };
  const one = async <N extends keyof Tables>(s: Store, table: N, id: number, message = 'We could not find that.') =>
    (await s.find(table, { id } as Where<Tables[N]>))[0] ?? fail(404, message);

  // ------------------------------------------------------------ private links

  const tokenFor = (kind: 'q' | 'p', id: number, version: number) => `${kind}${id}.${version}.${deps.sign(`${kind}:${id}:${version}`)}`;
  const quoteUrl = (i: Invite) => `${deps.appUrl}/#/quote/${tokenFor('q', i.id, i.linkVersion)}`;
  const portalUrl = (d: Distributor) => `${deps.appUrl}/#/partner/${tokenFor('p', d.id, d.accessVersion)}`;
  function readToken(kind: 'q' | 'p', token: string): { id: number; version: number } {
    const [, k, id, version, sig] = token.match(/^([qp])(\d{1,9})\.(\d{1,9})\.([\w-]{20,})$/) ?? [];
    const good = k === kind && deps.sign(`${kind}:${id}:${version}`) === sig;
    if (!good) fail(404, 'This link is not valid. Ask us for a new one.');
    return { id: Number(id), version: Number(version) };
  }
  async function inviteFrom(s: Store, token: string): Promise<Invite> {
    const { id, version } = readToken('q', token);
    const invite = await one(s, 'invites', id);
    if (invite.linkVersion !== version) fail(404, 'This link was replaced. Please use the newest one, or ask us for it.');
    return invite;
  }

  // ------------------------------------------------------------ messages

  const requestMessage = (r: QuoteRequest, i: Invite, kind: 'new' | 'reminder' = 'new'): Message => ({
    ...requestText(r, i.sellerName, i.itemIds, i.distributorId === 0, quoteUrl(i), kind), replyTo: r.contact.email,
  });

  async function deliver(r: QuoteRequest, invite: Invite) {
    const d = invite.distributorId ? (await store.find('distributors', { id: invite.distributorId }))[0] : undefined;
    const channel = await deps.send({ email: d?.email ?? invite.sellerEmail, phone: d?.phone ?? '' }, requestMessage(r, invite)).catch(() => '');
    // Without a channel it stays "queued", and staff see it on their list to send by hand.
    await store.set('invites', invite.id, channel ? { status: 'sent', channel, sentAt: iso() } : { channel: '' });
  }
  const tellLab = (c: Contact, subject: string, body: string) => deps.send(c, { subject, body: `${body}\n${deps.appUrl}` }).catch(() => '');
  async function tellSeller(o: MarketOrder, subject: string, body: string) {
    const [invite] = await store.find('invites', { id: o.inviteId });
    const [r] = await store.find('requests', { id: o.requestId });
    const [d] = invite.distributorId ? await store.find('distributors', { id: invite.distributorId }) : [];
    return deps.send({ email: d?.email ?? invite.sellerEmail, phone: d?.phone ?? '' }, { subject, replyTo: r.contact.email, body: `Dear ${o.sellerName},\n\n${body}\n\n${quoteUrl(invite)}\n\nHelixPool` }).catch(() => '');
  }

  // ------------------------------------------------------------ files

  const uploadFrom = (v: unknown) => checked(() => readUpload(v));
  async function keepFile(s: Store, kind: StoredFile['kind'], refId: number, by: StoredFile['by'], label: string, { content, ...u }: Upload): Promise<number> {
    if (kind === 'order' && (await s.find('files', { kind, refId })).length >= FILES_PER_ORDER) fail(400, `Keep up to ${FILES_PER_ORDER} files with one order.`);
    const [row] = await s.add('files', [{ kind, refId, by, label, ...u, createdAt: iso() }]);
    await s.add('blobs', [{ fileId: row.id, content }]);
    return row.id;
  }
  /** Gives the content only when `may` says this person may see the brand or order it belongs to. */
  async function openFile(id: number, may: (f: StoredFile) => Promise<boolean>) {
    const [f] = await store.find('files', { id });
    if (!f || !(await may(f))) fail(404, 'We could not find that file.');
    const [blob] = await store.find('blobs', { fileId: id });
    return { fileName: f.fileName, mimeType: f.mimeType, contentBase64: blob?.content ?? fail(404, 'We could not find that file.') };
  }
  const labFile = (user: MarketUser, id: number) => openFile(id, async (f) => (f.kind === 'brand'
    ? (await store.find('brands', { id: f.refId })).some((b) => brandLive(b, on()))
    : f.kind === 'approval'
      ? (await store.find('approvals', { id: f.refId, holder: 'lab', holderId: user.id })).length > 0
      : (await store.find('orders', { id: f.refId, userId: user.id })).length > 0));
  async function dropBrand(s: Store, id: number) {
    for (const f of await s.find('files', { kind: 'brand', refId: id })) { await s.remove('blobs', { fileId: f.id }); await s.remove('files', { id: f.id }); }
    await s.remove('brands', { id });
  }
  const filesFor = async (orders: MarketOrder[]) => {
    const files = orders.length ? await store.find('files', { kind: 'order', refId: orders.map((o) => o.id) }) : [];
    return (orderId: number) => files.filter((f) => f.refId === orderId).sort((a, b) => a.id - b.id);
  };

  // ------------------------------------------------------------ the list

  async function readItems(list: unknown, strict: boolean): Promise<RequestItem[]> {
    if (!Array.isArray(list) || list.length === 0) return fail(400, 'Add at least one item.');
    if (list.length > MAX_ITEMS) fail(400, `Send up to ${MAX_ITEMS} items in one request.`);
    let bases = 0;
    return list.map((entry, n) => {
      const r = raw(entry);
      const seq = checked(() => { try { return readDetails(r.seq); } catch (err) { throw new Error(`Item ${n + 1}, ${(err as Error).message}`); } });
      if (strict && (bases += seq?.seqs.reduce((sum, s) => sum + s.seq.length, 0) ?? 0) > MAX_LETTERS_ASKED) fail(400, 'These sequences are too long for one request. Send them in two.');
      const quantity = Number(r.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) fail(400, `Item ${n + 1}: enter a whole number for the quantity.`);
      const price = r.knownPriceUsd === '' || r.knownPriceUsd == null ? null : Number(r.knownPriceUsd);
      const item: RequestItem = {
        id: n + 1, productName: str(r.productName, 200), brand: str(r.brand, 120), sku: str(r.sku, 80), packSize: str(r.packSize, 80), quantity,
        temperature: TEMPERATURES.includes(r.temperature as Temperature) ? String(r.temperature) : 'unknown',
        endUse: END_USES.includes(r.endUse as EndUse) ? (r.endUse as EndUse) : 'unknown',
        alternativesOk: r.alternativesOk === true, note: str(r.note, 300), knownPriceUsd: price !== null && Number.isFinite(price) && price >= 0 ? price : null,
        ...(str(r.catalogueId, 120) ? { catalogueId: str(r.catalogueId, 120) } : {}), ...(seq ? { seq } : {}),
      };
      if (strict) {
        if (!item.productName) fail(400, `Item ${n + 1}: enter the product.`);
        const missing = gaps(item);
        if (missing.length) fail(400, `"${item.productName}" still needs: ${missing.join(' and ')}.`);
        // The lab saw this storage beside the item and could correct it, so cold rules can rely on it.
        if (item.temperature === 'unknown') item.temperature = classifyItem({ productName: item.productName + ruleWords(item.seq), declaredTemperature: 'unknown', declaredHazard: 'unknown' }).temperature;
        if (item.endUse === 'unknown') fail(400, 'Choose what the items are for. Sellers and customs both ask.');
      }
      return item;
    });
  }

  async function scores(distributorIds: number[]): Promise<Map<number, Score>> {
    if (distributorIds.length === 0) return new Map();
    const [invites, orders] = await Promise.all([store.find('invites', { distributorId: distributorIds }), store.find('orders', { distributorId: distributorIds })]);
    const due = new Map((invites.length ? await store.find('requests', { id: [...new Set(invites.map((i) => i.requestId))] }) : []).map((r) => [r.id, r.replyBy]));
    return new Map(distributorIds.map((id) => [id, scoreFor(invites.filter((i) => i.distributorId === id), orders.filter((o) => o.distributorId === id), (r) => due.get(r) ?? '9999', on())]));
  }
  const planOf = (d: Distributor, orders: MarketOrder[], config: BusinessConfig) => planFor(d, wonOrders(orders.filter((o) => o.distributorId === d.id)).length, config, on());
  async function available(country: string) {
    const config = await deps.config();
    const partners = await store.find('distributors', { status: 'approved' });
    const orders = config.partnerFeeUsd > 0 && partners.length ? await store.find('orders', { distributorId: partners.map((d) => d.id), status: 'delivered' }) : [];
    return partners.filter((d) => eligible(d, country, planOf(d, orders, config).state !== 'ended'));
  }
  // ------------------------------------------------------------ the marketplace shelf

  /** Added items first look like built-in ones; hidden ones are left out. */
  async function shelfItems(): Promise<Array<CatalogueItem & { addedId?: number }>> {
    const changes = await store.find('shelf');
    const hidden = new Set(changes.map((c) => c.hides).filter(Boolean));
    return [
      ...CATALOGUE.filter((i) => !hidden.has(i.id)),
      ...changes.filter((c) => !c.hides).map((c) => ({
        id: `added-${c.id}`, addedId: c.id, group: c.itemGroup, name: c.name, packs: c.packs, temperature: c.temperature as Temperature, makers: c.makers, use: c.use, find: [c.name],
        hazard: classifyItem({ productName: c.name, declaredTemperature: c.temperature as Temperature, declaredHazard: 'unknown' }).hazard,
      })),
    ];
  }
  /** Price-list rows that may be shown: no brand, or a brand we checked for that distributor. */
  const mayShow = (p: Price, brands: Brand[]) => !p.brandKey || brands.some((b) => brandLive(b, on()) && b.distributorId === p.distributorId && b.brandKey === p.brandKey);
  let offers = new Map<string, { until: number; rows: Promise<Map<string, Price[]>> }>();
  const forgetOffers = () => { offers = new Map(); };
  /** Which list prices belong to which shelf item. Kept for five minutes, because it reads whole price lists. */
  function offersIn(country: string): Promise<Map<string, Price[]>> {
    const kept = offers.get(country);
    if (kept && kept.until > Date.now()) return kept.rows;
    const rows = (async () => {
      const dIds = (await available(country)).map((d) => d.id);
      if (dIds.length === 0) return new Map<string, Price[]>();
      const [items, prices, brands] = await Promise.all([shelfItems(), store.find('prices', { distributorId: dIds }), store.find('brands', { distributorId: dIds })]);
      const shown = prices.filter((p) => mayShow(p, brands));
      return new Map([
        ...items.map((i): [string, Price[]] => [i.id, shown.filter((p) => isListed(i, p))]),
        ...SEQ_KINDS.map((k): [string, Price[]] => [`made:${k}`, shown.filter((p) => listsKind(k, p.productName))]),
      ]);
    })();
    offers.set(country, { until: Date.now() + 300_000, rows });
    rows.catch(forgetOffers);
    return rows;
  }
  async function shelf(body: Raw) {
    const country = countryFrom(body.country);
    const [items, found, partners] = await Promise.all([shelfItems(), offersIn(country), available(country)]);
    const nameOf = new Map(partners.map((d) => [d.id, d.name]));
    return {
      groups: GROUPS.filter((g) => items.some((i) => i.group === g)), sellers: partners.length,
      items: items.map(({ addedId: _a, ...i }) => ({
        ...i,
        offers: (found.get(i.id) ?? []).filter((p) => nameOf.has(p.distributorId)).slice(0, 6).map((p) => ({
          id: p.id, productName: p.productName, brand: p.brand, sku: p.sku, packSize: p.packSize, price: money(p.price, p.currency), priceUsd: p.currency === 'USD' ? p.price : null, listedOn: p.listedOn, from: nameOf.get(p.distributorId)!,
        })),
      })),
    };
  }
  async function staffShelf() {
    const changes = await store.find('shelf');
    return { groups: GROUPS, items: (await shelfItems()).map((i) => ({ id: i.id, addedId: i.addedId ?? 0, group: i.group, name: i.name, packs: i.packs })), hidden: changes.filter((c) => c.hides).map((c) => ({ id: c.id, name: CATALOGUE.find((i) => i.id === c.hides)?.name ?? c.hides })) };
  }
  async function addShelfItem(body: Raw) {
    const names = (v: unknown, n: number) => str(v, 400).split(',').map((x) => x.trim().slice(0, 60)).filter(Boolean).slice(0, n);
    const name = need(body.name, 160, 'Enter the item.');
    const packs = names(body.packs, 6);
    if (packs.length === 0) fail(400, 'Enter at least one pack size.');
    if ((await shelfItems()).some((i) => slug(i.name) === slug(name))) fail(409, 'That item is already in the marketplace.');
    await store.add('shelf', [{ hides: '', itemGroup: GROUPS.find((g) => g === body.group) ?? fail(400, 'Choose a category.'), name, packs, makers: names(body.makers, 10), use: str(body.use, 120), temperature: TEMPERATURES.includes(body.temperature as Temperature) ? String(body.temperature) : 'unknown' }]);
    forgetOffers();
  }
  async function hideShelfItem(body: Raw) {
    const item = (await shelfItems()).find((i) => i.id === body.id) ?? fail(404, 'We could not find that item.');
    if (item.addedId) await store.remove('shelf', { id: item.addedId });
    else await store.add('shelf', [{ hides: item.id, itemGroup: '', name: '', packs: [], makers: [], use: '', temperature: '' }]);
    forgetOffers();
  }

  const countryFrom = (v: unknown) => COUNTRIES.find((c) => c === v) ?? 'Uganda';

  /** Who could quote for this list, and what is still missing from it. Sends nothing. */
  /** What an item needs before anyone may ask for it or supply it. */
  function controlOf(item: Pick<RequestItem, 'productName' | 'note' | 'endUse' | 'temperature' | 'seq'>): Control {
    const what = item.productName + ruleWords(item.seq);
    const c = classifyItem({ productName: what, declaredTemperature: item.temperature as Temperature, declaredHazard: 'unknown' });
    return controlFor({ productName: item.productName, note: item.note, permitIds: permitsFor({ productName: what, endUse: item.endUse, hazard: c.hazard }).map((x) => x.id), seq: item.seq });
  }
  async function plan(body: Raw) {
    const items = await readItems(body.items, false);
    const country = countryFrom(body.country);
    const distributors = await available(country);
    const dIds = distributors.map((d) => d.id);
    const keys = items.map((i) => skuKey(i.sku)).filter(Boolean);
    const picked = items.some((i) => (i.catalogueId || i.seq) && !i.brand);
    const [brands, listed, makers, kinds, found] = await Promise.all([
      dIds.length ? store.find('brands', { distributorId: dIds }) : [],
      dIds.length && keys.length ? store.find('prices', { distributorId: dIds, skuKey: keys }) : [],
      deps.suppliers(), picked ? shelfItems() : [], picked ? offersIn(country) : new Map<string, Price[]>(),
    ]);
    const kindOf = (itemId: number) => kinds.find((k) => k.id === items.find((i) => i.id === itemId)?.catalogueId);
    const { matches, unmatched } = matchDistributors(items, distributors, brands, listed, {
      makes: (itemId, key) => { const made = items.find((i) => i.id === itemId)?.seq?.kind; if (made) return SEQ_MAKERS[made].some((m) => supplierKey(m) === key); const kind = kindOf(itemId); return Boolean(kind && makes(kind, key)); },
      listedBy: (itemId, distributorId) => (found.get(items.find((i) => i.id === itemId)?.seq ? `made:${items.find((i) => i.id === itemId)!.seq!.kind}` : kindOf(itemId)?.id ?? '') ?? []).some((p) => p.distributorId === distributorId),
    }, on());
    const sellerApprovals = dIds.length ? await store.find('approvals', { holder: 'seller', holderId: dIds }) : [];
    const needs = new Map<number, Control>(items.map((item) => [item.id, controlOf(item)]));
    const gated = [...needs.values()].some((c) => c.kinds.length > 0);
    const allowed = gated
      ? matches.map((m) => {
        const held = liveKinds(sellerApprovals.filter((a) => a.holderId === m.distributorId), on());
        return { ...m, itemIds: m.itemIds.filter((id) => controlGaps(needs.get(id) ?? { kinds: [], review: false, why: [] }, held).length === 0) };
      }).filter((m) => m.itemIds.length > 0)
      : matches;
    const record = await scores(allowed.map((m) => m.distributorId));
    const nameOf = new Map(distributors.map((d) => [d.id, d.name]));
    return {
      items: items.map((item) => {
        const what = item.productName + ruleWords(item.seq);
        const c = classifyItem({ productName: what, declaredTemperature: item.temperature as Temperature, declaredHazard: 'unknown' });
        const permits = permitsFor({ productName: what, endUse: item.endUse, hazard: c.hazard });
        return {
          gaps: item.productName ? gaps(item) : ['product name'],
          control: controlOf(item),
          storage: c.temperature === 'unknown' ? '' : TEMPERATURE_LABELS[c.temperature],
          storageGuessed: item.temperature === 'unknown' && c.temperature !== 'unknown',
          permits: country === 'Uganda' ? permits : [],
          listed: listed.filter((p) => item.sku && p.skuKey === skuKey(item.sku) && (!item.brand || !p.brandKey || p.brandKey === supplierKey(item.brand)))
            .map((p) => ({ from: nameOf.get(p.distributorId)!, productName: p.productName, brand: p.brand, packSize: p.packSize, price: money(p.price, p.currency), listedOn: p.listedOn })).slice(0, 4),
        };
      }),
      // Most items first, then the better record, then the name. Nobody can pay to be higher.
      options: allowed.map((m) => {
        const d = distributors.find((x) => x.id === m.distributorId)!;
        return { ...m, name: d.name, city: d.city, website: d.website, about: d.about, promise: d.promise, score: record.get(d.id)! };
      }).sort((a, b) => b.itemIds.length - a.itemIds.length || Number(a.general) - Number(b.general) || (b.score.answeredPct ?? 50) - (a.score.answeredPct ?? 50) || a.name.localeCompare(b.name)),
      // A controlled item is never offered to a maker direct, and only to sellers we have approved.
      makers: makersFor(items, unmatched.filter((id) => (needs.get(id)?.kinds.length ?? 0) === 0), makers).map((m) => ({ ...m, hasEmail: m.email !== '', email: undefined })),
      unmatched,
      blocked: items.filter((i) => (needs.get(i.id)?.kinds.length ?? 0) > 0 && !allowed.some((m) => m.itemIds.includes(i.id))).map((i) => i.id),
    };
  }

  async function searchPrices(body: Raw) {
    const words = str(body.query, 100).toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
    const partners = await available(countryFrom(body.country));
    if (words.join('').length < 3 || partners.length === 0) return { results: [] };
    const brands = await store.find('brands', { distributorId: partners.map((d) => d.id) });
    const found = (await store.searchPrices(words, partners.map((d) => d.id), 60)).filter((p) => mayShow(p, brands)).slice(0, 25);
    return {
      results: found.map((p) => ({
        id: p.id, productName: p.productName, brand: p.brand, sku: p.sku, packSize: p.packSize, temperature: p.temperature, price: money(p.price, p.currency),
        priceUsd: p.currency === 'USD' ? p.price : null, listedOn: p.listedOn, from: partners.find((d) => d.id === p.distributorId)!.name,
      })),
    };
  }

  const newInvite = (requestId: number, to: { distributorId: number; sellerName: string; sellerEmail: string; itemIds: number[] }): Omit<Invite, 'id'> => ({
    ...to, requestId, status: 'queued', channel: '', linkVersion: 1, sentAt: '', viewedAt: '', repliedAt: '', remindedAt: '', reminders: 0, declineReason: '', referral: '', quote: null, history: [], createdAt: iso(),
  });

  async function createRequest(user: MarketUser, body: Raw, repeatOf = 0) {
    const items = await readItems(body.items, true);
    if (body.reviewed !== true) fail(400, 'Please read the message and tick that it is right before we send it.');
    const country = countryFrom(body.country);
    const p = await plan({ items, country });
    // Nothing dangerous leaves the lab's hands until the institution's own papers are recorded here.
    const held = liveKinds(await store.find('approvals', { holder: 'lab', holderId: user.id }), on());
    const short = p.items.map((shown, n) => ({ item: items[n], need: controlGaps(shown.control, held) })).filter((x) => x.need.length);
    if (short.length) {
      fail(403, `We can only send these to approved institutions: ${short.map((x) => x.item.productName).join(', ')}. Your institution needs ${short.flatMap((x) => x.need).filter((k, n, all) => all.indexOf(k) === n).map((k) => APPROVALS[k].title.toLowerCase()).join(' and ')}. Apply on your Account page, under Approvals, and take the item out of this list if you need the rest now.`);
    }
    const heldReason = p.items.some((shown) => shown.control.review)
      ? 'An item here names a pathogen, a toxin or a high containment level. Our team looks at it before it is sent to any seller.'
      : '';
    const wanted = ids(body.distributorIds);
    const makers = Array.isArray(body.makers) ? body.makers.map(String) : [];
    const chosen = p.options.filter((o) => wanted.includes(o.distributorId));
    const chosenMakers = p.makers.filter((m) => makers.includes(m.name));
    if (chosen.length + chosenMakers.length > MAX_ASKED) fail(400, `Ask up to ${MAX_ASKED} sellers at a time.`);
    const allowMore = body.allowMore === true;
    if (chosen.length + chosenMakers.length === 0 && !allowMore) fail(400, 'Choose at least one seller, or let us find one for you.');
    const replyBy = str(body.replyBy, 10) || addWorkingDays(on(), 2);
    const neededBy = str(body.neededBy, 10);
    if (!isDate(replyBy) || replyBy < on() || replyBy > addDays(on(), 30)) fail(400, 'Choose an answer date within the next 30 days.');
    if (neededBy && (!isDate(neededBy) || neededBy < on())) fail(400, 'Choose a delivery date in the future.');

    const emails = await deps.suppliers();
    const request = await store.alone(`lab:${user.id}`, async (tx) => {
      const recent = (await tx.find('requests', { userId: user.id })).filter((r) => Date.parse(r.createdAt) > now().getTime() - 86_400_000);
      if (recent.length >= REQUESTS_PER_DAY) fail(429, `You can send ${REQUESTS_PER_DAY} requests a day. Put more items in one request, or try tomorrow.`);
      const [row] = await tx.add('requests', [{
        code: '', userId: user.id, status: 'open', contact: { name: user.fullName, institution: user.businessName, email: user.email, phone: user.phone },
        country, city: need(body.city, 80, 'Enter your delivery city.'), neededBy, replyBy, note: str(body.note, 600), items, allowMore, publicBuyer: body.publicBuyer === true, createdAt: iso(), widenedAt: '', repeatOf, heldReason,
      }]);
      const code = `Q-${String(row.id).padStart(4, '0')}`;
      await tx.set('requests', row.id, { code });
      const rows = [
        ...chosen.map((o) => newInvite(row.id, { distributorId: o.distributorId, sellerName: o.name, sellerEmail: '', itemIds: o.itemIds })),
        ...chosenMakers.map((m) => newInvite(row.id, { distributorId: 0, sellerName: m.name, sellerEmail: emails.find((s) => s.name === m.name)?.contactEmail ?? '', itemIds: m.itemIds })),
      ];
      if (rows.length) await tx.add('invites', rows);
      return { ...row, code };
    });
    if (user.contactVerified && !heldReason) await sendQueued(request);
    return { id: request.id, code: request.code, waitingForContact: !user.contactVerified, held: heldReason };
  }
  async function sendQueued(r: QuoteRequest) {
    for (const i of await store.find('invites', { requestId: r.id, status: 'queued' })) await deliver(r, i);
  }

  async function mineOrFail(s: Store, userId: number, id: number) {
    const [r] = await s.find('requests', { id, userId });
    return r ?? fail(404, 'We could not find that request.');
  }

  /** Show the sequences to the sellers asked, or hide them again until the lab orders. */
  async function showSequences(user: MarketUser, id: number, body: Raw) {
    await store.alone(`request:${id}`, async (tx) => {
      const r = await mineOrFail(tx, user.id, id);
      await tx.set('requests', id, { items: r.items.map((i) => (i.seq ? { ...i, seq: { ...i.seq, hidden: body.hidden === true } } : i)) });
    });
  }

  async function listMine(user: MarketUser) {
    const requests = (await store.find('requests', { userId: user.id })).sort((a, b) => b.id - a.id);
    if (requests.length === 0) return { requests: [], ugxPerUsd: null as number | null, reminders: [] };
    const rIds = requests.map((r) => r.id);
    const [invites, orders, config] = await Promise.all([store.find('invites', { requestId: rIds }), store.find('orders', { requestId: rIds }), deps.config()]);
    const record = await scores([...new Set(invites.map((i) => i.distributorId).filter(Boolean))]);
    const [files, reminders] = await Promise.all([filesFor(orders), store.find('reminders', { userId: user.id })]);
    const partners = new Map((invites.length ? await store.find('distributors', { id: [...new Set(invites.map((i) => i.distributorId))] }) : []).map((d) => [d.id, d]));
    return {
      ugxPerUsd: config.ugxPerUsd,
      reminders: reminders.sort((a, b) => a.remindOn.localeCompare(b.remindOn)).map((r) => ({ ...r, due: r.remindOn <= on() })),
      requests: requests.map((r) => {
        const mine = invites.filter((i) => i.requestId === r.id).sort((a, b) => a.id - b.id);
        return {
          ...r,
          invites: mine.map(({ history: _h, linkVersion: _l, sellerEmail: _e, ...i }) => {
            const d = partners.get(i.distributorId);
            const full = mine.find((x) => x.id === i.id)!;
            return {
              ...i, score: record.get(i.distributorId) ?? null, phone: d?.phone ?? '', email: d?.email ?? full.sellerEmail, website: d?.website ?? '',
              // A maker we have no address for: the lab can send the message itself.
              message: i.distributorId === 0 && i.status === 'queued' && user.contactVerified ? requestMessage(r, full) : null,
            };
          }),
          rows: compare(mine, r.items, config.ugxPerUsd, on()),
          dueAt: replyTarget(mine),
          orders: orders.filter((o) => o.requestId === r.id).sort((a, b) => a.id - b.id).map((o) => ({
            ...o, files: files(o.id), short: shortDated(o, on()),
            reportBy: o.status === 'delivered' && !o.problem ? lastDayToReport(o, config.promise) : '',
            // The same price again while the quote lasts, otherwise one press asks for new quotes.
            again: !['accepted', 'dispatched', 'delivered'].includes(o.status) ? '' as const : o.quote.validUntil >= on() && (!o.distributorId || partners.get(o.distributorId)?.status === 'approved') ? 'order' as const : 'ask' as const,
            usual: gapBetween(orders, requests, o),
          })),
        };
      }),
    };
  }

  /** 48 working hours after the first seller was asked, or empty before that. */
  function replyTarget(invites: Invite[]): string {
    const first = invites.map((i) => i.sentAt).filter(Boolean).sort()[0];
    if (!first) return '';
    let t = Date.parse(first);
    for (let left = TARGET_HOURS; left > 0; ) { t += 3_600_000; if (![0, 6].includes(new Date(t - 1).getUTCDay())) left -= 1; }
    return new Date(t).toISOString();
  }
  /** Days between this lab's last two orders of the same thing, as a first guess of how long it lasts. */
  function gapBetween(orders: MarketOrder[], requests: QuoteRequest[], o: MarketOrder): number {
    const names = (x: MarketOrder) => (requests.find((r) => r.id === x.requestId)?.items ?? []).filter((i) => x.itemIds.includes(i.id)).map((i) => skuKey(i.sku) || slug(i.productName));
    const mine = new Set(names(o));
    const dates = orders.filter((x) => !NOT_LIVE.includes(x.status) && names(x).some((n) => mine.has(n))).map((x) => Date.parse(x.createdAt)).sort((a, b) => b - a);
    return dates.length > 1 ? Math.round((dates[0] - dates[1]) / 86_400_000) : 0;
  }

  async function askMore(user: MarketUser, id: number, body: Raw) {
    const r = await mineOrFail(store, user.id, id);
    await addSellers(r, ids(body.distributorIds));
    if (user.contactVerified) await sendQueued(r);
  }
  async function addSellers(r: QuoteRequest, wanted: number[]) {
    if (r.status !== 'open') fail(409, 'This request is closed.');
    const p = await plan({ items: r.items, country: r.country });
    const options = p.options.filter((o) => wanted.includes(o.distributorId));
    if (options.length === 0) fail(400, 'Choose a seller that can supply at least one item.');
    await store.alone(`request:${r.id}`, async (tx) => {
      const existing = await tx.find('invites', { requestId: r.id });
      const fresh = options.filter((o) => !existing.some((i) => i.distributorId === o.distributorId));
      if (existing.length + fresh.length > MAX_ASKED * 2) fail(400, 'This request already went to many sellers.');
      if (fresh.length) await tx.add('invites', fresh.map((o) => newInvite(r.id, { distributorId: o.distributorId, sellerName: o.name, sellerEmail: '', itemIds: o.itemIds })));
      if (r.replyBy < on()) await tx.set('requests', r.id, { replyBy: addWorkingDays(on(), 2) });
    });
  }

  // ------------------------------------------------------------ quotes

  async function saveQuote(invite: Invite, body: unknown, by: Quote['by']) {
    const { promise: terms } = await deps.config();
    const r = await store.alone(`request:${invite.requestId}`, async (tx) => {
      const request = await one(tx, 'requests', invite.requestId);
      const current = await one(tx, 'invites', invite.id);
      if (request.status !== 'open') fail(409, 'The lab has closed this request.');
      if ((await tx.find('orders', { inviteId: invite.id })).some((o) => !NOT_LIVE.includes(o.status))) fail(409, 'The lab has already ordered from this quote, so it cannot change.');
      const quote = checked(() => readQuote(body, current.itemIds, request.items, by, now()));
      // A seller agrees to the promise once, and again only if its words change. Nobody else can agree for it.
      const [firm] = current.distributorId ? await tx.find('distributors', { id: current.distributorId }) : [];
      const known = firm?.promise ?? null;
      quote.promise = known;
      if (by === 'distributor' && known?.text !== promiseText(terms)) {
        quote.promise = agreed(raw(body), terms);
        if (firm) await tx.set('distributors', firm.id, { promise: quote.promise });
      }
      await tx.set('invites', invite.id, {
        quote, history: current.quote ? [...current.history, current.quote].slice(-20) : current.history, status: 'quoted', declineReason: '',
        repliedAt: current.repliedAt || iso(), sentAt: current.sentAt || iso(), channel: current.channel || 'by hand',
      });
      return request;
    });
    if (by !== 'lab') {
      const [saved] = await store.find('invites', { id: invite.id });
      const t = totals(saved.quote!, r.items);
      await tellLab(r.contact, `Quote from ${invite.sellerName} for ${r.code}`, `${invite.sellerName} quoted ${money(t.total, saved.quote!.currency)} for ${t.covered} of ${t.asked} items in ${r.code}. Compare your quotes under My requests:`);
    }
  }
  function agreed(body: Raw, terms: BusinessConfig['promise']) {
    if (body.promiseOk !== true) fail(400, 'Please read and accept the promise on faulty goods.');
    return promised(terms, need(body.promiseBy, 120, 'Enter the name of the person who accepts the promise.'), iso(), 'online');
  }
  async function labInvite(user: MarketUser, inviteId: number) {
    const invite = await one(store, 'invites', inviteId);
    await mineOrFail(store, user.id, invite.requestId);
    return invite;
  }

  /** What a seller sees through the private link. Prices from other sellers never appear. */
  async function openInvite(token: string) {
    const invite = await inviteFrom(store, token);
    const r = await one(store, 'requests', invite.requestId);
    if (!invite.viewedAt) await store.set('invites', invite.id, { viewedAt: iso(), sentAt: invite.sentAt || iso(), channel: invite.channel || 'by hand', ...(['queued', 'sent'].includes(invite.status) ? { status: 'viewed' as const } : {}) });
    const orders = (await store.find('orders', { inviteId: invite.id })).sort((a, b) => b.id - a.id);
    const [firm] = invite.distributorId ? await store.find('distributors', { id: invite.distributorId }) : [];
    const text = promiseText((await deps.config()).promise);
    return {
      ...sellerView(r, invite, orders, await filesFor(orders), liveKinds(await store.find('approvals', { holder: 'lab', holderId: r.userId }), on())), suggest: invite.quote || !firm ? null : await suggestQuote(firm, r, invite),
      promise: { text, agreed: firm?.promise?.text === text, by: firm?.contactName ?? '' },
    };
  }
  /** Fill the form from the seller's own price list and its last quote, so answering takes a minute. */
  async function suggestQuote(d: Distributor, r: QuoteRequest, invite: Invite) {
    const items = r.items.filter((i) => invite.itemIds.includes(i.id));
    const [list, past, kinds] = await Promise.all([store.find('prices', { distributorId: d.id }), store.find('invites', { distributorId: d.id, status: 'quoted' }), shelfItems()]);
    const same = (a: string, b: string) => slug(a) === slug(b);
    const lines = Object.fromEntries(items.flatMap((i) => {
      const kind = i.catalogueId && !i.brand ? kinds.find((k) => k.id === i.catalogueId) : undefined;
      // List prices are for one primer, so they do not fit an item that holds several.
      if (i.seq) return [];
      // The size must match too, or a price for 100 g could answer a request for 1 kg.
      const hits = list.filter((p) => (!i.packSize || same(p.packSize, i.packSize))
        && (i.sku ? p.skuKey === skuKey(i.sku) && (!i.brand || !p.brandKey || p.brandKey === supplierKey(i.brand)) : kind ? isListed(kind, p) : false));
      return hits.length === 1 ? [[i.id, { price: hits[0].price, listedOn: hits[0].listedOn, product: hits[0].productName }]] : [];
    }));
    const last = past.filter((i) => i.quote?.by === 'distributor').sort((a, b) => b.quote!.at.localeCompare(a.quote!.at))[0]?.quote;
    const currency = list[0]?.currency ?? last?.currency ?? 'USD';
    if (!last && Object.keys(lines).length === 0) return null;
    return { lines, currency, terms: last ? { delivery: last.currency === currency ? last.delivery : null, taxPct: last.taxPct, days: last.days, paymentTerms: last.paymentTerms, coldChain: last.coldChain, shelfMonths: last.shelfMonths ?? 0 } : null };
  }
  function sellerView(r: QuoteRequest, i: Invite, orders: MarketOrder[], files: (orderId: number) => StoredFile[], held: Set<ApprovalKind> = new Set()) {
    const live = orders.find((o) => !NOT_LIVE.includes(o.status));
    const won = orders.filter((o) => ![...NOT_LIVE, 'with_office'].includes(o.status)).flatMap((o) => o.itemIds);
    // Sequences the lab hid open with its order. Everybody else loses sight of them once the request ends.
    const sees = (x: RequestItem) => won.includes(x.id) || (!x.seq?.hidden && r.status === 'open' && i.status !== 'declined');
    return {
      code: r.code, sellerName: i.sellerName, isMaker: i.distributorId === 0, contact: r.contact, country: r.country, city: r.city, neededBy: r.neededBy, replyBy: r.replyBy, note: r.note,
      items: r.items.filter((x) => i.itemIds.includes(x.id)).map(({ knownPriceUsd: _p, ...x }) => ({ ...x, ...(x.seq && !sees(x as RequestItem) ? { seq: hide(x.seq), productName: noBases(x.productName), note: noBases(x.note) } : {}), storage: x.temperature === 'unknown' ? '' : TEMPERATURE_LABELS[x.temperature as Temperature], buyer: buyerStatement(controlOf(x as RequestItem), held, r.contact.institution) })),
      quote: i.quote, declineReason: i.declineReason, canQuote: r.status === 'open' && !live,
      orders: orders.filter((o) => o.status !== 'with_office').map(({ userId: _u, distributorId: _d, chased: _c, ...o }) => ({ ...o, files: files(o.id) })),
    };
  }
  async function declineInvite(token: string, body: Raw) {
    const invite = await inviteFrom(store, token);
    if (invite.status === 'quoted') fail(409, 'You already sent a quote. Change it instead, or call the lab.');
    const declineReason = need(body.reason, 300, 'Tell the lab why, in a few words.');
    await store.set('invites', invite.id, { status: 'declined', declineReason, referral: str(body.referral, 300), repliedAt: invite.repliedAt || iso() });
    const r = await one(store, 'requests', invite.requestId);
    await tellLab(r.contact, `${invite.sellerName} cannot quote for ${r.code}`, `${invite.sellerName} cannot quote: ${declineReason}`);
  }

  // ------------------------------------------------------------ orders

  async function placeOrder(user: MarketUser, requestId: number, body: Raw) {
    const viaOffice = body.viaOffice === true;
    const order = await store.alone(`request:${requestId}`, async (tx) => {
      const r = await mineOrFail(tx, user.id, requestId);
      if (r.status !== 'open') fail(409, 'This request is closed.');
      const [invite] = await tx.find('invites', { id: Number(body.inviteId) || 0, requestId });
      const quote = invite?.quote ?? fail(404, 'We could not find that quote.');
      if (quote.validUntil < on()) fail(409, 'This quote has expired. Ask the seller to renew it.');
      if (quote.at !== body.quoteAt) fail(409, 'The seller changed this quote. Check the new price first.');
      const itemIds = ids(body.itemIds).filter((i) => quote.lines[i]?.price != null);
      if (itemIds.length === 0) fail(400, 'Choose at least one item to order.');
      const before = (await tx.find('orders', { requestId })).filter((o) => !NOT_LIVE.includes(o.status));
      const twice = r.items.find((i) => itemIds.includes(i.id) && before.some((o) => o.itemIds.includes(i.id)));
      if (twice) fail(409, `You already ordered "${twice.productName}". Cancel that order first.`);
      const [row] = await tx.add('orders', [{
        code: '', requestId, inviteId: invite.id, userId: user.id, distributorId: invite.distributorId, sellerName: invite.sellerName, status: viaOffice ? 'with_office' : 'placed',
        itemIds, quote, poNumber: str(body.poNumber, 80), promisedOn: '', tracking: '', lots: '', deliveredOn: '', condition: '', problem: '', problemReply: '', problemSettled: false, remindedAt: '', createdAt: iso(), ...newOrder(viaOffice), repeatOf: 0,
      }]);
      const code = `PO-${String(row.id).padStart(4, '0')}`;
      await tx.set('orders', row.id, { code });
      return { ...row, code };
    });
    // The list repeated an earlier order: its reminder now follows this one.
    const [from] = await store.find('requests', { id: requestId });
    if (from.repeatOf) await moveReminder(user.id, from.repeatOf, order);
    if (!viaOffice) await sendOrder(order);
    return { id: order.id, code: order.code };
  }
  const newOrder = (viaOffice: boolean) => ({
    batches: [], cold: null, claim: null, chased: {}, placedAt: viaOffice ? '' : iso(), events: [{ at: iso(), text: viaOffice ? 'Given to the procurement office' : 'Ordered by the lab' }],
  });

  // ------------------------------------------------------------ repeat orders

  /** Orders the same things again: at the same price while the quote lasts, or by asking for new quotes. */
  async function reorder(user: MarketUser, orderId: number, body: Raw) {
    const [o] = await store.find('orders', { id: orderId, userId: user.id });
    if (!o) return fail(404, 'We could not find that order.');
    if (!['accepted', 'dispatched', 'delivered'].includes(o.status)) fail(409, 'You can repeat an order once the seller has accepted it.');
    const r = await one(store, 'requests', o.requestId);
    if (body.action === 'ask') {
      if ((await store.find('requests', { userId: user.id, repeatOf: o.id, status: 'open' })).length) fail(409, 'You already asked for new quotes for this order.');
      const items = r.items.filter((i) => o.itemIds.includes(i.id));
      const p = await plan({ items, country: r.country });
      const asked = (await store.find('invites', { requestId: r.id })).filter((i) => i.distributorId || i.sellerName);
      const before = p.options.filter((x) => asked.some((i) => i.distributorId === x.distributorId));
      const sent = await createRequest(user, {
        items, country: r.country, city: r.city, reviewed: true, allowMore: true, publicBuyer: r.publicBuyer,
        distributorIds: (before.length ? before : p.options).slice(0, 5).map((x) => x.distributorId), makers: p.makers.map((m) => m.name).filter((n) => asked.some((i) => !i.distributorId && i.sellerName === n)),
      }, o.id);
      return { ...sent, kind: 'ask' as const };
    }
    if (body.action !== 'order') return fail(400, 'Choose what to do with this order.');
    if (o.quote.validUntil < on()) fail(409, 'That price has expired. Ask for new quotes instead.');
    if (o.distributorId) {
      const items = r.items.filter((i) => o.itemIds.includes(i.id));
      const still = (await plan({ items, country: r.country })).options.find((x) => x.distributorId === o.distributorId);
      if (!still || still.itemIds.length < items.length) fail(409, `${o.sellerName} is no longer checked for all of these items. Ask for new quotes instead.`);
    }
    const order = await store.alone(`request:${o.requestId}`, async (tx) => {
      if ((await tx.find('orders', { repeatOf: o.id, status: BEFORE_SELLER_ACTS })).length) fail(409, 'You already ordered this again, and it is waiting.');
      const [row] = await tx.add('orders', [{
        code: '', requestId: o.requestId, inviteId: o.inviteId, userId: user.id, distributorId: o.distributorId, sellerName: o.sellerName, status: r.publicBuyer ? 'with_office' : 'placed', itemIds: o.itemIds, quote: o.quote,
        poNumber: str(body.poNumber, 80), promisedOn: '', tracking: '', lots: '', deliveredOn: '', condition: '', problem: '', problemReply: '', problemSettled: false, remindedAt: '', createdAt: iso(), ...newOrder(r.publicBuyer), repeatOf: o.id,
      }]);
      const code = `PO-${String(row.id).padStart(4, '0')}`;
      await tx.set('orders', row.id, { code });
      return { ...row, code };
    });
    await moveReminder(user.id, o.id, order);
    if (!r.publicBuyer) await sendOrder(order);
    return { id: order.id, code: order.code, kind: 'order' as const };
  }
  async function moveReminder(userId: number, fromId: number, to: MarketOrder) {
    const [old] = await store.find('reminders', { userId, orderId: fromId });
    if (!old) return;
    // New stock starts to be used when the old stock ends.
    const from = old.runsOutOn > on() ? old.runsOutOn : on();
    await store.set('reminders', old.id, { orderId: to.id, sentAt: '', ...reminderDates(from, old.lastsDays, to.quote.days, on()) });
  }
  async function setReminder(user: MarketUser, orderId: number, body: Raw) {
    const [o] = await store.find('orders', { id: orderId, userId: user.id });
    if (!o || NOT_LIVE.includes(o.status)) return fail(404, 'We could not find that order.');
    const lastsDays = Number(body.lastsDays);
    if (lastsDays !== 0 && !LASTS.includes(lastsDays)) fail(400, 'Choose how long this order lasts.');
    const r = await one(store, 'requests', o.requestId);
    const names = r.items.filter((i) => o.itemIds.includes(i.id)).map((i) => i.productName);
    await store.alone(`reminder:${orderId}`, async (tx) => {
      await tx.remove('reminders', { userId: user.id, orderId });
      if (lastsDays) await tx.add('reminders', [{ userId: user.id, orderId, lastsDays, sentAt: '', name: names.slice(0, 2).join(', ') + (names.length > 2 ? ` and ${names.length - 2} more` : ''), ...reminderDates(o.deliveredOn || o.promisedOn || on(), lastsDays, o.quote.days, on()) }]);
    });
  }
  async function sendOrder(o: MarketOrder) {
    const r = await one(store, 'requests', o.requestId);
    const t = totals(o.quote, r.items, o.itemIds);
    const sent = await tellSeller(o, `Order ${o.code} from ${r.contact.institution}`, [
      `${r.contact.institution} orders from your quote:`,
      r.items.filter((i) => o.itemIds.includes(i.id)).map(itemLine).join('\n'),
      `Total ${money(t.total, o.quote.currency)}, delivered to ${r.city}.${o.poNumber && ` Purchase order ${o.poNumber}.`}`,
      `The lab pays you directly on your terms. Please accept the order here:`,
    ].join('\n\n'));
    if (!sent) await event(o.id, 'Not emailed yet. Our team will pass it on.');
  }
  async function event(orderId: number, text: string, patch: Partial<MarketOrder> = {}) {
    const [o] = await store.find('orders', { id: orderId });
    await store.set('orders', orderId, { ...patch, events: [...o.events, { at: iso(), text }].slice(-60) });
  }
  const orderStep = (orderId: number, from: OrderStatus[], owns: (o: MarketOrder) => boolean, patch: (o: MarketOrder) => Partial<MarketOrder>, text: string, also?: (tx: Store) => Promise<void>) =>
    store.alone(`order:${orderId}`, async (tx) => {
      const o = await one(tx, 'orders', orderId, 'We could not find that order.');
      if (!owns(o)) fail(404, 'We could not find that order.');
      if (!from.includes(o.status)) fail(409, `This order is already "${ORDER_LABELS[o.status].toLowerCase()}".`);
      const changed = { ...o, ...patch(o), events: [...o.events, { at: iso(), text }].slice(-60) };
      const { id: _id, ...rest } = changed;
      await tx.set('orders', orderId, rest);
      await also?.(tx);
      return changed;
    });
  function degrees(v: unknown): number | null {
    if (v === '' || v === undefined || v === null) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= -200 && n <= 60 ? n : fail(400, 'Enter the temperature in °C, such as -18.');
  }
  function claimFor(o: Pick<MarketOrder, 'deliveredOn' | 'quote'>, body: Raw, terms: BusinessConfig['promise']): Claim {
    const wants = (Object.keys(REMEDY_LABELS) as Remedy[]).find((k) => k === body.wants) ?? fail(400, 'Choose a replacement or a refund.');
    const p = o.quote.promise ?? terms;
    return { at: iso(), wants, answerBy: addWorkingDays(on(), p.answerDays), fixBy: addDays(on(), p.fixDays), late: lastDayToReport(o, terms) < on(), plan: '', planOn: '', outcome: '', settledOn: '' };
  }
  const tellClaim = (o: MarketOrder) => tellSeller(o, `Problem with order ${o.code}`, [
    `The lab received order ${o.code} and reports: ${CONDITION_LABELS[o.condition as Condition].toLowerCase()}. ${o.problem}`,
    `The lab asks you to: ${REMEDY_LABELS[o.claim!.wants].toLowerCase()}.`,
    ...(o.quote.promise ? [`You promised to answer by ${o.claim!.answerBy} and to put it right by ${o.claim!.fixBy}.`] : [`Please answer by ${o.claim!.answerBy}.`]), 'Please reply here:',
  ].join('\n\n'));

  async function labOrder(user: MarketUser, orderId: number, body: Raw) {
    const owns = (o: MarketOrder) => o.userId === user.id;
    const action = str(body.action, 20);
    if (action === 'send') {
      const poNumber = need(body.poNumber, 80, 'Enter the purchase order number from your procurement office.');
      const [found] = await store.find('orders', { id: orderId, userId: user.id });
      if (found && found.quote.validUntil < on()) fail(409, 'This quote has expired. Ask the seller to renew it, then order again.');
      return void (await sendOrder(await orderStep(orderId, ['with_office'], owns, () => ({ status: 'placed', poNumber, placedAt: iso() }), `Purchase order ${poNumber} sent`)));
    }
    if (action === 'cancel') {
      const o = await orderStep(orderId, BEFORE_SELLER_ACTS, owns, () => ({ status: 'cancelled' }), 'Cancelled by the lab');
      if (o.events.some((e) => /Ordered by the lab|Purchase order/.test(e.text))) await tellSeller(o, `Order ${o.code} was cancelled`, `The lab cancelled order ${o.code} before you accepted it. Please do not supply it.`);
      return;
    }
    if (action === 'delivered') {
      const condition = (Object.keys(CONDITION_LABELS) as Condition[]).find((c) => c === body.condition) ?? fail(400, 'Say how it arrived.');
      const deliveredOn = str(body.deliveredOn, 10) || on();
      if (!isDate(deliveredOn) || deliveredOn > on()) fail(400, 'Enter the day it arrived.');
      const problem = condition === 'good' ? '' : need(body.problem, 1000, 'Describe the problem, so the seller can put it right.');
      const arrivedC = degrees(body.arrivedC);
      const [record, photo] = [uploadFrom(body.record), uploadFrom(body.photo)];
      const terms = (await deps.config()).promise;
      const o = await orderStep(orderId, ['accepted', 'dispatched'], owns, (x) => ({
        status: 'delivered', deliveredOn, condition, problem, cold: x.cold || arrivedC !== null ? { method: '', packedC: null, ...x.cold, arrivedC } : null, claim: problem ? claimFor({ ...x, deliveredOn }, body, terms) : null,
      }), `Received ${deliveredOn}. ${CONDITION_LABELS[condition]}`, async (tx) => {
        if (record) await keepFile(tx, 'order', orderId, 'lab', 'Temperature on arrival', record);
        if (photo) await keepFile(tx, 'order', orderId, 'lab', 'Photo of the problem', photo);
      });
      if (problem) await tellClaim(o);
      return;
    }
    if (action === 'problem') {
      // Some faults show only when the box is opened or the reagent is used.
      const condition = (Object.keys(CONDITION_LABELS) as Condition[]).find((c) => c === body.condition && c !== 'good') ?? fail(400, 'Say what is wrong.');
      const problem = need(body.problem, 1000, 'Describe the problem, so the seller can put it right.');
      const photo = uploadFrom(body.photo);
      const terms = (await deps.config()).promise;
      const o = await orderStep(orderId, ['delivered'], (x) => owns(x) && x.problem === '', (x) => {
        if (lastDayToReport(x, terms) < on()) fail(409, `The last day to report a problem was ${lastDayToReport(x, terms)}. Call ${x.sellerName} directly.`);
        return { condition, problem, problemSettled: false, claim: claimFor(x, body, terms) };
      }, `Problem reported. ${CONDITION_LABELS[condition]}`, async (tx) => { if (photo) await keepFile(tx, 'order', orderId, 'lab', 'Photo of the problem', photo); });
      return void (await tellClaim(o));
    }
    if (action === 'settled') {
      const outcome = (Object.keys(OUTCOME_LABELS) as Outcome[]).find((k) => k === body.outcome) ?? fail(400, 'Say how it was settled.');
      return void (await orderStep(orderId, ['delivered'], (o) => owns(o) && o.problem !== '', (o) => ({ problemSettled: true, claim: o.claim && { ...o.claim, outcome, settledOn: on() } }), `Settled: ${OUTCOME_LABELS[outcome].toLowerCase()}`));
    }
    fail(400, 'Choose what to do with this order.');
  }

  async function sellerOrder(orderId: number, owns: (o: MarketOrder) => boolean, body: Raw) {
    const action = str(body.action, 20);
    const lab = async (o: MarketOrder, subject: string, text: string) => { const r = await one(store, 'requests', o.requestId); await tellLab(r.contact, subject, text); };
    if (action === 'accept') {
      const promisedOn = str(body.promisedOn, 10);
      if (!isDate(promisedOn) || promisedOn < on()) fail(400, 'Enter the day you will deliver.');
      const o = await orderStep(orderId, ['placed'], owns, () => ({ status: 'accepted', promisedOn }), `Accepted. Delivery promised for ${promisedOn}`);
      return lab(o, `${o.sellerName} accepted ${o.code}`, `${o.sellerName} accepted your order ${o.code} and will deliver by ${promisedOn}. Pay only by the terms on their own invoice, and call them first if bank details change.`);
    }
    if (action === 'decline') {
      const reason = need(body.reason, 300, 'Tell the lab why.');
      const o = await orderStep(orderId, ['placed'], owns, () => ({ status: 'declined', problem: reason }), `Declined: ${reason}`);
      return lab(o, `${o.sellerName} declined ${o.code}`, `${o.sellerName} cannot supply order ${o.code}: ${reason}. You can order from another quote.`);
    }
    if (action === 'dispatch') {
      const tracking = str(body.tracking, 200);
      const [found] = await store.find('orders', { id: orderId });
      if (!found || !owns(found)) fail(404, 'We could not find that order.');
      const items = (await one(store, 'requests', found.requestId)).items.filter((i) => found.itemIds.includes(i.id));
      const given = raw(body.batches);
      const batches: Batch[] = items.flatMap((i) => {
        const b = raw(given[i.id]);
        const [lot, expires] = [str(b.lot, 80), str(b.expires, 10)];
        if (isCold(i) && !lot) fail(400, `Enter the batch number of "${i.productName}". It is on the label.`);
        if (expires && !isDate(expires)) fail(400, `Enter a valid expiry date for "${i.productName}".`);
        if (expires && expires <= on()) fail(400, `"${i.productName}" has expired. Send a fresh batch.`);
        return lot || expires ? [{ itemId: i.id, lot, expires }] : [];
      });
      const cold = items.some(isCold) ? { method: need(body.coldMethod, 200, 'Say how the cold items are packed.'), packedC: degrees(body.packedC), arrivedC: null } : null;
      const record = uploadFrom(body.record);
      const lots = batches.map((b) => `${items.find((i) => i.id === b.itemId)!.productName}: ${[b.lot && `batch ${b.lot}`, b.expires && `expires ${b.expires}`].filter(Boolean).join(', ')}`).join('\n');
      const o = await orderStep(orderId, ['accepted'], owns, () => ({ status: 'dispatched', tracking, lots, batches, cold }), `Dispatched${tracking && `, ${tracking}`}`,
        async (tx) => { if (record) await keepFile(tx, 'order', orderId, 'seller', cold ? 'Cold-chain record' : 'Delivery note', record); });
      return lab(o, `${o.code} is on its way`, `${o.sellerName} dispatched ${o.code}.${tracking && ` ${tracking}.`} Tell us when it arrives, and in what condition:`);
    }
    if (action === 'delay') {
      const promisedOn = str(body.promisedOn, 10);
      if (!isDate(promisedOn) || promisedOn < on()) fail(400, 'Enter the new delivery day.');
      const reason = need(body.reason, 300, 'Tell the lab why it is late.');
      // The first promise stays the one that counts for the delivery record.
      const o = await orderStep(orderId, ['accepted', 'dispatched'], owns, () => ({}), `Late. New date ${promisedOn}: ${reason}`);
      return lab(o, `${o.code} will be late`, `${o.sellerName} now expects to deliver ${o.code} on ${promisedOn}: ${reason}`);
    }
    if (action === 'reply') {
      const problemReply = need(body.reply, 1000, 'Say how you will put it right.');
      const plan = (Object.keys(REMEDY_LABELS) as Remedy[]).find((k) => k === body.plan) ?? '';
      const planOn = plan ? str(body.planOn, 10) : '';
      if (plan && (!isDate(planOn) || planOn < on())) fail(400, 'Enter the day you will replace or refund it.');
      const what = plan && `${REMEDY_LABELS[plan]} by ${planOn}. `;
      const o = await orderStep(orderId, ['delivered'], (x) => owns(x) && x.problem !== '' && !x.problemSettled, (x) => ({ problemReply, claim: x.claim && { ...x.claim, plan, planOn } }), `Seller replied: ${what}${problemReply}`);
      return lab(o, `${o.sellerName} replied about ${o.code}`, `${o.sellerName}: ${what}${problemReply}`);
    }
    fail(400, 'Choose what to do with this order.');
  }

  // ------------------------------------------------------------ distributors

  const publicPartner = (d: Distributor) => ({ id: d.id, name: d.name, city: d.city, countries: d.countries, contactName: d.contactName, email: d.email, phone: d.phone, website: d.website, about: d.about, generalSupplies: d.generalSupplies, status: d.status, planUntil: d.planUntil, planFeeUsd: d.planFeeUsd });
  const countriesFrom = (v: unknown) => { const list = COUNTRIES.filter((c) => Array.isArray(v) && v.includes(c)); return list.length ? [...list] : fail(400, 'Choose at least one country you deliver to.'); };
  function detailsFrom(body: Raw) {
    const email = str(body.email, 160).toLowerCase();
    if (email && !isEmail(email)) fail(400, 'Enter a valid email address.');
    const website = str(body.website, 200);
    if (website && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(website)) fail(400, 'Start the website with https://');
    return {
      name: need(body.name, 160, 'Enter the company name.'), city: str(body.city, 80), countries: countriesFrom(body.countries), contactName: str(body.contactName, 120), email,
      phone: str(body.phone, 40), website, about: str(body.about, 300), generalSupplies: body.generalSupplies === true,
    };
  }
  const blank = { status: 'pending' as const, agreedOn: '', planFeeUsd: 0, planUntil: '', notes: '', accessVersion: 1, promise: null };
  const brandRow = (distributorId: number, brand: string, proof: string, expiresOn = ''): Omit<Brand, 'id'> => ({ distributorId, brand, brandKey: supplierKey(brand), proof, checkedOn: '', expiresOn, fileId: 0, remindedAt: '' });
  function endFrom(v: unknown): string {
    const end = str(v, 10);
    if (end && (!isDate(end) || end < on())) fail(400, 'The authorisation has ended. Enter an end date in the future, or leave it empty if the letter has none.');
    return end;
  }
  /** What anyone may read before joining or buying. */
  async function terms() {
    const c = await deps.config();
    return { promise: promiseText(c.promise), partnerFeeUsd: c.partnerFeeUsd, freeOrders: c.freeOrders };
  }

  /** A distributor signs up. Nothing is shown to labs until staff check the proof. */
  async function join(body: Raw) {
    const details = detailsFrom(body);
    if (!details.email) fail(400, 'Enter a valid email address.');
    if (!/\d{6}/.test(details.phone.replace(/\D/g, ''))) fail(400, 'Enter a phone or WhatsApp number.');
    if (body.agree !== true) fail(400, 'Please accept the terms for distributors.');
    const brands = (Array.isArray(body.brands) ? body.brands : []).map(raw).map((b) => ({ brand: str(b.brand, 120), proof: str(b.proof, 300), expiresOn: endFrom(b.expiresOn) })).filter((b) => b.brand).slice(0, 60);
    if (brands.length === 0 && !details.generalSupplies) fail(400, 'Add at least one brand, or tick that you sell general lab supplies.');
    if (brands.some((b) => !b.proof)) fail(400, 'Add proof for every brand: a link to the maker’s distributor page, or the date and signer of your letter.');
    const promise = agreed(body, (await deps.config()).promise);
    await store.alone('join', async (tx) => {
      const same = (await tx.find('distributors')).some((d) => supplierKey(d.name) === supplierKey(details.name) || (d.email && d.email === details.email));
      if (same) fail(409, 'We already have this company or email. Please contact us, so we can give you access.');
      const [d] = await tx.add('distributors', [{ ...blank, ...details, promise, agreedOn: on(), createdAt: iso() }]);
      if (brands.length) await tx.add('brands', brands.map((b) => brandRow(d.id, b.brand, b.proof, b.expiresOn)));
    });
    await sendPortalLink(details.email);
  }

  async function partnerFromToken(token: string): Promise<Distributor> {
    const { id, version } = readToken('p', token);
    const d = await one(store, 'distributors', id);
    if (d.accessVersion !== version) fail(404, 'This link was replaced. Ask us for the new one.');
    return d;
  }
  async function portal(token: string) {
    const d = await partnerFromToken(token);
    const [brands, prices, invites, orders, record] = await Promise.all([
      store.find('brands', { distributorId: d.id }), store.find('prices', { distributorId: d.id }), store.find('invites', { distributorId: d.id }), store.find('orders', { distributorId: d.id }), scores([d.id]),
    ]);
    const requests = invites.length ? await store.find('requests', { id: invites.map((i) => i.requestId) }) : [];
    const [config, files] = [await deps.config(), await filesFor(orders)];
    const labApprovals = requests.length ? await store.find('approvals', { holder: 'lab', holderId: [...new Set(requests.map((r) => r.userId))] }) : [];
    return {
      plan: { ...planOf(d, orders, config), soldUsd: soldUsd(orders, requests, config) }, promise: { text: promiseText(config.promise), agreed: d.promise, current: d.promise?.text === promiseText(config.promise) },
      partner: publicPartner(d), approvals: await approvalsOf('seller', d.id), brands: brands.map(({ brandKey: _k, ...b }) => ({ ...b, live: brandLive(b, on()), soon: endsSoon(b, on()) })), priceCount: prices.length, pricesFrom: prices[0]?.listedOn ?? '', score: record.get(d.id)!,
      requests: invites.filter((i) => i.sentAt).map((i) => {
        const r = requests.find((x) => x.id === i.requestId)!;
        return { ...sellerView(r, i, orders.filter((o) => o.inviteId === i.id).sort((a, b) => b.id - a.id), files, liveKinds(labApprovals.filter((a) => a.holderId === r.userId), on())), id: i.id, status: i.status, open: r.status === 'open', token: tokenFor('q', i.id, i.linkVersion) };
      }).sort((a, b) => b.id - a.id),
    };
  }
  async function savePartner(token: string, body: Raw) {
    const d = await partnerFromToken(token);
    const { name: _name, ...details } = detailsFrom({ ...body, name: d.name });
    if (!details.email) fail(400, 'Enter a valid email address.');
    await store.set('distributors', d.id, details);
  }
  async function claimBrand(token: string, body: Raw) {
    const d = await partnerFromToken(token);
    await addBrand(d.id, body, 'seller');
  }
  /** Goods and delivery sold here so far, to show what a plan is worth. */
  const soldUsd = (orders: MarketOrder[], requests: QuoteRequest[], config: BusinessConfig) => Math.round(orders.filter((o) => o.status === 'delivered').reduce((sum, o) => {
    const total = totals(o.quote, requests.find((r) => r.id === o.requestId)?.items ?? [], o.itemIds).total;
    return sum + (o.quote.currency === 'USD' ? total : config.ugxPerUsd ? total / config.ugxPerUsd : 0);
  }, 0));
  async function acceptPromise(token: string, body: Raw) {
    const d = await partnerFromToken(token);
    await store.set('distributors', d.id, { promise: agreed(body, (await deps.config()).promise) });
  }
  async function addBrand(distributorId: number, body: Raw, by: StoredFile['by']) {
    const brand = need(body.brand, 120, 'Enter the brand.');
    const proof = need(body.proof, 300, 'Add the proof: a link to the maker’s distributor page, or the date and signer of the letter.');
    const [expiresOn, letter] = [endFrom(body.expiresOn), uploadFrom(body.letter)];
    await store.alone(`brands:${distributorId}`, async (tx) => {
      const mine = await tx.find('brands', { distributorId });
      if (mine.length >= 200) fail(400, 'That is a long list of brands. Please contact us.');
      // A renewal waits beside the proof that still counts, and replaces it once staff check it.
      for (const old of mine.filter((b) => b.brandKey === supplierKey(brand) && !b.checkedOn)) await dropBrand(tx, old.id);
      const [row] = await tx.add('brands', [brandRow(distributorId, brand, proof, expiresOn)]);
      if (letter) await tx.set('brands', row.id, { fileId: await keepFile(tx, 'brand', row.id, by, 'Authorisation letter', letter) });
    });
  }
  // ------------------------------------------------- approvals for controlled material

  const approvalShown = (a: Approval) => ({
    id: a.id, kind: a.kind, title: APPROVALS[a.kind].title, person: a.person, role: a.role, authority: a.authority,
    reference: a.reference, expiresOn: a.expiresOn, status: a.status, note: a.note, checkedOn: a.checkedOn, createdAt: a.createdAt,
    live: approvalLive(a, on()), soon: approvalEndsSoon(a, on()), fileId: a.fileId,
  });
  /** What a lab or a seller sees about its own approvals, and what it can still apply for. */
  async function approvalsOf(holder: Approval['holder'], holderId: number) {
    const mine = await store.find('approvals', { holder, holderId });
    return {
      kinds: APPROVAL_KINDS.map((k) => ({ kind: k, ...APPROVALS[k] })),
      approvals: mine.sort((a, b) => b.id - a.id).map(approvalShown),
      live: [...liveKinds(mine, on())],
    };
  }
  /** A lab or a seller sends its papers. Nothing counts until our staff check them. */
  async function applyApproval(holder: Approval['holder'], holderId: number, body: Raw, by: StoredFile['by']) {
    const kind = APPROVAL_KINDS.find((k) => k === body.kind) ?? fail(400, 'Choose what the approval is for.');
    const person = need(body.person, 120, 'Enter the person responsible for it.');
    const role = need(body.role, 120, 'Enter that person’s position.');
    const authority = need(body.authority, 160, 'Enter who issued it.');
    const reference = need(body.reference, 120, 'Enter its number or reference.');
    const expiresOn = endFrom(body.expiresOn);
    const letter = uploadFrom(body.letter);
    if (!letter) fail(400, 'Attach the approval itself, as a PDF or a photo.');
    await store.alone(`approvals:${holder}:${holderId}`, async (tx) => {
      const mine = await tx.find('approvals', { holder, holderId });
      if (mine.length >= 40) fail(400, 'That is a long list of approvals. Please contact us.');
      // A renewal waits beside the one that still counts, and replaces it once staff check it.
      for (const old of mine.filter((a) => a.kind === kind && a.status === 'pending')) await dropApproval(tx, old.id);
      const [row] = await tx.add('approvals', [{
        holder, holderId, kind, person, role, authority, reference, expiresOn, fileId: 0,
        status: 'pending' as const, note: '', checkedOn: '', remindedAt: '', createdAt: iso(),
      }]);
      await tx.set('approvals', row.id, { fileId: await keepFile(tx, 'approval', row.id, by, APPROVALS[kind].title, letter!) });
    });
  }
  async function dropApproval(s: Store, id: number) {
    for (const f of await s.find('files', { kind: 'approval', refId: id })) { await s.remove('blobs', { fileId: f.id }); await s.remove('files', { id: f.id }); }
    await s.remove('approvals', { id });
  }
  /** Staff look at the papers themselves and record what they saw. */
  async function checkApproval(id: number, body: Raw) {
    const a = await one(store, 'approvals', id);
    const action = str(body.action, 20);
    if (action === 'approved') {
      const expiresOn = endFrom(body.expiresOn ?? a.expiresOn);
      await store.set('approvals', id, { status: 'approved', expiresOn, note: str(body.note, 400), checkedOn: on() });
      return;
    }
    if (action === 'declined') { await store.set('approvals', id, { status: 'declined', note: need(body.note, 400, 'Say why, so they can put it right.'), checkedOn: on() }); return; }
    if (action === 'removed') { await store.alone(`approval:${id}`, (tx) => dropApproval(tx, id)); return; }
    fail(400, 'Choose what to do.');
  }
  /** Staff release a request that was held, or close it. */
  async function clearRequest(id: number, body: Raw) {
    const r = await one(store, 'requests', id);
    const action = str(body.action, 20);
    if (action === 'send') {
      if (!r.heldReason) fail(409, 'This request is not held.');
      await store.set('requests', id, { heldReason: '' });
      if (await deps.verified(r.userId)) await sendQueued({ ...r, heldReason: '' });
      return;
    }
    if (action === 'stop') {
      await store.set('requests', id, { status: 'closed', heldReason: need(body.note, 400, 'Say why, so the lab knows.') });
      await tellLab(r.contact, `We cannot send ${r.code}`, `We looked at ${r.code} and cannot pass it to sellers: ${str(body.note, 400)}`);
      return;
    }
    fail(400, 'Choose what to do.');
  }
  async function savePrices(token: string, body: Raw) {
    const d = await partnerFromToken(token);
    const cells = Array.isArray(body.cells) ? body.cells.slice(0, 5001).map((r) => (Array.isArray(r) ? r.slice(0, 30).map((c) => String(c ?? '').slice(0, 300)) : [])) : [];
    const { rows, skipped } = checked(() => readPriceList(cells, (body.currency === 'UGX' ? 'UGX' : 'USD') as Currency, on()));
    await store.alone(`prices:${d.id}`, async (tx) => {
      await tx.remove('prices', { distributorId: d.id });
      for (let i = 0; i < rows.length; i += 500) await tx.add('prices', rows.slice(i, i + 500).map((r) => ({ ...r, distributorId: d.id })));
    });
    forgetOffers();
    return { saved: rows.length, skipped };
  }
  /** Emails a new portal link. Says the same whether or not the address is known. */
  async function sendPortalLink(emailRaw: string) {
    const [d] = await store.find('distributors', { email: emailRaw.trim().toLowerCase() });
    if (d && d.status !== 'to_contact') await deps.send({ email: d.email, phone: '' }, { subject: 'Your HelixPool page', body: `Dear ${d.contactName || d.name},\n\nThis private link opens your requests, orders and price list. Do not share it:\n${portalUrl(d)}\n\nHelixPool` }).catch(() => '');
  }

  // ------------------------------------------------------------ staff

  async function overview() {
    const [distributors, brands, requests, invites, orders, config, approvals] = await Promise.all([
      store.find('distributors'), store.find('brands'), store.find('requests'), store.find('invites'), store.find('orders'), deps.config(), store.find('approvals'),
    ]);
    const labNames = new Map(requests.map((r) => [r.userId, r.contact.institution]));
    const record = await scores(distributors.map((d) => d.id));
    const files = await filesFor(orders);
    const seen = new Map<number, boolean>();
    for (const r of requests.filter((x) => x.status === 'open')) if (!seen.has(r.userId)) seen.set(r.userId, await deps.verified(r.userId));
    const byId = new Map(distributors.map((d) => [d.id, d]));
    return {
      partnerFeeUsd: config.partnerFeeUsd,
      // Approvals for controlled material. Waiting ones first: nothing dangerous moves until staff look.
      approvals: approvals.map((a) => ({
        ...approvalShown(a), holder: a.holder, holderId: a.holderId,
        who: a.holder === 'seller' ? distributors.find((d) => d.id === a.holderId)?.name ?? `Seller ${a.holderId}` : labNames.get(a.holderId) ?? `Lab ${a.holderId}`,
      })).sort((x, y) => Number(y.status === 'pending') - Number(x.status === 'pending') || y.id - x.id),
      results: results(requests, invites, orders, distributors, config.freeOrders, on()),
      distributors: distributors.sort((a, b) => a.name.localeCompare(b.name)).map(({ accessVersion: _a, ...d }) => ({
        ...d, brands: brands.filter((b) => b.distributorId === d.id).map(({ brandKey: _k, ...b }) => ({ ...b, live: brandLive(b, on()), soon: endsSoon(b, on()) })), score: record.get(d.id)!,
        plan: { ...planOf(byId.get(d.id)!, orders, config), soldUsd: soldUsd(orders.filter((o) => o.distributorId === d.id), requests, config) }, promiseCurrent: d.promise?.text === promiseText(config.promise),
        live: eligible(byId.get(d.id)!, d.countries[0] ?? '', planOf(byId.get(d.id)!, orders, config).state !== 'ended'),
      })),
      requests: requests.sort((a, b) => b.id - a.id).slice(0, 300).map((r) => {
        const mine = invites.filter((i) => i.requestId === r.id);
        const theirs = orders.filter((o) => o.requestId === r.id);
        const verified = seen.get(r.userId) ?? true;
        const reached = new Set(mine.flatMap((i) => i.itemIds));
        const todo: string[] = [];
        if (r.status === 'open') {
          if (r.heldReason) todo.push('Held: check the item before it is sent');
          else if (!verified) todo.push('Confirm the lab’s contact, then it goes out');
          else {
            if (mine.some((i) => i.status === 'queued')) todo.push('Send by hand');
            if (r.allowMore && r.items.some((i) => !reached.has(i.id))) todo.push('Find a seller');
            const first = mine.map((i) => i.sentAt).filter(Boolean).sort()[0];
            const quotes = mine.filter((i) => i.quote).length;
            if (first && quotes < ENOUGH_QUOTES && !theirs.length && (workingHours(first, iso()) >= TARGET_HOURS || r.replyBy < on())) todo.push(`${quotes === 0 ? 'No quote' : 'Only one quote'} after 48 hours. Call the sellers`);
          }
        }
        if (theirs.some((o) => o.status === 'placed' && workingHours(o.placedAt || o.createdAt, iso()) >= 24)) todo.push('Seller has not accepted the order');
        if (theirs.some((o) => ['accepted', 'dispatched'].includes(o.status) && o.promisedOn < on())) todo.push('Late delivery');
        if (theirs.some((o) => o.problem && o.status === 'delivered' && !o.problemSettled)) todo.push(theirs.some((o) => o.claim && !o.problemSettled && (o.claim.fixBy < on() || (!o.problemReply && o.claim.answerBy < on()))) ? 'Promise broken: the seller is late to put a problem right' : 'Problem to settle');
        return {
          // Staff match sellers from the kind and size. They do not need the sequences.
          ...r, items: r.items.map((i) => (i.seq ? { ...i, seq: hide(i.seq), productName: noBases(i.productName), note: noBases(i.note) } : i)), verified, todo, missing: r.items.filter((i) => !reached.has(i.id)).map((i) => i.productName),
          invites: mine.map(({ history: _h, quote, ...i }) => {
            const d = byId.get(i.distributorId);
            const waiting = ['queued', 'sent', 'viewed'].includes(i.status);
            const full = mine.find((x) => x.id === i.id)!;
            return { ...i, total: quote ? money(totals(quote, r.items).total, quote.currency) : '', phone: d?.phone ?? '', email: d?.email ?? i.sellerEmail, message: waiting && verified ? requestMessage(r, full, i.sentAt ? 'reminder' : 'new') : null };
          }),
          orders: theirs.map((o) => ({ id: o.id, code: o.code, sellerName: o.sellerName, status: o.status, promisedOn: o.promisedOn, condition: o.condition, problem: o.problem, problemReply: o.problemReply, problemSettled: o.problemSettled, claim: o.claim, promised: Boolean(o.quote.promise), files: files(o.id) })),
        };
      }),
    };
  }

  async function saveDistributor(id: number | null, body: Raw) {
    const details = detailsFrom(body);
    const notes = str(body.notes, 1000);
    if (id === null) {
      if ((await store.find('distributors')).some((d) => supplierKey(d.name) === supplierKey(details.name))) fail(409, 'That company is already on the list.');
      const [d] = await store.add('distributors', [{ ...blank, ...details, notes, status: 'to_contact', createdAt: iso() }]);
      return { id: d.id };
    }
    const before = await one(store, 'distributors', id);
    const planFeeUsd = Number(body.planFeeUsd ?? 0);
    if (!(planFeeUsd >= 0 && planFeeUsd <= 5000)) fail(400, 'Enter a monthly fee between 0 and 5,000 USD.');
    const planUntil = str(body.planUntil, 10);
    if (planUntil && !isDate(planUntil)) fail(400, 'Enter a valid plan end date.');
    const agreedOn = str(body.agreedOn, 10);
    if (agreedOn && (!isDate(agreedOn) || agreedOn > on())) fail(400, 'Enter the day they agreed.');
    // A promise signed on paper. One accepted online is never overwritten here.
    const signer = str(body.promiseBy, 120);
    const promise = signer && agreedOn && !before.promise ? promised((await deps.config()).promise, signer, `${agreedOn}T00:00:00.000Z`, 'paper') : before.promise;
    await store.set('distributors', id, { ...details, notes, planFeeUsd, planUntil, agreedOn, promise });
    return { id };
  }
  async function setStatus(id: number, status: unknown) {
    forgetOffers();
    const d = await one(store, 'distributors', id);
    if (status === 'paused') return store.set('distributors', id, { status });
    if (status !== 'approved') return fail(400, 'Choose approve or pause.');
    if (!d.agreedOn) fail(409, 'Record the day they agreed to receive requests first.');
    if (!d.email && !d.phone) fail(409, 'Add an email or phone number first.');
    if (!d.generalSupplies && !(await store.find('brands', { distributorId: id })).some((b) => brandLive(b, on()))) fail(409, 'Check the proof for at least one brand first.');
    if (!d.promise) fail(409, 'They must accept the promise on faulty goods first, on their own page or on paper.');
    return store.set('distributors', id, { status });
  }
  /** One more month on the plan, from today or from the day the current one ends. */
  async function recordPlan(id: number) {
    const [d, { partnerFeeUsd }] = [await one(store, 'distributors', id), await deps.config()];
    if (!partnerFeeUsd) fail(409, 'Set the monthly fee in Business settings first.');
    await store.set('distributors', id, { planFeeUsd: partnerFeeUsd, planUntil: addDays(d.planUntil > on() ? d.planUntil : on(), 30) });
    forgetOffers();
  }
  async function staffInvite(inviteId: number, body: Raw) {
    const invite = await one(store, 'invites', inviteId);
    const action = str(body.action, 20);
    if (action === 'sent') {
      if (!(await deps.verified((await one(store, 'requests', invite.requestId)).userId))) fail(409, 'Confirm the lab’s contact first.');
      return store.set('invites', inviteId, invite.sentAt ? { remindedAt: iso(), reminders: invite.reminders + 1 } : { status: 'sent', sentAt: iso(), channel: 'by hand' });
    }
    if (action === 'new_link') return store.set('invites', inviteId, { linkVersion: invite.linkVersion + 1 });
    fail(400, 'Choose what to do.');
  }

  /**
   * Runs every few minutes. Every step is recorded before its message goes out, so a crash or a second run
   * never sends the same message twice.
   */
  async function tick() {
    const at = iso();
    const lab = async (o: MarketOrder, subject: string, text: string) => { await tellLab((await one(store, 'requests', o.requestId)).contact, subject, text); };
    const chase = async (o: MarketOrder, what: string, text: string) => {
      const mine = await store.alone(`order:${o.id}`, async (tx) => {
        const now = await one(tx, 'orders', o.id);
        if (now.chased[what] || now.status !== o.status || now.problemSettled) return false;
        await tx.set('orders', o.id, { chased: { ...now.chased, [what]: at }, events: [...now.events, { at, text }].slice(-60) });
        return true;
      });
      return mine;
    };

    // Requests: send, remind twice, then ask more sellers when quotes are still missing.
    for (const r of await store.find('requests', { status: 'open' })) {
      const invites = await store.find('invites', { requestId: r.id });
      const queued = invites.filter((i) => i.status === 'queued' && now().getTime() - Date.parse(r.createdAt) < 30 * 86_400_000);
      const silent = invites.filter((i) => ['sent', 'viewed'].includes(i.status));
      const first = invites.map((i) => i.sentAt).filter(Boolean).sort()[0];
      const quotes = invites.filter((i) => i.quote).length;
      const thin = !r.widenedAt && first !== undefined && quotes < ENOUGH_QUOTES && (workingHours(first, at) >= TARGET_HOURS || r.replyBy < on());
      if (!queued.length && !silent.length && !thin) continue;
      if (r.heldReason) continue;
      if (!(await deps.verified(r.userId))) continue;
      if ((await store.find('orders', { requestId: r.id })).some((o) => !NOT_LIVE.includes(o.status))) continue;
      for (const i of queued) await deliver(r, i);
      for (const i of silent.filter((x) => r.replyBy >= on() && x.reminders < CHASE_AT.length && workingHours(x.sentAt, at) >= CHASE_AT[x.reminders])) {
        // Skips a step it missed, so a restart after a long stop sends one reminder, not two.
        const reminders = CHASE_AT.filter((h) => workingHours(i.sentAt, at) >= h).length;
        await store.set('invites', i.id, { remindedAt: at, reminders });
        const [d] = i.distributorId ? await store.find('distributors', { id: i.distributorId }) : [];
        await deps.send({ email: d?.email ?? i.sellerEmail, phone: d?.phone ?? '' }, requestMessage(r, i, 'reminder')).catch(() => '');
      }
      if (thin) {
        await store.set('requests', r.id, { widenedAt: at });
        const more = r.allowMore ? (await plan({ items: r.items, country: r.country })).options.filter((o) => !invites.some((i) => i.distributorId === o.distributorId)).slice(0, 3) : [];
        if (more.length) {
          await addSellers(r, more.map((o) => o.distributorId));
          await sendQueued(r);
          await tellLab(r.contact, `More sellers asked for ${r.code}`, `${quotes === 0 ? 'No quote' : 'Only one quote'} came in 48 hours, so we also asked ${more.map((o) => o.name).join(', ')}, as you allowed.`);
        }
      }
    }

    // Approvals that are about to end. One message each, a month before.
    for (const a of (await store.find('approvals', { status: 'approved' })).filter((x) => !x.remindedAt && approvalEndsSoon(x, on()))) {
      await store.set('approvals', a.id, { remindedAt: at });
      const subject = `Your ${APPROVALS[a.kind].title.toLowerCase()} approval ends on ${a.expiresOn}`;
      const text = `Send us the renewal before ${a.expiresOn}, or you will not be able to ${a.holder === 'lab' ? 'order' : 'supply'} controlled material here.`;
      if (a.holder === 'seller') {
        const [d] = await store.find('distributors', { id: a.holderId });
        if (d) await deps.send({ email: d.email, phone: d.phone }, { subject, body: `${text}\n${deps.appUrl}` }).catch(() => '');
      } else {
        const [last] = (await store.find('requests', { userId: a.holderId })).sort((x, y) => y.id - x.id);
        if (last) await tellLab(last.contact, subject, text);
      }
    }

    // Orders: acceptance, late deliveries, and promises to put problems right.
    for (const o of (await store.find('orders', { status: 'placed' })).filter((x) => !x.chased.accept && workingHours(x.placedAt || x.createdAt, at) >= 24)) {
      if (await chase(o, 'accept', 'Reminded the seller to accept')) await tellSeller(o, `Please accept order ${o.code}`, `Order ${o.code} is still waiting for you. Please accept it, or tell the lab that you cannot supply it:`);
    }
    for (const o of (await store.find('orders', { status: 'placed' })).filter((x) => !x.chased.stalled && workingHours(x.placedAt || x.createdAt, at) >= TARGET_HOURS)) {
      if (await chase(o, 'stalled', 'Told the lab that the seller has not accepted')) await lab(o, `${o.sellerName} has not accepted ${o.code}`, `${o.sellerName} has not accepted ${o.code} in 48 hours. You can call them, or cancel it and order from another quote:`);
    }
    for (const o of (await store.find('orders', { status: ['accepted', 'dispatched'] })).filter((x) => !x.remindedAt && x.promisedOn < on())) {
      await store.set('orders', o.id, { remindedAt: at });
      await lab(o, `Has ${o.code} arrived?`, `${o.sellerName} promised ${o.code} for ${o.promisedOn}. Please tell us if it arrived and in what condition:`);
      if (await chase(o, 'late', 'Asked the seller about the late delivery')) await tellSeller(o, `Order ${o.code} is late`, `You promised order ${o.code} for ${o.promisedOn}. If it is not delivered yet, please give the lab a new date here:`);
    }
    for (const o of (await store.find('orders', { status: 'delivered', problemSettled: false })).filter((x) => x.claim)) {
      const { answerBy, fixBy } = o.claim!;
      if (!o.problemReply && answerBy < on() && !o.chased.answer && (await chase(o, 'answer', 'Reminded the seller to answer the problem'))) await tellSeller(o, `Your answer is late: ${o.code}`, `The lab reported a problem with order ${o.code}, and your answer was due by ${answerBy}. Please say how you will put it right:`);
      if (fixBy < on() && !o.chased.fix && (await chase(o, 'fix', 'The day to put it right has passed'))) {
        await tellSeller(o, `Problem not settled: ${o.code}`, `The problem with order ${o.code} was to be put right by ${fixBy}. The lab has not confirmed that it was. Unsettled problems show in your record:`);
        await lab(o, `Was ${o.code} put right?`, `${o.sellerName} had until ${fixBy} to replace or refund ${o.code}. Mark it as settled if they did. If not, reply to us and we will call them:`);
      }
    }

    // Labs: time to order again.
    for (const m of (await store.find('reminders', { sentAt: '' })).filter((x) => x.remindOn <= on())) {
      await store.set('reminders', m.id, { sentAt: at });
      const [o] = await store.find('orders', { id: m.orderId });
      if (o) await lab(o, `Time to order again: ${m.name}`, `${m.name} from ${o.code} may run out around ${m.runsOutOn}. Order it again with one press under My requests:`);
    }

    // Distributors: proof that ends soon, and the first month of notice before a fee.
    const config = await deps.config();
    const partners = await store.find('distributors', { status: 'approved' });
    const brands = partners.length ? await store.find('brands', { distributorId: partners.map((d) => d.id), remindedAt: '' }) : [];
    for (const b of brands.filter((x) => endsSoon(x, on()))) {
      await store.set('brands', b.id, { remindedAt: at });
      const d = partners.find((x) => x.id === b.distributorId)!;
      await deps.send(d, { subject: `Your ${b.brand} authorisation ends on ${b.expiresOn}`, body: `Dear ${d.contactName || d.name},\n\nAfter ${b.expiresOn} labs no longer see you as authorised for ${b.brand}. Please add the new letter under Company and brands:\n${portalUrl(d)}\n\nHelixPool` }).catch(() => '');
    }
    if (config.partnerFeeUsd > 0) for (const d of partners.filter((x) => !x.planUntil)) {
      const orders = await store.find('orders', { distributorId: d.id, status: 'delivered' });
      if (wonOrders(orders).length < config.freeOrders) continue;
      const planUntil = addDays(on(), 30);
      await store.set('distributors', d.id, { planUntil });
      await deps.send(d, { subject: `You have won ${wonOrders(orders).length} orders through HelixPool`, body: `Dear ${d.contactName || d.name},\n\nYou have now delivered ${wonOrders(orders).length} orders through HelixPool without paying us anything. To keep getting new requests after ${planUntil}, the plan is $${config.partnerFeeUsd} a month, a flat fee and never a share of sales. We will contact you first. If you do not want it, you owe nothing, and orders you already have continue.\n${portalUrl(d)}\n\nHelixPool` }).catch(() => '');
    }
  }

  return {
    showSequences,
    shelf, staffShelf, addShelfItem, hideShelfItem, showShelfItem: async (id: number) => { await store.remove('shelf', { id }); forgetOffers(); },
    plan, searchPrices, createRequest, listMine, askMore, tick, join, portal, savePartner, claimBrand, savePrices, sendPortalLink, openInvite, declineInvite, placeOrder, labOrder, overview, saveDistributor, setStatus, staffInvite, reorder, setReminder, terms, acceptPromise, recordPlan, labFile,
    myApprovals: (user: MarketUser) => approvalsOf('lab', user.id),
    applyApproval: (user: MarketUser, body: Raw) => applyApproval('lab', user.id, body, 'lab'),
    partnerApprovals: async (token: string) => approvalsOf('seller', (await partnerFromToken(token)).id),
    claimApproval: async (token: string, body: Raw) => applyApproval('seller', (await partnerFromToken(token)).id, body, 'seller'),
    checkApproval, clearRequest,
    /** The same gate for the weekly pool basket: an institution may only pool what its papers cover. */
    guardControlled: async (userId: number, lines: Array<{ productName: string; note: string; endUse: EndUse; temperature: string }>) => {
      const needs = lines.map((l) => ({ name: l.productName, control: controlOf({ ...l, seq: undefined }) }));
      if (needs.every((n) => n.control.kinds.length === 0)) return;
      const have = liveKinds(await store.find('approvals', { holder: 'lab', holderId: userId }), on());
      const short = needs.filter((n) => controlGaps(n.control, have).length);
      if (short.length) {
        fail(403, `We can only pool these for approved institutions: ${short.map((n) => n.name).join(', ')}. Your institution needs ${[...new Set(short.flatMap((n) => n.control.kinds))].map((k) => APPROVALS[k].title.toLowerCase()).join(' and ')}. Apply on your account page, under Approvals.`);
      }
    },
    staffBrand: (id: number, body: Raw) => addBrand(id, body, 'staff'), staffFile: (id: number) => openFile(id, async () => true),
    partnerFile: async (token: string, id: number) => { const d = await partnerFromToken(token); return openFile(id, async (f) => (f.kind === 'brand' && (await store.find('brands', { id: f.refId, distributorId: d.id })).length > 0)
      || (f.kind === 'approval' && (await store.find('approvals', { id: f.refId, holder: 'seller', holderId: d.id })).length > 0)); },
    sellerFile: async (token: string, id: number) => { const i = await inviteFrom(store, token); return openFile(id, async (f) => f.kind === 'order' && (await store.find('orders', { id: f.refId, inviteId: i.id })).length > 0); },
    closeRequest: async (user: MarketUser, id: number) => { await mineOrFail(store, user.id, id); await store.set('requests', id, { status: 'closed' }); },
    answerInvite: async (token: string, quote: unknown) => saveQuote(await inviteFrom(store, token), quote, 'distributor'),
    labQuote: async (user: MarketUser, inviteId: number, quote: unknown) => saveQuote(await labInvite(user, inviteId), quote, 'lab'),
    staffQuote: async (inviteId: number, quote: unknown) => saveQuote(await one(store, 'invites', inviteId), quote, 'staff'),
    sellerOrder: async (token: string, orderId: number, body: Raw) => { const i = await inviteFrom(store, token); return sellerOrder(orderId, (o) => o.inviteId === i.id && o.status !== 'with_office', body); },
    staffAddSellers: async (requestId: number, body: Raw) => {
      const r = await one(store, 'requests', requestId);
      if (!r.allowMore) fail(409, 'The lab did not allow us to ask other sellers. Call them first.');
      await addSellers(r, ids(body.distributorIds));
      if (await deps.verified(r.userId)) await sendQueued(r);
    },
    staffPlan: async (requestId: number) => { const r = await one(store, 'requests', requestId); return plan({ items: r.items, country: r.country }); },
    checkBrand: async (brandId: number, body: Raw) => {
      forgetOffers();
      const b = await one(store, 'brands', brandId);
      if (body.remove === true) return store.alone(`brands:${b.distributorId}`, (tx) => dropBrand(tx, brandId));
      if (body.checked === true && !b.proof) fail(409, 'Add the proof first.');
      const expiresOn = body.expiresOn === undefined ? endFrom(b.expiresOn) : endFrom(body.expiresOn);
      return store.alone(`brands:${b.distributorId}`, async (tx) => {
        if (body.checked === true) for (const old of (await tx.find('brands', { distributorId: b.distributorId, brandKey: b.brandKey })).filter((x) => x.id !== b.id)) await dropBrand(tx, old.id);
        await tx.set('brands', brandId, { checkedOn: body.checked === true ? on() : '', expiresOn, remindedAt: '' });
      });
    },
    portalLink: async (id: number, renew: boolean) => {
      const d = await one(store, 'distributors', id);
      const accessVersion = renew ? d.accessVersion + 1 : d.accessVersion;
      if (renew) await store.set('distributors', id, { accessVersion });
      return { url: portalUrl({ ...d, accessVersion }) };
    },
  };
}
export type Market = ReturnType<typeof createMarket>;
type Result<K extends keyof Market> = Market[K] extends (...args: never[]) => Promise<infer R> ? R : never;
export type MarketPlan = Result<'plan'>;
export type LabRequests = Result<'listMine'>;
export type LabRequest = LabRequests['requests'][number];
export type LabOrder = LabRequest['orders'][number];
export type Terms = Result<'terms'>;
export type SellerView = Result<'openInvite'>;
export type PortalView = Result<'portal'>;
export type Shelf = Result<'shelf'>;
export type StaffShelf = Result<'staffShelf'>;
export type StaffOverview = Result<'overview'>;
export type PriceHit = Result<'searchPrices'>['results'][number];
export type ApprovalsView = Result<'myApprovals'>;
