import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  billableGrams,
  classifyItem,
  planPackages,
  sharingWeights,
  splitByWeight,
  type PlanItem,
} from './poolingEngine.ts';
import { blockersFor, DAY_MS, nextStage, nextWindow, type AdvanceFacts } from './poolLifecycle.ts';
import { SUPPLIER_DIRECTORY } from './supplierDirectory.ts';
import { findSupplier, supplierKey } from './supplierMatching.ts';

function item(id: number, productName: string, extra = {}, quantity = 1): PlanItem {
  const c = classifyItem({ productName, ...extra });
  return {
    id,
    hazard: c.hazard,
    lanes: c.lanes,
    grams: billableGrams({ unitWeightG: c.suggestedWeightG, quantity }),
  };
}

test('primers, gene inserts, DNase on dry ice and salt make one consignment of two boxes', () => {
  const plan = planPackages([
    item(1, 'Custom DNA primers'),
    item(2, 'Gene inserts'),
    item(3, 'DNase I', { declaredTemperature: 'dry_ice' }),
    item(4, 'Sodium chloride 1 kg'),
  ]);
  assert.deepEqual(
    plan.packages.map((p) => [p.key, p.itemIds]),
    [
      ['none:ambient', [1, 2, 4]],
      ['none:dry_ice', [3]],
    ]
  );
});

test('the plan reshuffles when the pool changes', () => {
  const primers = item(1, 'Custom DNA primers');
  const dnase = item(3, 'DNase I', { declaredTemperature: 'dry_ice' });
  const salt = item(4, 'Sodium chloride 1 kg');
  // Without the salt nothing else needs a room-temperature box, so primers join the dry ice.
  assert.equal(planPackages([primers, dnase]).packageKeyByItem.get(1), 'none:dry_ice');
  assert.equal(planPackages([primers, dnase, salt]).packageKeyByItem.get(1), 'none:ambient');
  // −20 enzymes share the dry-ice box when one is already going.
  const taq = item(5, 'Taq polymerase');
  assert.equal(planPackages([taq]).packageKeyByItem.get(5), 'none:frozen');
  assert.equal(planPackages([taq, dnase]).packageKeyByItem.get(5), 'none:dry_ice');
});

test('chilled goods are never frozen and hazards never share a box', () => {
  const plan = planPackages([
    item(1, 'Anti-GAPDH antibody', { declaredTemperature: '4C' }),
    item(2, 'DNase I', { declaredTemperature: 'dry_ice' }),
    item(3, 'Ethanol 1 L'),
    item(4, 'Sodium hydroxide 500 g'),
    item(5, 'Sodium chloride 500 g'),
  ]);
  assert.equal(plan.packageKeyByItem.get(1), 'none:chilled');
  assert.equal(plan.packageKeyByItem.get(3), 'flammable:ambient');
  assert.equal(plan.packageKeyByItem.get(4), 'corrosive:ambient');
  assert.equal(plan.packageKeyByItem.get(5), 'none:ambient');
});

test('classification asks a person when it is not sure', () => {
  assert.equal(classifyItem({ productName: 'Sodium chloride' }).needsReview, false);
  const enzyme = classifyItem({ productName: 'Q5 polymerase', declaredTemperature: 'ambient' });
  assert.equal(enzyme.temperature, 'minus20');
  assert.equal(enzyme.needsReview, true);
  const mystery = classifyItem({ productName: 'Reagent X-900' });
  assert.equal(mystery.temperature, 'unknown');
  assert.equal(mystery.needsReview, true);
  assert.deepEqual(planPackages([item(1, 'Reagent X-900')]).packages[0].lane, 'hold');
  const tips = classifyItem({ productName: 'RNase/DNase-free filter tips' });
  assert.equal(tips.temperature, 'ambient');
  assert.equal(tips.needsReview, false);
  assert.equal(classifyItem({ productName: 'Nuclease-free water' }).temperature, 'ambient');
  assert.equal(classifyItem({ productName: 'Ethanol absolute' }).needsReview, true);
  assert.equal(classifyItem({ productName: 'Phenol red' }).hazard, 'unknown');
});

test('freight shares follow weight and add up to the cent', () => {
  assert.deepEqual(splitByWeight(100, [1, 1, 1]), [33.34, 33.33, 33.33]);
  assert.deepEqual(splitByWeight(200, [3, 1]), [150, 50]);
  for (const total of [0.01, 119.99, 1234.56]) {
    const shares = splitByWeight(total, [20, 1150, 100, 333, 7]);
    assert.equal(Math.round(shares.reduce((s, x) => s + x, 0) * 100), Math.round(total * 100));
  }
  assert.equal(billableGrams({ unitWeightG: 100, quantity: 2, dims: { l: 50, w: 40, h: 30 } }), 24000);
});

test('sharing by packed weight charges the dry ice to the goods that need it', () => {
  const items = [
    item(1, 'DNase I', { declaredTemperature: 'dry_ice' }),
    item(2, 'Sodium chloride 1 kg'),
  ];
  const plan = planPackages(items);
  const byItem = splitByWeight(200, sharingWeights(items, plan, 'item'));
  const packed = splitByWeight(200, sharingWeights(items, plan, 'packed'));
  assert.equal(byItem[0] + byItem[1], 200);
  assert.ok(byItem[1] > byItem[0]);
  assert.ok(packed[0] > packed[1]);
  const total = sharingWeights(items, plan, 'packed').reduce((s, w) => s + w, 0);
  assert.ok(Math.abs(total / 1000 - plan.grossKg) < 1e-9);
});

test('supplier spellings and brands resolve to one supplier', () => {
  const list = [
    { id: 1, name: 'Integrated DNA Technologies (IDT)' },
    { id: 2, name: 'Thermo Fisher Scientific (Eppendorf / Invitrogen)' },
    { id: 3, name: 'Twist Bioscience' },
  ];
  for (const name of ['thermofischer', 'ThermoFisher', 'Thermo Fisher Scientific Inc.', 'Invitrogen', 'thermo']) {
    assert.equal(findSupplier(name, list, [])?.id, 2, name);
  }
  assert.equal(findSupplier('IDT', list, [])?.id, 1);
  assert.equal(findSupplier('twist biosciences', list, [])?.id, 3);
  assert.equal(findSupplier('Promega', list, []), null);
  assert.equal(
    findSupplier('Promga', list, [{ aliasKey: supplierKey('Promga'), supplierId: 3 }])?.id,
    3
  );
});

test('a short supplier name joins the full one', () => {
  const list = [{ id: 1, name: 'Eurofins Genomics EU' }, { id: 2, name: 'Twist Bioscience' }];
  assert.equal(findSupplier('Eurofins', list, [])?.id, 1);
  assert.equal(findSupplier('twist', list, [])?.id, 2);
  assert.equal(findSupplier('Euroclone', list, []), null);
});

test('every listed supplier has its own pool and is found by its short name', () => {
  const list = SUPPLIER_DIRECTORY.map((s, i) => ({ id: i + 1, name: s.name }));
  for (const s of list) assert.equal(findSupplier(s.name, list, [])?.name, s.name);
  const cases = {
    genscrip: 'GenScript', BGI: 'BGI Genomics', Sigma: 'Merck (Sigma-Aldrich)', Qiagen: 'QIAGEN',
    AppliChem: 'PanReac AppliChem (ITW Reagents)',
  };
  for (const [typed, name] of Object.entries(cases)) assert.equal(findSupplier(typed, list, [])?.name, name, typed);
  for (const other of ['Thermo Fisher', 'NEB', 'IDT', 'Eurofins', 'Twist', 'Bio-Rad', 'Promega', 'metabion']) {
    assert.equal(findSupplier(other, list, []), null, other);
  }
});

test('weekly windows keep their rhythm and stages are guarded', () => {
  const close = new Date('2026-12-30T12:00:00Z');
  const w = nextWindow(close, 7, new Date(close.getTime() + 1000));
  assert.equal(w.opensAt.getTime(), close.getTime());
  assert.equal(w.closesAt.getTime(), close.getTime() + 7 * DAY_MS);
  const late = nextWindow(close, 7, new Date(close.getTime() + 16 * DAY_MS));
  assert.equal(late.closesAt.getTime(), close.getTime() + 21 * DAY_MS);
  assert.equal(nextStage('closed'), 'payment_due');
  assert.equal(nextStage('paid'), 'ordered');
  assert.equal(nextStage('completed'), null);
  const ok: AdvanceFacts = {
    itemCount: 1, itemsToCheck: 0, itemsWithoutPrice: 0, itemsWithoutTaxCode: 0, itemsWithoutUse: 0, permitsMissing: 0,
    supplierApproved: true, stockConfirmed: true, unverifiedMembers: 0, membersWithoutTin: 0, overLimit: [], freightQuoteUsd: 90,
    localCostUsd: 0, hasPaymentDetails: true, tradeMissing: [], unpaidMembers: 0, supplierOrderRef: 'S1', trackingNumber: 'X',
    stepsLeft: { ordered: [], shipped: [], completed: [] },
  };
  for (const stage of ['payment_due', 'paid', 'ordered', 'shipped', 'completed'] as const) assert.deepEqual(blockersFor(stage, ok), []);
  const stops: Partial<AdvanceFacts>[] = [
    { itemsToCheck: 2 }, { itemsWithoutPrice: 1 }, { permitsMissing: 1 }, { supplierApproved: false }, { stockConfirmed: false },
    { overLimit: ['Lab'] }, { freightQuoteUsd: null }, { localCostUsd: null }, { hasPaymentDetails: false }, { unverifiedMembers: 1 },
  ];
  for (const stop of stops) assert.equal(blockersFor('payment_due', { ...ok, ...stop }).length, 1, JSON.stringify(stop));
  assert.equal(blockersFor('paid', { ...ok, unpaidMembers: 1 }).length, 1);
  assert.equal(blockersFor('shipped', { ...ok, trackingNumber: '' }).length, 1);
  assert.equal(blockersFor('completed', { ...ok, stepsLeft: { ...ok.stepsLeft, completed: ['Tax'] } }).length, 1);
});
