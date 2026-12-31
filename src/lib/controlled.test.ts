import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buyerStatement, controlFor, controlGaps, controlLine, liveKinds, type Approval } from './controlled.ts';
import { permitsFor } from './ugandaPermits.ts';
import { classifyItem } from './poolingEngine.ts';
import { blankDetails } from './sequence.ts';
import { CATALOGUE } from './catalogue.ts';

/** The same path the app takes: permits and hazard first, then what the lab must hold. */
const control = (productName: string, extra: { endUse?: 'research' | 'diagnostic'; seq?: Parameters<typeof controlFor>[0]['seq']; note?: string } = {}) => {
  const endUse = extra.endUse ?? 'research';
  const hazard = classifyItem({ productName, declaredTemperature: 'unknown', declaredHazard: 'unknown' }).hazard;
  return controlFor({ productName, note: extra.note, seq: extra.seq, permitIds: permitsFor({ productName, endUse, hazard }).map((p) => p.id) });
};

test('living, chemical and radioactive items need an approved institution', () => {
  assert.deepEqual(control('pUC19 plasmid').kinds, ['biosafety']);
  assert.deepEqual(control('T7 bacteriophage').kinds, ['biosafety']);
  assert.deepEqual(control('Competent cells DH5a').kinds, ['biosafety']);
  assert.deepEqual(control('Hydrochloric acid, 2.5 L').kinds, ['chemicals']);
  assert.deepEqual(control('[32P] dATP').kinds, ['radiation']);
  assert.deepEqual(control('Malaria rapid test kit', { endUse: 'diagnostic' }).kinds, ['diagnostic']);
  assert.deepEqual(control('Gene fragment, synthetic, up to 500 bp').kinds, []);
  assert.deepEqual(control('Taq DNA polymerase').kinds, []);
  assert.deepEqual(control('Nitrile gloves, medium').kinds, []);
});

test('most of the marketplace stays open to everyone', () => {
  const closed = CATALOGUE.filter((i) => control(i.name).kinds.length > 0);
  assert.ok(closed.length < CATALOGUE.length / 6, `${closed.length} of ${CATALOGUE.length} items would need an approval`);
  assert.ok(closed.some((i) => /plasmid|phage|competent/i.test(i.name)));
});

test('the danger question and serious words bring in our own team', () => {
  const seq = (risk: string) => ({ ...blankDetails('gene'), fields: { risk } });
  assert.deepEqual(control('Gene fragment', { seq: seq('No') }), { kinds: [], review: false, why: [] });
  const unsure = control('Gene fragment', { seq: seq('Not sure') });
  assert.deepEqual([unsure.kinds, unsure.review], [['biosafety'], true]);
  assert.ok(control('Gene fragment', { seq: seq('Yes') }).why[0].includes('codes for'));
  assert.equal(control('Anything at all', { note: 'from a BSL-3 clinical isolate' }).review, true);
  assert.equal(control('Taq DNA polymerase').review, false);
});

test('what the lab still lacks, and what a seller is told', () => {
  const made = (kind: Approval['kind'], status: Approval['status'], expiresOn = ''): Approval =>
    ({ id: 1, holder: 'lab', holderId: 1, kind, person: 'Dr A', role: 'Head', authority: 'UNCST', reference: 'X', expiresOn, fileId: 0, status, note: '', checkedOn: '', remindedAt: '', createdAt: '' });
  const held = liveKinds([made('biosafety', 'approved'), made('chemicals', 'approved', '2026-01-01'), made('radiation', 'pending')], '2027-01-04');
  assert.deepEqual([...held], ['biosafety']);
  assert.deepEqual(controlGaps(control('Hydrochloric acid, 2.5 L'), held), ['chemicals']);
  assert.deepEqual(controlGaps(control('pUC19 plasmid'), held), []);
  assert.match(controlLine(control('pUC19 plasmid')), /^Only approved institutions/);
  assert.equal(controlLine(control('Agarose')), '');
  assert.match(buyerStatement(control('pUC19 plasmid'), held, 'Lakeview Lab'), /has seen Lakeview Lab's own papers/);
  assert.match(buyerStatement(control('Hydrochloric acid, 2.5 L'), held, 'Lakeview Lab'), /no approval recorded/);
});
