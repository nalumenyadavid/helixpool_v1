/**
 * Runs the real server against a PostgreSQL database with only the version 1 tables, and walks each kind of order to delivery.
 * Needs SQL_HOST, SQL_USER, SQL_PASSWORD and SQL_DB_NAME for a TEST database. It changes data in it.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

const PORT = 3199;
const BASE = `http://localhost:${PORT}`;
/** Catches every email the app sends. */
const inbox: Array<{ to: string; subject: string; text: string; replyTo: string }> = [];
const post = createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { inbox.push(JSON.parse(b)); res.end('{}'); }); }).listen(PORT + 1);
const SETUP = 'one-time-setup-code-42';
const server = spawn(process.execPath, ['server.ts'], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'production', ADMIN_PASSCODE: SETUP, GEMINI_API_KEY: '', RESEND_API_KEY: '', EMAIL_WEBHOOK_URL: `http://localhost:${PORT + 1}/`, APP_URL: 'https://app.example' }, stdio: ['ignore', 'ignore', 'inherit'],
});

class Person {
  cookies = new Map<string, string>();
  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${BASE}/api${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split('=');
      this.cookies.set(k, v);
    }
    return { status: res.status, data: (await res.json()) as any, headers: res.headers };
  }
  async ok(method: string, path: string, body?: unknown) {
    const r = await this.send(method, path, body);
    assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.data)}`);
    return r.data;
  }
  async refused(status: number, method: string, path: string, body?: unknown) {
    const r = await this.send(method, path, body);
    assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.data)}`);
    return String(r.data.error);
  }
}

const run = Date.now().toString(36);
const receipt = (amountUsd: number, reference: string) => ({ amountUsd, reference, fileName: 'r.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1.4 test').toString('base64') });
const lab = (n: number) => ({ email: `lab${n}-${run}@example.org`, password: 'green river lamp 9', fullName: `Scientist ${n}`, businessName: `Lab ${n}`, institutionType: 'university', phone: `+25670000000${n}`, tin: '', acceptTerms: true });
const line = (productName: string, extra = {}) => ({ supplierName: 'New England Biolabs', productName, quantity: '1', unitPriceUsd: '50', endUse: 'research', ...extra });
const [a, b, owner, second, stranger] = Array.from({ length: 5 }, () => new Person());

before(async () => {
  for (let i = 0; i < 60; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('The server did not start.');
});
after(() => { server.kill(); post.close(); });

test('staff setup needs the code, works once, and needs a strong password', async () => {
  assert.equal((await stranger.ok('GET', '/admin/status')).needsSetup, true, 'use an empty database');
  await stranger.refused(401, 'GET', '/admin/pooling');
  await stranger.refused(401, 'POST', '/admin/setup', { setupCode: 'wrong', name: 'X', email: 'x@example.org', password: 'green river lamp 9' });
  const me = { setupCode: SETUP, name: 'Owner', email: 'owner@example.org' };
  await owner.refused(400, 'POST', '/admin/setup', { ...me, password: 'password1234' });
  await owner.ok('POST', '/admin/setup', { ...me, password: 'violet harbour stone 7' });
  await stranger.refused(409, 'POST', '/admin/setup', { ...me, email: 'y@example.org', password: 'violet harbour stone 7' });
});

test('a second member of staff must change the temporary password', async () => {
  const { temporaryPassword } = await owner.ok('POST', '/admin/team', { name: 'Second', email: 'second@example.org' });
  await second.ok('POST', '/admin/login', { email: 'second@example.org', password: temporaryPassword });
  await second.refused(403, 'GET', '/admin/pooling');
  await second.ok('POST', '/admin/password', { current: temporaryPassword, password: 'copper window field 3' });
  await second.ok('GET', '/admin/pooling');
  await second.refused(403, 'POST', '/admin/team', { name: 'Z', email: 'z@example.org' });
});

test('labs join, weak passwords and other sites are refused', async () => {
  await a.refused(400, 'POST', '/auth/register', { ...lab(1), password: 'password1' });
  await a.refused(400, 'POST', '/auth/register', { ...lab(1), acceptTerms: false });
  const joined = await a.ok('POST', '/auth/register', lab(1));
  assert.equal(joined.user.contactVerified, false);
  assert.equal('passwordHash' in joined.user, false);
  await b.ok('POST', '/auth/register', lab(2));
  const foreign = await a.send('PATCH', '/auth/profile', lab(1), { Origin: 'https://evil.example' });
  assert.equal(foreign.status, 403);
  await a.refused(401, 'GET', '/admin/pooling');
  assert.equal((await a.ok('GET', '/auth/me')).user.email, lab(1).email);
});

test('password guessing is stopped', async () => {
  const guesser = new Person();
  const seen: number[] = [];
  for (let i = 0; i < 10; i += 1) seen.push((await guesser.send('POST', '/auth/login', { email: lab(2).email, password: `guess ${i}` })).status);
  assert.equal(seen[0], 401);
  assert.equal(seen.at(-1), 429);
});

let poolId = 0;
test('visitors see the full price, and only labs can order', async () => {
  const e = await stranger.ok('POST', '/weekly-pools/estimate', { lines: [line('Taq polymerase 500 U')] });
  assert.equal(e.groups.length, 1);
  assert.equal(e.groups[0].now.feeUsd, 7);
  assert.ok(e.groups[0].now.vatUsd > 0);
  await stranger.refused(401, 'POST', '/weekly-pools/orders', { lines: [line('Taq polymerase 500 U')], deliveryCity: 'Kampala' });
  await a.refused(400, 'POST', '/weekly-pools/orders', { lines: [line('Taq polymerase 500 U', { endUse: 'unknown' })], deliveryCity: 'Kampala' });
  await a.ok('POST', '/weekly-pools/orders', { lines: [line('Taq polymerase 500 U'), line('dNTP mix 10 mM')], deliveryCity: 'Kampala' });
  await b.ok('POST', '/weekly-pools/orders', { lines: [line('T4 DNA ligase'), line('Odd thing', { supplierName: `Unknown Shop ${run}` })], deliveryCity: 'Mbarara' });
  const listing = await stranger.ok('GET', '/weekly-pools');
  assert.ok(!listing.suppliers.some((s: any) => s.name.startsWith('Unknown Shop')), 'a lab cannot add a public supplier');
  assert.ok(!JSON.stringify(listing).includes('Lab 1'), 'visitors never see who ordered');
  const mine = await a.ok('GET', '/weekly-pools/mine');
  poolId = mine.pools[0].id;
  assert.ok(!JSON.stringify(mine).includes('Lab 2'));
  const theirs = (await b.ok('GET', '/weekly-pools/mine')).pools.find((p: any) => p.id === poolId).items[0];
  await a.refused(404, 'DELETE', `/weekly-pools/items/${theirs.id}`);
});

const pool = () => owner.ok('GET', `/admin/pooling/pools/${poolId}`);
test('the supplier answers through a private link and staff use the prices', async () => {
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/close`);
  const old = (await owner.ok('POST', `/admin/pooling/pools/${poolId}/supplier-link`)).token;
  const { token } = await owner.ok('POST', `/admin/pooling/pools/${poolId}/supplier-link`);
  await stranger.refused(404, 'POST', '/weekly-pools/supplier-link', { token: old });
  const { order } = await stranger.ok('POST', '/weekly-pools/supplier-link', { token });
  assert.ok(!JSON.stringify(order).includes('@example.org'), 'no lab email reaches the supplier');
  const lines = Object.fromEntries(order.lines.map((l: any) => [l.id, { unitPriceUsd: '60', inStock: true, hsCode: '' }]));
  await stranger.refused(400, 'POST', '/weekly-pools/supplier-link/answer', { token, reply: { lines, freightUsd: '', readyDate: '2027-01-20' } });
  await stranger.ok('POST', '/weekly-pools/supplier-link/answer', { token, reply: { lines, freightUsd: '100', readyDate: '2027-01-20' } });
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/use-reply`);
  const p = await pool();
  assert.equal(p.freightQuoteUsd, 100);
  assert.ok(p.items.every((i: any) => i.priceConfirmed && i.unitPriceUsd === 60));
});

test('quotes wait for checks, settings, and bank details approved by a second person', async () => {
  const error = await owner.refused(409, 'POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'payment_due' });
  assert.match(error, /storage/);
  for (const i of (await pool()).items) await owner.ok('PATCH', `/admin/pooling/items/${i.id}`, { temperature: 'minus20', hazard: 'none', hsCode: '3507', dutyPct: 0, approve: true });
  await owner.ok('PATCH', `/admin/pooling/pools/${poolId}`, { localCostUsd: 30 });
  await owner.refused(400, 'PATCH', '/admin/pooling/settings', { config: { serviceFeeUsd: 50 } });
  await owner.ok('PATCH', '/admin/pooling/settings', { config: {
    company: { name: 'HelixPool Test', phone: '1', email: 'e@example.org' }, importer: { name: 'Importer Test', tin: '1000000000', address: 'Kampala' },
    forwarder: { name: 'F', address: 'Frankfurt' }, clearingAgent: { name: 'A', licenceNo: '1', licenceExpires: '2099-12-31' },
  } });
  await owner.ok('POST', '/admin/payment-details', { payee: 'importer', details: 'BANK ONE 111' });
  const [waiting] = (await owner.ok('GET', '/admin/payment-details')).accounts;
  await owner.refused(403, 'POST', `/admin/payment-details/${waiting.id}/approve`, { password: 'violet harbour stone 7' });
  await second.refused(401, 'POST', `/admin/payment-details/${waiting.id}/approve`, { password: 'not it' });
  await second.ok('POST', `/admin/payment-details/${waiting.id}/approve`, { password: 'copper window field 3' });
  assert.match((await pool()).blockers.join(' '), /email or phone/);
  for (const l of (await owner.ok('GET', '/admin/labs')).labs) await owner.ok('POST', `/admin/labs/${l.id}/confirm`);
  assert.deepEqual((await pool()).blockers, []);
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'payment_due' });
});

const mine = async (who: Person) => (await who.ok('GET', '/weekly-pools/mine')).pools.find((p: any) => p.id === poolId);
let priceA = 0;
test('a quote never changes, whatever other labs or the bank details do', async () => {
  const before = await mine(a);
  priceA = before.me.dueUsd;
  assert.match(before.me.quote.payTo, /BANK ONE/);
  await owner.ok('POST', '/admin/payment-details', { payee: 'importer', details: 'BANK TWO 222' });
  const next = (await owner.ok('GET', '/admin/payment-details')).accounts.find((x: any) => x.status === 'pending');
  await second.ok('POST', `/admin/payment-details/${next.id}/approve`, { password: 'copper window field 3' });
  await b.ok('POST', `/weekly-pools/${poolId}/decline`, { action: 'drop' });
  const later = await mine(a);
  assert.equal(later.me.dueUsd, priceA);
  assert.match(later.me.quote.payTo, /BANK ONE/);
  assert.ok((await pool()).shortfallUsd > 0, 'staff see the gap');
  await owner.refused(409, 'PATCH', `/admin/pooling/pools/${poolId}`, { freightQuoteUsd: 5 });
  await owner.refused(409, 'PATCH', `/admin/pooling/items/${later.items[0].id}`, { unitPriceUsd: 1 });
});

test('payments are checked against the bank and nothing is bought before they are in', async () => {
  await owner.refused(409, 'POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'paid' });
  await a.refused(400, 'POST', `/weekly-pools/${poolId}/receipts`, { ...receipt(priceA, 'REF-1'), contentBase64: Buffer.from('<html>').toString('base64') });
  await a.ok('POST', `/weekly-pools/${poolId}/receipts`, receipt(priceA, `REF-${run}`));
  await a.refused(409, 'POST', `/weekly-pools/${poolId}/receipts`, receipt(priceA, `ref ${run}`));
  await a.refused(409, 'POST', `/weekly-pools/${poolId}/decline`, { action: 'drop' });
  const [r] = (await pool()).members.find((m: any) => m.receipts.length).receipts;
  await owner.refused(400, 'POST', `/admin/pooling/receipts/${r.id}/decision`, { status: 'verified' });
  await owner.ok('POST', `/admin/pooling/receipts/${r.id}/decision`, { status: 'verified', seenInBank: true });
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'paid' });
  await owner.refused(409, 'POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'ordered' });
  await owner.ok('PATCH', `/admin/pooling/pools/${poolId}`, { supplierOrderRef: 'SO-1' });
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'ordered' });
});

test('customs steps are ticked before shipping and delivery, and problems get settled', async () => {
  await owner.ok('PATCH', `/admin/pooling/pools/${poolId}`, { trackingNumber: 'AWB1', carrier: 'DHL' });
  await owner.refused(409, 'POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'shipped' });
  await owner.ok('PATCH', `/admin/pooling/pools/${poolId}`, { clearing: (await pool()).steps.filter((s: any) => s.before === 'shipped').map((s: any) => s.id) });
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'shipped' });
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'arrived' });
  await owner.refused(409, 'POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'completed' });
  await owner.ok('PATCH', `/admin/pooling/pools/${poolId}`, { clearing: (await pool()).steps.map((s: any) => s.id) });
  await owner.ok('POST', `/admin/pooling/pools/${poolId}/advance`, { toStage: 'completed' });
  await a.ok('POST', `/weekly-pools/${poolId}/issues`, { kind: 'warm', details: 'Ice had melted' });
  const issue = (await pool()).members.flatMap((m: any) => m.issues)[0];
  await owner.ok('POST', `/admin/pooling/issues/${issue.id}/resolve`, { resolution: 'Refunded', refundUsd: 60 });
  assert.equal((await mine(a)).me.issues[0].status, 'resolved');
  const row = (await owner.ok('GET', '/admin/pooling')).pools.find((p: any) => p.id === poolId);
  assert.deepEqual([row.feesEarnedUsd, row.paidLabs], [7, 1]);
  assert.equal((await stranger.ok('POST', '/weekly-pools/track', { code: row.poolCode })).stage, 'completed');
});

// ---------------------------------------------------------------- quotes from distributors

const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const linkTo = (email: string, kind = 'quote') => inbox.filter((m) => m.to === email && m.text.includes(`#/${kind}/`)).at(-1)!.text.match(new RegExp(`#/${kind}/(\\S+)`))![1];
const seller = new Person();
const upload = { fileName: 'log.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1.4 a small temperature record').toString('base64') };
const need = (extra = {}) => ({ productName: 'Taq polymerase 500 U', brand: 'NEB', sku: 'M0273S', packSize: '500 U', quantity: 2, temperature: 'minus20', endUse: 'research', knownPriceUsd: 61.5, ...extra });
const firms = [1, 2].map((n) => ({ name: `Firm ${n} ${run}`, email: `firm${n}-${run}@example.org` }));
const firmIds: number[] = [];

test('a distributor signs up, and gets requests only after staff check the proof', async () => {
  const form = { ...firms[0], city: 'Kampala', phone: '+256700111222', countries: ['Uganda'], agree: true, promiseOk: true, promiseBy: 'Grace', brands: [{ brand: 'New England Biolabs', proof: 'https://example.org/partners' }] };
  await seller.refused(400, 'POST', '/market/partner/join', { ...form, agree: false });
  await seller.refused(400, 'POST', '/market/partner/join', { ...form, promiseOk: false });
  await seller.refused(400, 'POST', '/market/partner/join', { ...form, brands: [{ brand: 'NEB', proof: 'x', expiresOn: '2020-01-01' }] });
  await seller.refused(400, 'POST', '/market/partner/join', { ...form, brands: [{ brand: 'NEB', proof: '' }] });
  await seller.refused(400, 'POST', '/market/partner/join', { ...form, website: 'javascript:alert(1)' });
  await seller.ok('POST', '/market/partner/join', form);
  await seller.refused(409, 'POST', '/market/partner/join', form);
  await seller.ok('POST', '/market/partner/join', { ...form, ...firms[1], phone: '+256700111223' });
  assert.equal((await stranger.ok('POST', '/market/plan', { items: [need()] })).options.length, 0);
  await stranger.refused(401, 'GET', '/admin/market');
  const all = (await owner.ok('GET', '/admin/market')).distributors;
  assert.ok(all.some((d: any) => d.status === 'to_contact'), 'starter companies are there to contact, not live');
  for (const f of firms) {
    const d = all.find((x: any) => x.name === f.name);
    firmIds.push(d.id);
    await owner.refused(409, 'POST', `/admin/market/distributors/${d.id}/status`, { status: 'approved' });
    await owner.ok('POST', `/admin/market/brands/${d.brands[0].id}`, { checked: true });
    await owner.ok('POST', `/admin/market/distributors/${d.id}/status`, { status: 'approved' });
  }
  const plan = await stranger.ok('POST', '/market/plan', { items: [need(), need({ productName: 'Tips', brand: 'Nobody', sku: '' })] });
  assert.deepEqual(plan.options.map((o: any) => o.itemIds), [[1], [1]]);
  assert.deepEqual(plan.unmatched, [2]);
  assert.ok(!JSON.stringify(plan).includes(firms[0].email), 'visitors do not see distributor emails');
});

test('price lists are saved and searched, and a wildcard is only text', async () => {
  await seller.ok('POST', '/market/partner/link', { email: firms[0].email });
  await seller.ok('POST', '/market/partner/link', { email: 'nobody@example.org' });
  for (let i = 0; i < 20 && !inbox.some((m) => m.to === firms[0].email); i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.ok(!inbox.some((m) => m.to === 'nobody@example.org'));
  const token = linkTo(firms[0].email, 'partner');
  await seller.refused(400, 'POST', '/market/partner/prices', { token, currency: 'USD', cells: [['a', 'b'], ['x', '1']] });
  const saved = await seller.ok('POST', '/market/partner/prices', { token, currency: 'USD', cells: [['Product', 'Cat no', 'Brand', 'Pack size', 'Unit price'], ['Taq DNA polymerase', 'M0273S', 'NEB', '500 U', '$70.00'], ['No price', '', '', '', '']] });
  assert.deepEqual(saved, { saved: 1, skipped: 1 });
  const { results } = await stranger.ok('POST', '/market/prices/search', { query: 'taq m0273' });
  assert.deepEqual([results.length, results[0].price, results[0].from], [1, '$70.00', firms[0].name]);
  assert.equal((await stranger.ok('POST', '/market/prices/search', { query: '%%%% ____' })).results.length, 0);
  await seller.refused(404, 'POST', '/market/partner/open', { token: token.replace(/.$/, (c: string) => (c === 'A' ? 'B' : 'A')) });
});

test('the marketplace shows checked prices only, and any-maker items reach who makes or lists them', async () => {
  const shelf = async () => (await stranger.ok('POST', '/market/shelf', { country: 'Uganda' })).items;
  const taq = (await shelf()).find((i: any) => i.name === 'Taq DNA polymerase');
  assert.deepEqual(taq.offers.map((o: any) => [o.price, o.from]), [['$70.00', firms[0].name]]);
  const pick = { productName: taq.name, packSize: '500 U', quantity: 1, alternativesOk: true, catalogueId: taq.id };
  assert.equal((await stranger.ok('POST', '/market/plan', { items: [pick] })).options.length, 2);
  assert.equal((await stranger.ok('POST', '/market/plan', { items: [{ ...pick, alternativesOk: false }] })).options.length, 0);
  await stranger.refused(401, 'POST', '/admin/market/shelf', { name: 'x' });
  const item = { name: `Cuvettes ${run}`, group: 'Plastics and consumables', packs: '100 pcs, 500 pcs', makers: 'Sarstedt' };
  await owner.ok('POST', '/admin/market/shelf', item);
  await owner.refused(409, 'POST', '/admin/market/shelf', item);
  assert.ok((await shelf()).some((i: any) => i.name === item.name && i.packs.length === 2));
  await owner.ok('POST', '/admin/market/shelf/hide', { id: 'agarose-molecular-biology-grade' });
  assert.ok(!(await shelf()).some((i: any) => i.name.startsWith('Agarose')));
  await owner.ok('POST', `/admin/market/shelf/${(await owner.ok('GET', '/admin/market/shelf')).hidden[0].id}/show`);
  assert.ok((await shelf()).some((i: any) => i.name.startsWith('Agarose')));
});

let requestId = 0;
const own = async (who: Person) => (await who.ok('GET', '/market/requests')).requests.find((r: any) => r.id === requestId);
const offer = (price: string, extra = {}) => ({ currency: 'USD', lines: { 1: { price } }, delivery: '10', taxPct: '18', days: '7', validUntil: plusDays(14), ...extra });
test('one list reaches both firms by email, and each answers through its own link', async () => {
  const ask = { items: [need()], country: 'Uganda', city: 'Kampala', distributorIds: firmIds, reviewed: true, replyBy: plusDays(3) };
  await stranger.refused(401, 'POST', '/market/requests', ask);
  await a.refused(400, 'POST', '/market/requests', { ...ask, reviewed: false });
  await a.refused(400, 'POST', '/market/requests', { ...ask, items: [need({ endUse: 'unknown' })] });
  await a.refused(400, 'POST', '/market/requests', { ...ask, items: [need({ brand: '', sku: '' })] });
  const sent = await a.ok('POST', '/market/requests', ask);
  requestId = sent.id;
  const mail = inbox.filter((m) => firms.some((f) => f.email === m.to) && m.subject.includes(sent.code));
  assert.equal(mail.length, 2);
  assert.equal(mail[0].replyTo, lab(1).email);
  assert.ok(mail[0].text.includes('https://app.example/#/quote/'));
  assert.ok(!mail[0].text.includes('61.5'), 'the price the lab saw stays private');
  const [one, two] = firms.map((f) => linkTo(f.email));
  await seller.refused(404, 'POST', '/market/seller/open', { token: `${one.split('.')[0]}.1.${'x'.repeat(32)}` });
  const view = await seller.ok('POST', '/market/seller/open', { token: one });
  assert.ok(!JSON.stringify(view).includes('61.5'));
  await seller.refused(400, 'POST', '/market/seller/quote', { token: one, quote: offer('') });
  await seller.refused(400, 'POST', '/market/seller/quote', { token: one, quote: offer('50', { validUntil: '2020-01-01' }) });
  await seller.ok('POST', '/market/seller/quote', { token: one, quote: offer('50') });
  await seller.ok('POST', '/market/seller/quote', { token: two, quote: offer('45') });
  assert.ok(!JSON.stringify(await seller.ok('POST', '/market/seller/open', { token: one })).includes('45'), 'sellers never see each other');
  const mine = await own(a);
  assert.deepEqual(mine.rows.map((r: any) => [r.total, r.cheapest]), [[118, true], [129.8, false]]);
  assert.ok(inbox.some((m) => m.to === lab(1).email && m.text.includes('$118.00')));
  assert.equal(await own(b), undefined);
  await b.refused(404, 'POST', `/market/requests/${requestId}/orders`, {});
});

test('an order runs from the seller accepting it to a settled problem', async () => {
  const r = await own(a);
  const invite = r.invites.find((i: any) => i.id === r.rows[0].inviteId);
  const order = { inviteId: invite.id, itemIds: [1], quoteAt: invite.quote.at, viaOffice: true };
  await a.refused(409, 'POST', `/market/requests/${requestId}/orders`, { ...order, quoteAt: 'old' });
  const placed = await a.ok('POST', `/market/requests/${requestId}/orders`, order);
  await a.refused(409, 'POST', `/market/requests/${requestId}/orders`, order);
  const [one, two] = firms.map((f) => linkTo(f.email));
  await seller.refused(404, 'POST', '/market/seller/order', { token: two, orderId: placed.id, action: 'accept', promisedOn: plusDays(5) });
  await a.refused(400, 'POST', `/market/orders/${placed.id}`, { action: 'send' });
  await a.ok('POST', `/market/orders/${placed.id}`, { action: 'send', poNumber: 'LPO-7' });
  assert.ok(inbox.at(-1)!.text.includes('LPO-7'));
  await seller.refused(404, 'POST', '/market/seller/order', { token: one, orderId: placed.id, action: 'accept', promisedOn: plusDays(5) });
  await seller.refused(409, 'POST', '/market/seller/quote', { token: two, quote: offer('99') });
  await b.refused(404, 'POST', `/market/orders/${placed.id}`, { action: 'cancel' });
  await seller.ok('POST', '/market/seller/order', { token: two, orderId: placed.id, action: 'accept', promisedOn: plusDays(5) });
  await a.refused(409, 'POST', `/market/orders/${placed.id}`, { action: 'cancel' });
  await seller.ok('POST', '/market/seller/order', { token: two, orderId: placed.id, action: 'dispatch', tracking: 'Rider 4', batches: { 1: { lot: 'L1', expires: plusDays(200) } }, coldMethod: 'Dry ice', packedC: '-70', record: upload });
  await a.refused(400, 'POST', `/market/orders/${placed.id}`, { action: 'delivered', condition: 'warm' });
  await a.refused(400, 'POST', `/market/orders/${placed.id}`, { action: 'delivered', condition: 'warm', problem: 'Ice had melted' });
  await a.refused(400, 'POST', `/market/orders/${placed.id}`, { action: 'delivered', condition: 'warm', problem: 'x', wants: 'refund', photo: { ...upload, contentBase64: Buffer.from('<html>').toString('base64') } });
  await a.ok('POST', `/market/orders/${placed.id}`, { action: 'delivered', condition: 'warm', problem: 'Ice had melted', wants: 'replace', arrivedC: '4', photo: upload });
  const got = (await own(a)).orders[0];
  assert.deepEqual([got.files.length, got.cold.packedC, got.cold.arrivedC, got.claim.wants, got.quote.promise.by], [2, -70, 4, 'replace', 'Grace']);
  const file = got.files[0].id;
  assert.equal((await a.ok('GET', `/market/files/${file}`)).contentBase64, upload.contentBase64);
  await b.refused(404, 'GET', `/market/files/${file}`);
  await stranger.refused(401, 'GET', `/market/files/${file}`);
  await seller.refused(404, 'POST', '/market/seller/file', { token: one, fileId: file });
  await seller.ok('POST', '/market/seller/file', { token: two, fileId: file });
  const portal = await seller.ok('POST', '/market/partner/open', { token: (await owner.ok('POST', `/admin/market/distributors/${firmIds[1]}/link`, {})).url.split('#/partner/')[1] });
  assert.equal(portal.requests[0].orders[0].problem, 'Ice had melted');
  assert.ok((await owner.ok('GET', '/admin/market')).requests[0].todo.includes('Problem to settle'));
  await seller.ok('POST', '/market/seller/order', { token: two, orderId: placed.id, action: 'reply', plan: 'replace', planOn: plusDays(1), reply: 'New vial tomorrow' });
  await a.refused(400, 'POST', `/market/orders/${placed.id}`, { action: 'settled' });
  await a.ok('POST', `/market/orders/${placed.id}`, { action: 'settled', outcome: 'replaced' });
  assert.equal((await own(a)).orders[0].problemSettled, true);

  // The same thing again, with one press, and only once until the seller answers.
  await b.refused(404, 'POST', `/market/orders/${placed.id}/again`, { action: 'order' });
  await a.ok('POST', `/market/orders/${placed.id}/reminder`, { lastsDays: 90 });
  await b.refused(404, 'POST', `/market/orders/${placed.id}/reminder`, { lastsDays: 90 });
  const twice = await Promise.all([1, 2].map(() => a.send('POST', `/market/orders/${placed.id}/again`, { action: 'order' })));
  assert.deepEqual(twice.map((t) => t.status).sort(), [200, 409]);
  const after = await a.ok('GET', '/market/requests');
  const repeat = after.requests.find((r: any) => r.id === requestId).orders.at(-1);
  assert.deepEqual([repeat.repeatOf, repeat.status, after.reminders[0].orderId], [placed.id, 'placed', repeat.id]);
});

test('letters are kept for signed-in labs, and a renewal replaces the old proof only once checked', async () => {
  const token = (await owner.ok('POST', `/admin/market/distributors/${firmIds[1]}/link`, {})).url.split('#/partner/')[1];
  await seller.refused(400, 'POST', '/market/partner/brand', { token, brand: 'NEB', proof: 'New letter', letter: { ...upload, mimeType: 'text/html' } });
  await seller.ok('POST', '/market/partner/brand', { token, brand: 'NEB', proof: 'New letter', expiresOn: plusDays(300), letter: upload });
  const brands = async () => (await owner.ok('GET', '/admin/market')).distributors.find((d: any) => d.id === firmIds[1]).brands;
  const [old, fresh] = (await brands()).sort((x: any, y: any) => x.id - y.id);
  assert.deepEqual([old.live, fresh.live], [true, false]);
  await a.refused(404, 'GET', `/market/files/${fresh.fileId}`);
  await owner.ok('GET', `/admin/market/files/${fresh.fileId}`);
  await owner.ok('POST', `/admin/market/brands/${fresh.id}`, { checked: true });
  assert.deepEqual((await brands()).map((x: any) => x.id), [fresh.id]);
  await a.ok('GET', `/market/files/${fresh.fileId}`);
  await stranger.refused(401, 'GET', `/market/files/${fresh.fileId}`);
  await owner.ok('POST', `/admin/market/brands/${fresh.id}`, { remove: true });
  await owner.refused(404, 'GET', `/admin/market/files/${fresh.fileId}`);
  await owner.ok('POST', `/admin/market/distributors/${firmIds[1]}/brands`, { brand: 'NEB', proof: 'Letter' });
  await owner.ok('POST', `/admin/market/brands/${(await brands())[0].id}`, { checked: true });
});

test('two people ordering the same item at once make one order', async () => {
  await a.ok('POST', '/market/requests', { items: [need()], city: 'Kampala', distributorIds: [firmIds[0]], reviewed: true });
  requestId = (await a.ok('GET', '/market/requests')).requests[0].id;
  await seller.ok('POST', '/market/seller/quote', { token: linkTo(firms[0].email), quote: offer('50') });
  const [i] = (await own(a)).invites;
  const tries = await Promise.all([1, 2, 3].map(() => a.send('POST', `/market/requests/${requestId}/orders`, { inviteId: i.id, itemIds: [1], quoteAt: i.quote.at })));
  assert.deepEqual(tries.map((t) => t.status).sort(), [200, 409, 409]);
});

test('a new link stops the old one, and a paused firm gets nothing new', async () => {
  const old = (await owner.ok('POST', `/admin/market/distributors/${firmIds[0]}/link`, {})).url.split('#/partner/')[1];
  await owner.ok('POST', `/admin/market/distributors/${firmIds[0]}/link`, { renew: true });
  await seller.refused(404, 'POST', '/market/partner/open', { token: old });
  await owner.ok('POST', `/admin/market/distributors/${firmIds[0]}/status`, { status: 'paused' });
  assert.equal((await stranger.ok('POST', '/market/plan', { items: [need()] })).options.length, 1);
});

test('sequences reach the maker through a request and through the weekly pool, and nobody else', async () => {
  const F = 'ATGTCACTGTATCGCCGTCTA';
  const seq = { kind: 'primer', fields: { scale: '25 nmol', purity: 'Desalted', supplied: 'Dry' }, seqs: [{ name: 'KPC-F', seq: F }], hidden: true };
  const before = inbox.length;
  const { id } = await b.ok('POST', '/market/requests', { items: [need({ productName: 'Custom DNA primers', packSize: '', sku: '', seq })], country: 'Uganda', city: 'Mbarara', distributorIds: firmIds, reviewed: true, allowMore: true });
  const kept = (await b.ok('GET', '/market/requests')).requests.find((r: any) => r.id === id);
  assert.equal(kept.items[0].seq.seqs[0].seq, F);
  assert.ok(!JSON.stringify(inbox.slice(before)).includes(F));
  await a.refused(404, 'POST', `/market/requests/${id}/sequences`, { hidden: false });
  await b.ok('POST', `/market/requests/${id}/sequences`, { hidden: false });
  assert.ok(!JSON.stringify(await owner.ok('GET', '/admin/market')).includes(F));

  const idt = (extra = {}) => line('Custom DNA primers', { supplierName: 'Integrated DNA Technologies', note: 'Call me first', seq: { ...seq, ...extra } });
  assert.match(await b.refused(400, 'POST', '/weekly-pools/orders', { lines: [idt({ fields: {} })], deliveryCity: 'Mbarara' }), /still needs/);
  await b.ok('POST', '/weekly-pools/orders', { lines: [idt({ seqs: Array.from({ length: 60 }, (_, n) => ({ name: `P${n}`, seq: F })) })], deliveryCity: 'Mbarara' });
  const mine = (await b.ok('GET', '/weekly-pools/mine')).pools.find((p: any) => p.items.some((i: any) => i.note.includes(F)));
  assert.ok(!JSON.stringify(await a.ok('GET', '/weekly-pools/mine')).includes(F));
  assert.ok(!JSON.stringify(await stranger.ok('GET', '/weekly-pools')).includes(F));
  await owner.ok('POST', `/admin/pooling/pools/${mine.id}/close`);
  const { token } = await owner.ok('POST', `/admin/pooling/pools/${mine.id}/supplier-link`);
  const { order } = await stranger.ok('POST', '/weekly-pools/supplier-link', { token });
  assert.equal(order.lines[0].details.split(F).length - 1, 60);
  assert.ok(!JSON.stringify(order).includes('Call me first'), 'the note for our team stays with us');
});

test('a plasmid waits for the institution’s papers, in a request and in the weekly pool', async () => {
  await owner.ok('GET', '/admin/market');
  const letter = { fileName: 'a.pdf', mimeType: 'application/pdf', contentBase64: 'JVBERi0xLjQgc2FtcGxlIGFwcHJvdmFsIGxldHRlciBmb3IgdGhlIEhlbGl4UG9vbCBkZW1vLgolJUVPRgo=' };
  const plasmid = need({ productName: 'Plasmid pUC19, 10 ug', packSize: '10 ug' });
  const ask = { items: [plasmid], country: 'Uganda', city: 'Kampala', distributorIds: firmIds, reviewed: true, replyBy: plusDays(3) };
  assert.match(await a.refused(403, 'POST', '/market/requests', ask), /approved institutions/);
  assert.match(await a.refused(403, 'POST', '/weekly-pools/orders', { lines: [line('Plasmid pUC19, 10 ug')], deliveryCity: 'Kampala' }), /approved institutions/);

  await a.refused(400, 'POST', '/market/approvals', { kind: 'biosafety', person: 'Dr A', role: 'Officer', authority: 'UNCST', reference: 'B/9' });
  await a.ok('POST', '/market/approvals', { kind: 'biosafety', person: 'Dr A', role: 'Officer', authority: 'UNCST', reference: 'B/9', expiresOn: plusDays(300), letter });
  assert.deepEqual((await a.ok('GET', '/market/approvals')).live, []);
  const waiting = (await owner.ok('GET', '/admin/market')).approvals.find((x: any) => x.reference === 'B/9');
  assert.equal(waiting.holder, 'lab');
  await owner.ok('POST', `/admin/market/approvals/${waiting.id}`, { action: 'approved', expiresOn: plusDays(300), note: 'Seen the certificate.' });
  assert.deepEqual((await a.ok('GET', '/market/approvals')).live, ['biosafety']);
  assert.ok((await a.ok('GET', `/market/files/${waiting.fileId}`)).contentBase64.startsWith('JVBER'));
  await b.refused(404, 'GET', `/market/files/${waiting.fileId}`);

  // No seller holds it yet, so nobody is offered and the request waits for our team to find one.
  const plan = await a.ok('POST', '/market/plan', { items: [plasmid], country: 'Uganda' });
  assert.equal(plan.items[0].control.kinds.join(), 'biosafety');
  assert.deepEqual(plan.options, []);
  const sent = await a.ok('POST', '/market/requests', { ...ask, distributorIds: [], allowMore: true });
  assert.equal(sent.held, '');
  await a.ok('POST', '/weekly-pools/orders', { lines: [line('Plasmid pUC19, 10 ug')], deliveryCity: 'Kampala' });

  // An item that names a toxin is held until staff read it.
  const risky = await a.ok('POST', '/market/requests', { ...ask, items: [need({ productName: 'Plasmid carrying a toxin gene', packSize: '10 ug' })], distributorIds: [], allowMore: true });
  assert.match(risky.held, /looks at it/);
  const held = (await owner.ok('GET', '/admin/market')).requests.find((r: any) => r.id === risky.id);
  assert.ok(held.todo.some((t: string) => t.startsWith('Held')));
  await owner.ok('POST', `/admin/market/requests/${risky.id}/clear`, { action: 'send' });
  assert.equal((await a.ok('GET', '/market/requests')).requests.find((r: any) => r.id === risky.id).heldReason, '');
});

test('staff changes are logged without passwords or files', async () => {
  const { log } = await owner.ok('GET', '/admin/team');
  assert.ok(log.length > 10);
  assert.ok(log.some((l: any) => l.staffName === 'Second' && l.action.includes('payment-details')));
  assert.ok(!JSON.stringify(log).includes('copper window'));
});

test('pages carry security headers and signing out works', async () => {
  const page = await fetch(BASE);
  assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  assert.equal(page.headers.get('x-powered-by'), null);
  await a.ok('POST', '/auth/logout', {});
  await a.refused(401, 'GET', '/weekly-pools/mine');
});
