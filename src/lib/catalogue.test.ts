import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOGUE, GROUPS, isListed, makes, searchShelf } from './catalogue.ts';
import { gaps } from './market.ts';
import { classifyItem } from './poolingEngine.ts';
import { supplierKey } from './supplierMatching.ts';

test('every shelf item is complete and can be sent without more questions', () => {
  assert.equal(new Set(CATALOGUE.map((i) => i.id)).size, CATALOGUE.length);
  for (const i of CATALOGUE) {
    assert.ok(i.name && i.packs.length && i.temperature && i.hazard && i.find.length && i.use && GROUPS.includes(i.group), i.name);
    assert.ok(i.makers.every(Boolean), i.name);
    assert.deepEqual(gaps({ productName: i.name, brand: '', sku: '', packSize: i.packs[0], alternativesOk: true }), [], i.name);
  }
});

test('the storage on the shelf is never warmer than the packing rules allow', () => {
  const wrong = CATALOGUE.filter((i) => classifyItem({ productName: i.name, declaredTemperature: i.temperature, declaredHazard: i.hazard }).temperature !== i.temperature);
  assert.deepEqual(wrong.map((i) => i.name), []);
});

test('price lists match by whole words', () => {
  const on = (id: string, productName: string) => isListed(CATALOGUE.find((i) => i.id === id)!, { productName });
  assert.equal(on('taq-dna-polymerase', 'Taq DNA Polymerase with buffer'), true);
  assert.equal(on('tris-acetate-edta-tae-buffer-50x', 'Taeniae antigen'), false);
  assert.equal(on('nitrile-gloves-medium', 'Nitrile gloves, medium'), true);
  assert.equal(on('nitrile-gloves-large', 'Nitrile gloves, medium'), false);
});

test('search finds by name, use and maker, and makers match other spellings', () => {
  assert.ok(searchShelf(CATALOGUE, 'gram stain').length);
  assert.ok(searchShelf(CATALOGUE, 'ecori neb').length === 0 && searchShelf(CATALOGUE, 'ecori england').length === 1);
  assert.equal(makes(CATALOGUE[0], supplierKey('NEB')), true);
  assert.equal(makes(CATALOGUE[0], supplierKey('Sigma-Aldrich')), true);
});
