import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONFIG, missingToTrade, readConfig } from './business.ts';
import { costFor, guessTax } from './landedCost.ts';
import { parseList } from './parseList.ts';
import { passwordProblem } from './passwords.ts';
import { classifyItem } from './poolingEngine.ts';
import { cleanReply } from './supplierOrder.ts';
import { totpCode, totpMatches } from './totp.ts';
import { clearingSteps, invoiceStatement, permitsFor, type EndUse } from './ugandaPermits.ts';

const line = { goodsUsd: 100, dutyPct: 10, vatExempt: false, levyExempt: false };

test('labs that import themselves see what they owe URA, worked out by hand', () => {
  const config = { ...DEFAULT_CONFIG, buyingModel: 'labs_import' as const };
  const c = costFor({ config, lines: [line], freightUsd: 40, localUsd: 5, withholdingExempt: false });
  // Customs value 101 (air freight is left out). Duty 10.10. Levies 2.5% = 2.53. VAT 18% of 111.10 = 20.00. Withholding 6% = 6.06.
  assert.deepEqual([c.dutyUsd, c.leviesUsd, c.vatUsd, c.withholdingUsd, c.payUraUsd], [10.1, 2.53, 20, 6.06, 38.69]);
  assert.equal(c.totalUsd, 152); // 100 + 40 + 5 + 7 fee
  assert.equal(c.landedUsd, 190.69);
  assert.equal(costFor({ config, lines: [line], freightUsd: 40, localUsd: 5, withholdingExempt: true }).withholdingUsd, 0);
});

test('with one importer the price has every tax in it, and the fee is its own line', () => {
  const c = costFor({ config: DEFAULT_CONFIG, lines: [line], freightUsd: 40, localUsd: 5, withholdingExempt: false });
  assert.equal(c.vatUsd, 28.37); // 18% of 157.63
  assert.equal(c.totalUsd, 193); // 157.63 + 28.37 + 7
  assert.equal(c.payUraUsd, 0);
  assert.equal(c.feeUsd, 7);
  const exempt = costFor({ config: DEFAULT_CONFIG, lines: [{ ...line, vatExempt: true, levyExempt: true }], freightUsd: 0, localUsd: 0, withholdingExempt: false });
  assert.equal(exempt.vatUsd + exempt.leviesUsd, 0);
});

test('the fee stays between 5 and 10 dollars and trading details must be complete', () => {
  assert.throws(() => readConfig({ serviceFeeUsd: 4 }), /between 5 and 10/);
  assert.throws(() => readConfig({ serviceFeeUsd: 11 }));
  assert.equal(readConfig({ serviceFeeUsd: '8' }).serviceFeeUsd, 8);
  const full = readConfig({
    company: { name: 'H', phone: '1', email: 'e' }, importer: { name: 'I', tin: '1000000000', address: 'K' }, forwarder: { address: 'F' },
    clearingAgent: { name: 'A', licenceNo: 'L', licenceExpires: '2027-12-31' },
  });
  assert.deepEqual(missingToTrade(full, '2027-01-02'), []);
  assert.equal(missingToTrade(full, '2028-01-01').length, 1, 'an expired agent licence stops quotes');
  assert.ok(missingToTrade(DEFAULT_CONFIG, '2027-01-01').length >= 4);
});

test('permits follow the item and what it is for', () => {
  const ids = (productName: string, endUse: EndUse = 'research') =>
    permitsFor({ productName, endUse, hazard: classifyItem({ productName }).hazard }).filter((p) => p.level === 'required').map((p) => p.id);
  assert.deepEqual(ids('Custom DNA primers 25 nmol'), []);
  assert.deepEqual(ids('Taq polymerase 500 U'), []);
  assert.deepEqual(ids('Malaria rapid test kit', 'diagnostic'), ['nda-diagnostic']);
  assert.ok(ids('pUC19 plasmid').includes('plasmid'));
  assert.ok(ids('Fetal bovine serum 500 mL').includes('animal'));
  assert.ok(ids('Hydrochloric acid 37% 1 L').includes('precursor'));
  assert.match(invoiceStatement('Custom DNA primers', 'research'), /non-infectious/);
  assert.doesNotMatch(invoiceStatement('pUC19 plasmid', 'research'), /non-living/);
  assert.ok(clearingSteps({ model: 'distributor', goodsUsd: 2000, cold: false, dangerous: false }).some((s) => s.id === 'pvoc'));
  assert.ok(!clearingSteps({ model: 'distributor', goodsUsd: 1999, cold: false, dangerous: false }).some((s) => s.id === 'pvoc'));
});

test('a pasted list becomes items', () => {
  const names = ['New England Biolabs (NEB)', 'Integrated DNA Technologies (IDT)'];
  const [a, b, c] = parseList('2 x Taq polymerase 500 U (M0273S) $68 from NEB\n- Agarose 500 g\nFwd: ACGTACGTACGTACGTAC', names);
  assert.deepEqual([a.productName, a.quantity, a.sku, a.unitPriceUsd, a.supplierName], ['Taq polymerase 500 U', 2, 'M0273S', '68', 'NEB']);
  assert.deepEqual([b.productName, b.quantity, b.unitPriceUsd], ['Agarose 500 g', 1, '']);
  assert.match(c.productName, /^Custom DNA primer/);
  const table = parseList('Product,Cat No,Qty,Price USD,Supplier\n"Buffer, 10x",B7001,3,12.50,NEB', names);
  assert.deepEqual([table[0].productName, table[0].sku, table[0].quantity, table[0].unitPriceUsd], ['Buffer, 10x', 'B7001', 3, '12.50']);
});

test('weak passwords are refused and authenticator codes follow the standard', () => {
  for (const bad of ['short', 'password1234', 'Password123!', '1234567890', 'aaaaaaaaaaaa', 'nakato2026!!']) {
    assert.ok(passwordProblem(bad, ['nakato@example.org']), bad);
  }
  assert.equal(passwordProblem('green river lamp 9', ['nakato@example.org']), null);
  // RFC 6238 test vector (last six digits of 94287082).
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpCode(secret, 59_000), '287082');
  assert.ok(totpMatches(secret, '287 082', 59_000 + 30_000));
  assert.ok(!totpMatches(secret, '287082', 59_000 + 120_000));
});

test('magnetic beads, gels and plates are not frozen or guessed', () => {
  for (const name of ['Oligo dT magnetic beads', 'Precast gel 4-20%', 'Blood agar plates poured']) {
    const c = classifyItem({ productName: name });
    assert.equal(c.temperature, '4C', name);
    assert.ok(c.reviewReasons.length > 0, name);
  }
  assert.equal(guessTax('Filter pipette tips').dutyPct, 25);
});

test('a supplier answer must be complete', () => {
  const good = { lines: { 1: { unitPriceUsd: '9.5', inStock: true } }, freightUsd: '80', readyDate: '2027-01-10' };
  assert.equal((cleanReply(good, [1]) as { freightUsd: number }).freightUsd, 80);
  assert.equal(typeof cleanReply({ ...good, freightUsd: '' }, [1]), 'string');
  assert.equal(typeof cleanReply(good, [1, 2]), 'string');
  assert.equal(typeof cleanReply({ ...good, readyDate: 'soon' }, [1]), 'string');
});
