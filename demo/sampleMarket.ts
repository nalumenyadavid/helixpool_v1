/** Made-up distributors, authorisations, price lists and three weeks of history. */
import { addDays, today } from '../src/lib/market';
import type { Market, MarketUser } from '../src/lib/marketService';

const FIRMS = [
  { name: 'Sample Bio Supplies', city: 'Kampala', email: 'orders@bio.example.test', phone: '+256 700 000 011', contactName: 'Grace Demo', brands: ['New England Biolabs', 'Eppendorf', 'Zymo Research'], generalSupplies: false, factor: 1,
    prices: [['Taq DNA Polymerase', 'New England Biolabs', 'M0273S', '500 U', '74'], ['Q5 High-Fidelity 2X Master Mix', 'New England Biolabs', 'M0492S', '100 reactions', '182'], ['Safe-Lock tubes 1.5 mL', 'Eppendorf', '0030120086', '1000 pcs', '58'], ['Quick-DNA Miniprep Kit, genomic DNA', 'Zymo Research', 'D3024', '50 preps', '128'], ['100 bp DNA Ladder', 'New England Biolabs', 'N3231S', '100 lanes', '66'], ['dNTP Solution Mix', 'New England Biolabs', 'N0447S', '0.8 mL', '71']] },
  { name: 'Pearl Lab Traders (sample)', city: 'Kampala', email: 'sales@pearl.example.test', phone: '+256 700 000 012', contactName: 'Isaac Demo', brands: ['New England Biolabs', 'QIAGEN'], generalSupplies: true, factor: 1.08,
    prices: [['QIAamp DNA Mini Kit', 'QIAGEN', '51304', '50 preps', '236'], ['Nitrile gloves, medium', '', '', '100 pcs', '9'], ['Agarose, molecular grade', '', 'PL-AG100', '100 g', '95'], ['Ethanol absolute', '', 'PL-ET25', '2.5 L', '38'], ['Sodium chloride', '', 'PL-NC1', '1 kg', '14'], ['Petri dishes 90 mm sterile', '', 'PL-PD500', '500 dishes', '62'], ['Tris base', '', 'PL-TB500', '500 g', '48']] },
  { name: 'Equator Diagnostics (sample)', city: 'Entebbe', email: 'hello@equator.example.test', phone: '+256 700 000 013', contactName: 'Ruth Demo', brands: ['QIAGEN', 'New England Biolabs'], generalSupplies: false, factor: 0.97, prices: [['QIAquick PCR Purification Kit', 'QIAGEN', '28104', '50 preps', '142'], ['Taq polymerase with buffer', 'New England Biolabs', 'M0273S', '500 U', '71']] },
];
const item = (productName: string, brand: string, sku: string, packSize: string, quantity: number, temperature = 'minus20') => ({ productName, brand, sku, packSize, quantity, temperature, endUse: 'research' });
const token = (url: string) => url.split('/').at(-1)!;

export async function seedMarket(m: Market, user: (id: number) => MarketUser, goTo: (days: number) => void) {
  const day = (offset: number) => addDays(today(), offset);
  goTo(-30);
  const pages: string[] = [];
  const firmIds: number[] = [];
  for (const { brands, prices, factor: _f, ...f } of FIRMS) {
    await m.join({ ...f, countries: ['Uganda'], agree: true, promiseOk: true, promiseBy: f.contactName, brands: brands.map((brand, n) => ({ brand, proof: 'Sample letter from the maker, 2 November 2026', expiresOn: n === 1 ? day(24) : day(340) })) });
    const d = (await m.overview()).distributors.find((x) => x.name === f.name)!;
    for (const b of d.brands) await m.checkBrand(b.id, { checked: true });
    await m.setStatus(d.id, 'approved');
    firmIds.push(d.id);
    pages.push(token((await m.portalLink(d.id, false)).url));
    if (prices.length) await m.savePrices(pages.at(-1)!, { currency: 'USD', cells: [['Product', 'Brand', 'Catalogue number', 'Pack size', 'Price'], ...prices] });
  }
  // Makes primers and genes, so sequence orders have somebody to go to
  await m.join({ name: 'Savanna Oligo Agents (sample)', city: 'Kampala', email: 'oligos@savanna.example.test', phone: '+256 700 000 015', contactName: 'Miriam Demo', countries: ['Uganda'], agree: true, promiseOk: true, promiseBy: 'Miriam Demo', brands: ['Integrated DNA Technologies', 'GenScript'].map((brand) => ({ brand, proof: 'Sample letter from the maker, 2 November 2026', expiresOn: day(340) })) });
  const oligos = (await m.overview()).distributors.find((x) => x.name.startsWith('Savanna'))!;
  for (const b of oligos.brands) await m.checkBrand(b.id, { checked: true });
  await m.setStatus(oligos.id, 'approved');
  const ask = async (lab: number, items: object[], at: number, extra = {}) =>
    (goTo(at), (await m.createRequest(user(lab), { items, city: 'Kampala', distributorIds: firmIds, reviewed: true, allowMore: true, replyBy: day(at + 3), ...extra })).id);
  const quote = async (firm: number, requestId: number, base: number[], extra = {}) => {
    const r = (await m.portal(pages[firm])).requests.find((x) => x.code === `Q-${String(requestId).padStart(4, '0')}`)!;
    const lines = Object.fromEntries(r.items.map((i) => [i.id, base[i.id - 1] ? { price: Math.round(base[i.id - 1] * FIRMS[firm].factor * 100) / 100 } : { cannot: true }]));
    await m.answerInvite(r.token, { currency: 'USD', lines, delivery: 12, taxPct: 18, days: 5 + firm * 4, validUntil: day(25), shelfMonths: 6, paymentTerms: firm === 1 ? 'Before delivery' : '30 days after delivery', coldChain: 'Ice packs with a temperature strip', ...extra });
    return r.token;
  };
  const buy = async (lab: number, requestId: number, firm: number, sellerToken: string, at: number, days: number, lateBy = 0) => {
    goTo(at);
    const r = (await m.listMine(user(lab))).requests.find((x) => x.id === requestId)!;
    const i = r.invites.find((x) => x.distributorId === firmIds[firm])!;
    const { id } = await m.placeOrder(user(lab), requestId, { inviteId: i.id, itemIds: r.items.map((x) => x.id), quoteAt: i.quote!.at });
    await m.sellerOrder(sellerToken, id, { action: 'accept', promisedOn: day(at + days) });
    goTo(at + 1);
    await m.sellerOrder(sellerToken, id, { action: 'dispatch', tracking: 'Own driver', coldMethod: 'Foam box with ice packs', packedC: -19, batches: Object.fromEntries(r.items.map((x) => [x.id, { lot: `L${1000 + id}`, expires: day(400) }])) });
    return async (extra: object = {}) => { goTo(at + days + lateBy); await m.labOrder(user(lab), id, { action: 'delivered', condition: 'good', arrivedC: -15, ...extra }); return id; };
  };

  // Four finished requests, so the first distributor has a record
  for (const [n, lab] of [2, 3, 2, 3].entries()) {
    const start = -28 + n * 4;
    const id = await ask(lab, [item(['EcoRI', 'T4 DNA ligase', 'dNTP mix, 10 mM', 'BamHI'][n], 'New England Biolabs', ['R0101S', 'M0202S', 'N0447S', 'R0136S'][n], '1 vial', 1)], start);
    goTo(start + 0.3 + n * 0.1);
    const t = await quote(0, id, [70 + n * 5]);
    if (n % 2) await quote(1, id, [70 + n * 5]);
    const arrive = await buy(lab, id, 0, t, start + 1, 6, n === 1 ? 2 : 0);
    const order = await arrive(n === 2 ? { condition: 'warm', arrivedC: 6, problem: 'The ice had melted', wants: 'replace' } : {});
    if (n !== 2) continue;
    goTo(start + 8);
    await m.sellerOrder(t, order, { action: 'reply', plan: 'replace', planOn: day(start + 11), reply: 'Sorry. A new vial comes on dry ice.' });
    goTo(start + 11);
    await m.labOrder(user(lab), order, { action: 'settled', outcome: 'replaced' });
  }

  // Lakeview: a routine item that runs out soon
  const routine = await ask(1, [item('100 bp DNA Ladder', 'New England Biolabs', 'N3231S', '100 lanes', 1)], -27);
  goTo(-26.5);
  const got = await (await buy(1, routine, 0, await quote(0, routine, [66]), -26, 6))();
  await m.setReminder(user(1), got, { lastsDays: 30 });

  // Lakeview: an order on its way
  const moving = await ask(1, [item('Safe-Lock tubes 1.5 mL', 'Eppendorf', '0030120086', '1000 pcs', 2, 'ambient')], -6);
  goTo(-5.5);
  await buy(1, moving, 0, await quote(0, moving, [56]), -5, 8);

  // Lakeview: two quotes in, one seller still quiet
  const open = await ask(1, [item('Taq DNA Polymerase', 'New England Biolabs', 'M0273S', '500 U', 2), item('QIAamp DNA Mini Kit', 'QIAGEN', '51304', '50 preps', 1, 'ambient'), { ...item('Nitrile gloves, medium', '', '', '100 pcs', 5, 'ambient'), alternativesOk: true }], -1, { replyBy: day(2) });
  goTo(-0.6);
  await quote(1, open, [72, 230, 9]);
  goTo(-0.3);
  await quote(0, open, [72, 0, 0]);

  // Lakeview: primers, with the sequences hidden until it orders
  await ask(1, [{ productName: 'Custom DNA primers', quantity: 1, temperature: 'ambient', endUse: 'research', seq: {
    kind: 'primer', hidden: true, fields: { use: 'PCR', scale: '25 nmol', purity: 'Desalted', supplied: 'Dry' }, seqs: [{ name: '27F', seq: 'AGAGTTTGATCMTGGCTCAG' }, { name: '1492R', seq: 'TACGGYTACCTTGTTACGACTT' }],
  } }], -0.2, { replyBy: day(2), distributorIds: [oligos.id] });
  // Approvals for controlled material: Lakeview is approved, Riverside is waiting, and the oligo seller is approved
  const letter = { fileName: 'approval.pdf', mimeType: 'application/pdf', contentBase64: 'JVBERi0xLjQgc2FtcGxlIGFwcHJvdmFsIGxldHRlciBmb3IgdGhlIEhlbGl4UG9vbCBkZW1vLgolJUVPRgo=' };
  await m.applyApproval(user(1), { kind: 'biosafety', person: 'Dr Grace Demo', role: 'Biosafety officer', authority: 'Uganda National Council for Science and Technology (UNCST)', reference: 'UNCST/BSC/2026/014', expiresOn: day(300), letter });
  await m.claimApproval(token((await m.portalLink(oligos.id, false)).url), { kind: 'biosafety', person: 'Miriam Demo', role: 'Managing director', authority: 'Uganda National Council for Science and Technology (UNCST)', reference: 'UNCST/IMP/2026/221', expiresOn: day(280), letter });
  for (const a of (await m.overview()).approvals) await m.checkApproval(a.id, { action: 'approved', expiresOn: a.expiresOn, note: 'Checked against the register.' });
  await m.applyApproval(user(2), { kind: 'biosafety', person: 'Dr Samuel Demo', role: 'Laboratory manager', authority: 'Uganda National Council for Science and Technology (UNCST)', reference: 'UNCST/BSC/2026/031', expiresOn: day(200), letter });

  // Lakeview: a plasmid, which only an approved institution may order
  await ask(1, [{ productName: 'Plasmid pET-28a(+), 10 ug', quantity: 1, temperature: 'frozen', endUse: 'research', seq: {
    kind: 'plasmid', hidden: false, fields: { type: 'A plasmid from a collection or catalogue', name: 'pET-28a(+)', resistance: 'Kanamycin', strain: 'DH5α', supplied: 'Purified DNA', amount: '10 µg', risk: 'No' }, seqs: [],
  } }], -0.15, { replyBy: day(3), distributorIds: [oligos.id] });

  // Riverside: a new request nobody has answered
  await ask(2, [item('Q5 High-Fidelity 2X Master Mix', 'New England Biolabs', 'M0492S', '100 reactions', 1)], -0.1, { replyBy: day(3) });
  // Lakeside: a brand no live distributor covers, so staff must find one
  await ask(3, [item('GoTaq G2 DNA Polymerase', 'Promega', 'M7841', '500 U', 1)], -0.05, { replyBy: day(3) });
  goTo(0);
  await m.join({ name: 'Nile Reagents (sample)', city: 'Jinja', email: 'info@nile.example.test', phone: '+256 700 000 014', contactName: 'Peter Demo', countries: ['Uganda'], agree: true, promiseOk: true, promiseBy: 'Peter Demo', brands: [{ brand: 'Promega', proof: 'Sample letter from the maker, 14 December 2026', expiresOn: day(350) }] });
}
