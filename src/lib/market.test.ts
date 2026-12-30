import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, eligible, gaps, matchDistributors, readPriceList, readQuote, scoreFor, totals, workingHours, type Brand, type Distributor, type Invite, type MarketOrder, type Quote, type RequestItem } from './market.ts';
import { supplierKey } from './supplierMatching.ts';

const item = (id: number, patch: Partial<RequestItem> = {}): RequestItem => ({ id, productName: 'Taq 500 U', brand: 'NEB', sku: 'M0273S', packSize: '500 U', quantity: 2, temperature: 'minus20', endUse: 'research', alternativesOk: false, note: '', knownPriceUsd: null, ...patch });
const quote = (prices: Array<number | null>, patch: Partial<Quote> = {}): Quote => ({ currency: 'USD', lines: Object.fromEntries(prices.map((price, i) => [i + 1, { price, offered: '', sku: '', differs: false }])), delivery: 10, taxPct: 18, days: 5, validUntil: '2030-01-01', coldChain: '', paymentTerms: '', note: '', at: '', by: 'distributor', ...patch });
const firm = (id: number, patch: Partial<Distributor> = {}): Distributor => ({ id, name: `F${id}`, city: '', countries: ['Uganda'], contactName: '', email: 'a@b.co', phone: '', website: '', about: '', generalSupplies: false, status: 'approved', agreedOn: '2026-01-01', planFeeUsd: 0, planUntil: '', notes: '', accessVersion: 1, createdAt: '', promise: null, ...patch });
const brand = (distributorId: number, name: string, checkedOn = '2026-01-01'): Brand => ({ id: distributorId, distributorId, brand: name, brandKey: supplierKey(name), proof: 'p', checkedOn, expiresOn: '', fileId: 0, remindedAt: '' });

test('an item is ready only with a size and a brand, number or permission to swap', () => {
  assert.deepEqual(gaps(item(1)), []);
  assert.deepEqual(gaps(item(1, { productName: 'Taq', brand: '', sku: '', packSize: '' })), ['pack size', 'brand or catalogue number']);
  assert.deepEqual(gaps(item(1, { productName: 'Gloves 100 pcs', brand: '', sku: '', packSize: '', alternativesOk: true })), []);
});

test('only checked brands match, under any spelling, and general sellers get the rest', () => {
  const items = [item(1), item(2, { brand: 'Promega' }), item(3, { brand: '', sku: '', alternativesOk: true })];
  const r = matchDistributors(items, [firm(1), firm(2), firm(3, { generalSupplies: true })], [brand(1, 'New England Biolabs'), brand(2, 'Promega', '')], []);
  assert.deepEqual(r.matches.map((m) => [m.distributorId, m.itemIds]), [[1, [1]], [3, [3]]]);
  assert.deepEqual(r.unmatched, [2]);
});

test('a distributor needs approval, an agreement, the country, and a plan in order', () => {
  assert.equal(eligible(firm(1), 'Uganda', true), true);
  assert.equal(eligible(firm(1), 'Kenya', true), false);
  assert.equal(eligible(firm(1, { agreedOn: '' }), 'Uganda', true), false);
  assert.equal(eligible(firm(1, { status: 'paused' }), 'Uganda', true), false);
  assert.equal(eligible(firm(1), 'Uganda', false), false);
});

test('totals include quantity, delivery and tax', () => {
  assert.deepEqual(totals(quote([50]), [item(1)]), { goods: 100, delivery: 10, tax: 19.8, total: 129.8, covered: 1, asked: 1, differs: false });
});

test('only complete, unexpired, like-for-like quotes can be cheapest', () => {
  const items = [item(1), item(2)];
  const swapped = quote([1, 1]);
  swapped.lines[2].differs = true;
  const rows = compare([{ id: 1, quote: quote([50, 50]) }, { id: 2, quote: quote([40, null]) }, { id: 3, quote: quote([45, 45], { validUntil: '2020-01-01' }) }, { id: 4, quote: swapped }, { id: 5, quote: quote([48, 48], { days: 9 }) }], items, null, '2026-12-30');
  assert.deepEqual(rows.filter((r) => r.cheapest).map((r) => r.inviteId), [5]);
  assert.deepEqual(rows.filter((r) => r.fastest).map((r) => r.inviteId), [1]);
  const mixed = [{ id: 1, quote: quote([50]) }, { id: 2, quote: quote([100_000], { currency: 'UGX', delivery: 0 }) }];
  assert.equal(compare(mixed, [item(1)], null).some((r) => r.cheapest), false, 'no rate, no ranking');
  assert.equal(compare(mixed, [item(1)], 3700).find((r) => r.cheapest)!.inviteId, 2);
});

test('a quote is refused with a message the seller can act on', () => {
  const now = new Date('2026-12-30');
  const good = { currency: 'USD', lines: { 1: { price: '5' } }, delivery: '0', taxIncluded: true, days: '3', validUntil: '2027-01-10' };
  assert.equal(readQuote(good, [1], [item(1)], 'distributor', now).taxPct, 0);
  assert.throws(() => readQuote({ ...good, delivery: '' }, [1], [item(1)], 'distributor', now), /delivery/);
  assert.throws(() => readQuote({ ...good, lines: { 1: { price: '-1' } } }, [1], [item(1)], 'distributor', now), /price/);
  assert.throws(() => readQuote({ ...good, lines: { 1: { cannot: true } } }, [1], [item(1)], 'distributor', now), /cannot quote/);
  assert.throws(() => readQuote({ ...good, validUntil: '2026-02-30' }, [1], [item(1)], 'distributor', now), /valid/);
  assert.throws(() => readQuote({ ...good, lines: { 1: { price: 5, differs: true } } }, [1], [item(1)], 'distributor', now), /instead/);
});

test('a record hides percentages until three cases, and counts silence only after the deadline', () => {
  const invite = (id: number, repliedAt: string): Invite => ({ id, requestId: id, sentAt: '2026-12-01T08:00:00Z', repliedAt, quote: repliedAt ? quote([1]) : null, history: [] }) as unknown as Invite;
  const order = (deliveredOn: string): MarketOrder => ({ status: 'delivered', promisedOn: '2026-12-10', deliveredOn, condition: 'good' }) as MarketOrder;
  const answered = '2026-12-01T12:00:00Z';
  assert.equal(scoreFor([invite(1, answered)], [], () => '2026-12-04', '2026-12-30').answeredPct, null);
  const s = scoreFor([invite(1, answered), invite(2, answered), invite(3, answered), invite(4, '')], [order('2026-12-09'), order('2026-12-10'), order('2026-12-12')], () => '2026-12-04', '2026-12-30');
  assert.deepEqual([s.answeredPct, s.answerHours, s.onTimePct], [75, 4, 67]);
  assert.equal(scoreFor([invite(4, '')], [], () => '2027-01-04', '2026-12-30').asked, 0);
});

test('weekends do not count against a seller', () => {
  assert.equal(workingHours('2026-12-25T12:00:00Z', '2026-12-28T12:00:00Z'), 24); // Friday noon to Monday noon
});

test('price lists find their columns and need a price', () => {
  const { rows, skipped } = readPriceList([['Product code', 'Description', 'Unit price', 'Pack size'], ['M0273S', 'Taq', '$1,070.50', '500 U'], ['X', 'No price', '', '']], 'USD', '2026-12-30');
  assert.deepEqual([rows[0].sku, rows[0].productName, rows[0].price, rows[0].packSize, skipped], ['M0273S', 'Taq', 1070.5, '500 U', 1]);
  assert.throws(() => readPriceList([['a', 'b']], 'USD', ''), /first row/);
});
