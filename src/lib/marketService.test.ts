/** The parts that depend on time: chasing, promises that end, reminders and the first fee. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from './business.ts';
import { createMarket, type MarketUser, type Store } from './marketService.ts';
import { addWorkingDays, readUpload } from './trust.ts';

const user: MarketUser = { id: 1, fullName: 'Dr Lab', businessName: 'Lab', institutionType: '', email: 'lab@x.test', phone: '', contactVerified: true };
/** A market in memory, starting on Monday 4 January 2027 at 08:00. */
async function setup(patch: Partial<typeof DEFAULT_CONFIG> = {}) {
  let t = Date.parse('2027-01-04T08:00:00Z');
  let next = 1;
  const data: Record<string, any[]> = {};
  const rows = (n: string) => (data[n] ??= []);
  const fits = (r: any, w: any = {}) => Object.entries(w).every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v));
  const store = {
    find: async (n: string, w?: any) => structuredClone(rows(n).filter((r) => fits(r, w))),
    add: async (n: string, more: any[]) => { const made = more.map((r) => ({ ...structuredClone(r), id: (next += 1) })); rows(n).push(...made); return structuredClone(made); },
    set: async (n: string, id: number, p: any) => { Object.assign(rows(n).find((r) => r.id === id), structuredClone(p)); },
    remove: async (n: string, w: any) => { data[n] = rows(n).filter((r) => !fits(r, w)); },
    searchPrices: async () => [], alone: async (_k: string, fn: any) => fn(store),
  } as unknown as Store;
  const mail: Array<{ to: string; subject: string; body: string }> = [];
  const config = { ...DEFAULT_CONFIG, ...patch };
  const m = createMarket({
    store, fail: (_s, message) => { throw new Error(message); }, sign: (x) => `sig${Buffer.from(x).toString('hex').padEnd(24, '0')}`, send: async (to, msg) => { mail.push({ to: to.email, subject: msg.subject, body: msg.body }); return 'email'; },
    verified: async () => true, suppliers: async () => [], config: async () => config, appUrl: 'https://x.test', now: () => new Date(t),
  });
  const firms: number[] = [];
  for (const n of [1, 2, 3]) {
    await m.join({ name: `Firm ${n}`, email: `f${n}@x.test`, phone: '+256700111222', contactName: 'Grace', countries: ['Uganda'], agree: true, promiseOk: true, promiseBy: 'Grace', brands: [{ brand: 'NEB', proof: 'Letter', expiresOn: n === 3 ? '2027-03-01' : '' }] });
    const d = (await m.overview()).distributors.find((x) => x.name === `Firm ${n}`)!;
    await m.checkBrand(d.brands[0].id, { checked: true });
    await m.setStatus(d.id, 'approved');
    firms.push(d.id);
  }
  mail.length = 0;
  const item = { productName: 'Taq', brand: 'NEB', sku: 'M0273S', packSize: '500 U', quantity: 1, temperature: 'minus20', endUse: 'research' };
  const link = (email: string) => mail.filter((x) => x.to === email && x.body.includes('#/quote/')).at(-1)!.body.match(/#\/quote\/(\S+)/)![1];
  const ask = (ids: number[], extra = {}) => m.createRequest(user, { items: [item], city: 'Kampala', distributorIds: ids, reviewed: true, allowMore: true, ...extra });
  const offer = { currency: 'USD', lines: { 1: { price: 50 } }, delivery: 0, taxIncluded: true, days: 3, validUntil: '2027-02-28' };
  const buy = async () => {
    const { id } = await ask([firms[0]]);
    const token = link('f1@x.test');
    await m.answerInvite(token, offer);
    const r = (await m.listMine(user)).requests.find((x) => x.id === id)!;
    const o = await m.placeOrder(user, id, { inviteId: r.invites[0].id, itemIds: [1], quoteAt: r.invites[0].quote!.at });
    return { id: o.id, token };
  };
  const deliver = async (id: number, token: string, body: object = { condition: 'good' }) => {
    await m.sellerOrder(token, id, { action: 'accept', promisedOn: new Date(t).toISOString().slice(0, 10) });
    await m.sellerOrder(token, id, { action: 'dispatch', batches: { 1: { lot: 'L1', expires: '2028-01-01' } }, coldMethod: 'Dry ice' });
    await m.labOrder(user, id, { action: 'delivered', ...body });
  };
  const order = async (id: number) => (await m.listMine(user)).requests.flatMap((r) => r.orders).find((o) => o.id === id)!;
  return { m, mail, firms, ask, link, offer, buy, deliver, order, later: (hours: number) => { t += hours * 3_600_000; }, sent: () => mail.splice(0) };
}

test('working days skip the weekend', () => {
  assert.equal(addWorkingDays('2027-01-08', 2), '2027-01-12'); // Friday to Tuesday
  assert.equal(addWorkingDays('2027-01-09', 1), '2027-01-11');
});

test('a silent seller is reminded twice, then other checked sellers are asked once', async () => {
  const s = await setup();
  await s.ask([s.firms[0]]);
  s.sent();
  await s.m.tick();
  assert.equal(s.sent().length, 0);
  s.later(20); await s.m.tick(); await s.m.tick();
  assert.deepEqual(s.sent().map((x) => [x.to, x.subject.startsWith('Reminder')]), [['f1@x.test', true]]);
  s.later(20); await s.m.tick();
  assert.equal(s.sent().length, 1);
  s.later(8); await s.m.tick(); await s.m.tick();
  assert.deepEqual(s.sent().map((x) => x.to).sort(), ['f2@x.test', 'f3@x.test', 'lab@x.test']);
  assert.match((await s.m.overview()).requests[0].todo.join(), /No quote after 48 hours/);
});

test('nobody else is asked without the lab’s leave, or when two quotes are in', async () => {
  const s = await setup();
  await s.ask([s.firms[0]], { allowMore: false });
  await s.ask([s.firms[0], s.firms[1]]);
  for (const f of ['f1@x.test', 'f2@x.test']) await s.m.answerInvite(s.link(f), s.offer);
  s.sent(); s.later(48); await s.m.tick();
  assert.ok(!s.sent().some((x) => x.to === 'f3@x.test'));
});

test('proof that ended stops counting, after one warning', async () => {
  const s = await setup();
  const names = async () => (await s.m.plan({ items: [{ productName: 'Taq', brand: 'NEB', sku: 'x', quantity: 1 }] })).options.map((o) => o.name);
  assert.equal((await names()).length, 3);
  s.later(24 * 30); await s.m.tick(); await s.m.tick();
  assert.deepEqual(s.sent().map((x) => x.to), ['f3@x.test']);
  s.later(24 * 27);
  assert.deepEqual(await names(), ['Firm 1', 'Firm 2']);
});

test('the promise is kept with the order, and a late seller is chased', async () => {
  const s = await setup();
  const o = await s.buy();
  await assert.rejects(s.m.sellerOrder(o.token, o.id, { action: 'dispatch' }));
  await s.m.sellerOrder(o.token, o.id, { action: 'accept', promisedOn: '2027-01-04' });
  await assert.rejects(s.m.sellerOrder(o.token, o.id, { action: 'dispatch', coldMethod: 'Ice' }), /batch number/);
  await assert.rejects(s.m.sellerOrder(o.token, o.id, { action: 'dispatch', coldMethod: 'Ice', batches: { 1: { lot: 'L', expires: '2026-12-01' } } }), /expired/);
  await s.m.sellerOrder(o.token, o.id, { action: 'dispatch', coldMethod: 'Ice', batches: { 1: { lot: 'L' } } });
  await s.m.labOrder(user, o.id, { action: 'delivered', condition: 'good' });
  assert.equal((await s.order(o.id)).reportBy, '2027-01-07');
  s.later(48);
  await s.m.labOrder(user, o.id, { action: 'problem', condition: 'wrong', problem: 'Wrong enzyme', wants: 'refund' });
  const claim = (await s.order(o.id)).claim!;
  assert.deepEqual([claim.answerBy, claim.fixBy, claim.late], ['2027-01-08', '2027-01-20', false]);
  s.sent(); s.later(72); await s.m.tick(); await s.m.tick();
  assert.deepEqual(s.sent().map((x) => x.to), ['f1@x.test']);
  s.later(24 * 12); await s.m.tick(); await s.m.tick();
  assert.deepEqual(s.sent().map((x) => x.to), ['f1@x.test', 'lab@x.test']);
  assert.match((await s.m.overview()).requests[0].todo.join(), /Promise broken/);
  await s.m.labOrder(user, o.id, { action: 'settled', outcome: 'refunded' });
  assert.equal((await s.order(o.id)).claim!.outcome, 'refunded');
});

test('a problem cannot be reported after the last day', async () => {
  const s = await setup();
  const o = await s.buy();
  await s.deliver(o.id, o.token);
  s.later(24 * 4);
  await assert.rejects(s.m.labOrder(user, o.id, { action: 'problem', condition: 'wrong', problem: 'x', wants: 'refund' }), /last day/);
});

test('a seller without the current promise must accept it to quote, and a typed-in quote has none', async () => {
  const s = await setup();
  const { id } = await s.m.saveDistributor(null, { name: 'Paper Firm', email: 'p@x.test', countries: ['Uganda'] });
  await s.m.saveDistributor(id, { name: 'Paper Firm', email: 'p@x.test', countries: ['Uganda'], agreedOn: '2027-01-04' });
  await s.m.staffBrand(id, { brand: 'NEB', proof: 'Letter' });
  const brand = (await s.m.overview()).distributors.find((d) => d.id === id)!.brands[0];
  await s.m.checkBrand(brand.id, { checked: true });
  await assert.rejects(s.m.setStatus(id, 'approved'), /promise/);
  await s.m.saveDistributor(id, { name: 'Paper Firm', email: 'p@x.test', countries: ['Uganda'], agreedOn: '2027-01-04', promiseBy: 'Paul' });
  await s.m.setStatus(id, 'approved');
  const d = (await s.m.overview()).distributors.find((x) => x.id === id)!;
  assert.deepEqual([d.promise!.how, d.promise!.by], ['paper', 'Paul']);
});

test('one press repeats an order at the same price, or asks for quotes once the price expired, and the reminder follows', async () => {
  const s = await setup();
  const o = await s.buy();
  await assert.rejects(s.m.reorder(user, o.id, { action: 'order' }), /accepted/);
  await s.deliver(o.id, o.token);
  await s.m.setReminder(user, o.id, { lastsDays: 30 });
  const [first] = (await s.m.listMine(user)).reminders;
  assert.deepEqual([first.runsOutOn, first.remindOn], ['2027-02-03', '2027-01-24']);
  s.sent(); s.later(24 * 20); await s.m.tick(); await s.m.tick();
  assert.deepEqual(s.sent().map((x) => [x.to, x.subject]), [['lab@x.test', 'Time to order again: Taq']]);
  const again = await s.m.reorder(user, o.id, { action: 'order' });
  await assert.rejects(s.m.reorder(user, o.id, { action: 'order' }), /already ordered/);
  const [moved] = (await s.m.listMine(user)).reminders;
  assert.deepEqual([moved.orderId, moved.runsOutOn, moved.due], [again.id, '2027-03-05', false]);
  await s.deliver(again.id, o.token);
  s.later(24 * 40);
  assert.equal((await s.order(again.id)).again, 'ask');
  await assert.rejects(s.m.reorder(user, again.id, { action: 'order' }), /expired/);
  assert.equal((await s.m.reorder(user, again.id, { action: 'ask' })).kind, 'ask');
  await assert.rejects(s.m.reorder(user, again.id, { action: 'ask' }), /already asked/);
});

test('a distributor pays nothing until its orders are won, then gets 30 days of notice', async () => {
  const s = await setup({ partnerFeeUsd: 20, freeOrders: 2 });
  const firm = async () => (await s.m.overview()).distributors.find((d) => d.id === s.firms[0])!;
  for (const n of [1, 2]) {
    assert.deepEqual([(await firm()).plan.state, (await firm()).plan.left], ['free', 3 - n]);
    const o = await s.buy();
    await s.deliver(o.id, o.token);
  }
  s.sent(); await s.m.tick(); await s.m.tick();
  assert.equal(s.sent().filter((x) => /won 2 orders/.test(x.subject)).length, 1);
  assert.deepEqual([(await firm()).plan.state, (await firm()).plan.until, (await firm()).live, (await firm()).plan.soldUsd], ['notice', '2027-02-03', true, 100]);
  s.later(24 * 31);
  assert.deepEqual([(await firm()).plan.state, (await firm()).live], ['ended', false]);
  await s.m.recordPlan(s.firms[0]);
  assert.deepEqual([(await firm()).plan.state, (await firm()).live], ['paid', true]);
});

test('a seller’s form is filled from its own list, only for the same product and size', async () => {
  const s = await setup();
  const portal = (await s.m.portalLink(s.firms[0], false)).url.split('#/partner/')[1];
  await s.m.savePrices(portal, { currency: 'USD', cells: [['Product', 'Brand', 'Cat no', 'Pack size', 'Price'], ['Taq', 'NEB', 'M0273S', '500 U', '71'], ['Taq big', 'NEB', 'M0273L', '2000 U', '200']] });
  await s.ask([s.firms[0], s.firms[1]]);
  assert.equal((await s.m.openInvite(s.link('f1@x.test'))).suggest!.lines[1].price, 71);
  assert.equal((await s.m.openInvite(s.link('f2@x.test'))).suggest, null);
});

test('only real pictures and PDFs are kept', () => {
  const file = (text: string, mimeType: string) => ({ fileName: '../a b.pdf', mimeType, contentBase64: Buffer.from(text, 'latin1').toString('base64') });
  assert.equal(readUpload(null), null);
  assert.equal(readUpload(file('%PDF-1.4', 'application/pdf'))!.fileName, '.._a b.pdf');
  assert.throws(() => readUpload(file('<script>', 'application/pdf')), /PDF/);
  assert.throws(() => readUpload(file('%PDF-1.4', 'text/html')), /PDF/);
  assert.throws(() => readUpload({ ...file('', 'application/pdf'), contentBase64: 'JVBERi0x"onload' }), /PDF/);
});

const KPC = 'ATGTCACTGTATCGCCGTCTA';
const primers = { productName: 'Custom DNA primers', quantity: 1, temperature: 'unknown', endUse: 'research', seq: { kind: 'primer', fields: { scale: '25 nmol', purity: 'Desalted', supplied: 'Dry' }, seqs: [{ name: 'KPC-F', seq: KPC }, { name: 'KPC-R', seq: 'TTACTGCCCGTTGACGCCC' }] } };
/** Firm 1 makes oligos, firm 2 only lists them, firm 3 does neither but sells general supplies. */
async function withOligos() {
  const s = await setup();
  const page = async (n: number) => (await s.m.portalLink(s.firms[n], false)).url.split('/').at(-1)!;
  await s.m.claimBrand(await page(0), { brand: 'IDT', proof: 'Letter', expiresOn: '' });
  const idt = (await s.m.overview()).distributors.find((d) => d.id === s.firms[0])!.brands.find((b) => /IDT|Integrated/.test(b.brand))!;
  await s.m.checkBrand(idt.id, { checked: true });
  await s.m.savePrices(await page(1), { currency: 'USD', cells: [['Product', 'Price'], ['Custom primer synthesis, per base', '0.4']] });
  await s.m.saveDistributor(s.firms[2], { ...(await s.m.overview()).distributors.find((d) => d.id === s.firms[2])!, generalSupplies: true });
  s.sent();
  const send = (seq: object = {}, extra: object = {}) => s.m.createRequest(user, { items: [{ ...primers, seq: { ...primers.seq, ...seq }, ...extra }], city: 'Kampala', distributorIds: s.firms, reviewed: true, allowMore: false });
  return { ...s, send };
}

test('primers go to sellers that make or list them, and no email holds a sequence', async () => {
  const s = await withOligos();
  await s.send();
  assert.deepEqual(s.mail.map((x) => x.to).sort(), ['f1@x.test', 'f2@x.test']);
  assert.ok(s.mail.every((x) => !x.body.includes(KPC) && !x.body.includes('KPC') && x.body.includes('2 sequences, 19 to 21 bases each') && x.body.includes('private page')));
  const item = (await s.m.openInvite(s.link('f1@x.test'))).items[0];
  assert.equal(item.seq?.seqs[0].seq, KPC);
  assert.ok(!JSON.stringify(await s.m.overview()).includes(KPC));
});

test('hidden sequences open for the seller that gets the order, and only for it', async () => {
  const s = await withOligos();
  const { id } = await s.send({ hidden: true }, { productName: `KPC primer ${KPC}` });
  const [one, two] = [s.link('f1@x.test'), s.link('f2@x.test')];
  const sees = async (token: string) => JSON.stringify(await s.m.openInvite(token)).includes(KPC);
  assert.deepEqual([await sees(one), await sees(two)], [false, false]);
  assert.ok(s.mail.every((x) => !x.body.includes(KPC)));
  assert.deepEqual((await s.m.openInvite(one)).items[0].seq?.facts?.map((f) => f.length), [21, 19]);
  await s.m.showSequences(user, id, { hidden: false });
  assert.deepEqual([await sees(one), await sees(two)], [true, true]);
  await assert.rejects(s.m.showSequences({ ...user, id: 2 }, id, { hidden: false }), /could not find/);
  await s.m.showSequences(user, id, { hidden: true });
  await s.m.answerInvite(one, s.offer);
  const invite = (await s.m.listMine(user)).requests[0].invites.find((i) => i.quote)!;
  const buy = (viaOffice: boolean) => s.m.placeOrder(user, id, { inviteId: invite.id, itemIds: [1], quoteAt: invite.quote!.at, viaOffice });
  const waiting = await buy(true);
  assert.equal(await sees(one), false);
  await s.m.labOrder(user, waiting.id, { action: 'send', poNumber: 'LPO 1' });
  assert.deepEqual([await sees(one), await sees(two)], [true, false]);
});

test('losing sellers lose sight of the sequences when the request closes', async () => {
  const s = await withOligos();
  const { id } = await s.send();
  const token = s.link('f2@x.test');
  assert.ok(JSON.stringify(await s.m.openInvite(token)).includes(KPC));
  await s.m.closeRequest(user, id);
  assert.ok(!JSON.stringify(await s.m.openInvite(token)).includes(KPC));
});

test('an unfinished or wrong sequence order is refused, and permits follow the real item', async () => {
  const s = await withOligos();
  await assert.rejects(s.send({ fields: {} }), /still needs: amount of each/);
  await assert.rejects(s.send({ seqs: [] }), /the sequence, or what it should target/);
  await assert.rejects(s.send({ seqs: [{ name: 'F', seq: 'HELLO' }] }), /Item 1, F: .* not a DNA/);
  const plan = await s.m.plan({ items: [
    { productName: 'pUC19', quantity: 1, seq: { kind: 'plasmid', fields: {} } }, { productName: 'T7', quantity: 1, seq: { kind: 'phage', fields: { type: 'An engineered phage' } } }, { ...primers },
  ] });
  assert.deepEqual(plan.items.map((i) => i.permits.filter((p) => p.level === 'required').map((p) => p.id)), [['plasmid'], ['gmo', 'plasmid'], []]);
  const only = await s.m.plan({ items: [primers] });
  assert.deepEqual(only.options.map((o) => o.distributorId).sort(), [s.firms[0], s.firms[1]].sort());
});

// ---------------------------------------------------------------- controlled material

const LETTER = { fileName: 'a.pdf', mimeType: 'application/pdf', contentBase64: 'JVBERi0xLjQgc2FtcGxlIGFwcHJvdmFsIGxldHRlciBmb3IgdGhlIEhlbGl4UG9vbCBkZW1vLgolJUVPRgo=' };
const PLASMID = { productName: 'Plasmid pUC19, 10 ug', brand: 'NEB', sku: '50005', packSize: '10 ug', quantity: 1, temperature: 'frozen', endUse: 'research' };
const papers = { kind: 'biosafety', person: 'Dr Lab', role: 'Biosafety officer', authority: 'UNCST', reference: 'B/1', letter: LETTER };

test('a plasmid only goes out once the institution’s papers are recorded', async () => {
  const { m, firms, ask } = await setup();
  await assert.rejects(() => ask(firms, { items: [PLASMID] }), /approved institutions/);
  await m.applyApproval(user, papers);
  await assert.rejects(() => ask(firms, { items: [PLASMID] }), /approved institutions/); // still only waiting
  const [waiting] = (await m.overview()).approvals;
  await m.checkApproval(waiting.id, { action: 'approved', expiresOn: '2027-12-31' });
  assert.equal((await m.myApprovals(user)).live.join(), 'biosafety');

  // No seller holds the same approval yet, so nobody is offered and our team looks for one.
  const p = await m.plan({ items: [PLASMID], country: 'Uganda' });
  assert.deepEqual(p.options, []);
  assert.deepEqual(p.blocked, [1]);
  assert.equal(p.items[0].control.kinds.join(), 'biosafety');

  const page = (await m.portalLink(firms[0], false)).url.match(/#\/partner\/(\S+)/)![1];
  await m.claimApproval(page, { ...papers, person: 'Grace' });
  const [sellers] = (await m.overview()).approvals.filter((a) => a.holder === 'seller');
  await m.checkApproval(sellers.id, { action: 'approved', expiresOn: '2027-12-31' });
  const after = await m.plan({ items: [PLASMID], country: 'Uganda' });
  assert.deepEqual(after.options.map((o) => o.distributorId), [firms[0]]);
  const { id } = await ask([firms[0]], { items: [PLASMID] });
  assert.equal((await m.listMine(user)).requests.find((r) => r.id === id)!.heldReason, '');
});

test('an item that names a pathogen waits for our team, and goes out when they clear it', async () => {
  const { m, firms, ask, sent } = await setup();
  await m.applyApproval(user, papers);
  const [waiting] = (await m.overview()).approvals;
  await m.checkApproval(waiting.id, { action: 'approved', expiresOn: '2027-12-31' });
  const page = (await m.portalLink(firms[0], false)).url.match(/#\/partner\/(\S+)/)![1];
  await m.claimApproval(page, { ...papers, person: 'Grace' });
  await m.checkApproval((await m.overview()).approvals.find((a) => a.holder === 'seller')!.id, { action: 'approved', expiresOn: '2027-12-31' });
  sent();

  const { id } = await ask([firms[0]], { items: [{ ...PLASMID, productName: 'Plasmid carrying a toxin gene, 10 ug' }] });
  const held = (await m.listMine(user)).requests.find((r) => r.id === id)!;
  assert.match(held.heldReason, /looks at it/);
  assert.equal(sent().length, 0);
  assert.ok((await m.overview()).requests.find((r) => r.id === id)!.todo.some((t) => t.startsWith('Held')));

  await m.clearRequest(id, { action: 'send' });
  assert.equal((await m.listMine(user)).requests.find((r) => r.id === id)!.heldReason, '');
  assert.equal(sent().filter((x) => x.to === 'f1@x.test').length, 1);
});

test('an approval that is about to end is a message, once', async () => {
  const { m, sent, later } = await setup();
  await m.applyApproval(user, papers);
  const [waiting] = (await m.overview()).approvals;
  await m.checkApproval(waiting.id, { action: 'approved', expiresOn: '2027-01-20' });
  await m.createRequest(user, { items: [{ productName: 'Taq', brand: 'NEB', sku: 'M0273S', packSize: '500 U', quantity: 1, temperature: 'minus20', endUse: 'research' }], city: 'Kampala', distributorIds: [], allowMore: true, reviewed: true });
  sent();
  await m.tick();
  const about = sent().filter((x) => x.subject.includes('approval ends'));
  assert.equal(about.length, 1);
  later(24);
  await m.tick();
  assert.equal(sent().filter((x) => x.subject.includes('approval ends')).length, 0);
});
