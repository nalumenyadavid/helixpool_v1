import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOGUE } from './catalogue.ts';
import {
  blankDetails, checkSequence, detailsFrom, detectKind, facts, fasta, fieldsFor, hide, letters, readDetails, readSequences, repeats, ruleWords, seqGaps, sequenceCsv, splitDetails, summary, takeSequences, withDetails, type SeqDetails,
} from './sequence.ts';

const F = 'AGAGTTTGATCMTGGCTCAG';
const R = 'TACGGYTACCTTGTTACGACTT';

test('it spots sequence orders by name, and leaves ready-made products alone', () => {
  const kinds: Record<string, string> = {
    'Custom DNA primer, desalted, 25 nmol': 'primer', 'forward and reverse primers for blaKPC': 'primer', 'Biotinylated oligo': 'primer',
    'TaqMan probe for malaria': 'probe', 'qPCR probe FAM BHQ1': 'probe', 'Molecular beacon': 'probe', 'Dual-labelled qPCR probe, 100 nmol': 'probe',
    'siRNA against GAPDH': 'rna', 'sgRNA for CRISPR': 'rna', 'gBlock 500 bp': 'gene', 'Gene synthesis, cloned in a plasmid': 'gene', 'GFP fusion construct': 'gene', 'Gene fragment, synthetic, up to 500 bp': 'gene',
    'pUC19 plasmid': 'plasmid', 'pET-28a(+)': 'plasmid', 'pcDNA3.1': 'plasmid', 'T7 bacteriophage': 'phage', 'Phage display library': 'phage',
    [`F1 ${F}`]: 'primer',
  };
  for (const [name, kind] of Object.entries(kinds)) assert.equal(detectKind(name), kind, name);
  for (const name of ['Plasmid miniprep kit', 'Oligo(dT) primer', 'Random hexamer primers', 'Probe qPCR master mix, 2X', '16S rRNA universal primer pair (27F and 1492R)', 'Taq DNA polymerase', 'T4 DNA ligase', '100 bp DNA ladder', 'Petri dishes', 'Anti-FLAG antibody', 'pH meter', 'PBS tablets', 'Competent cells DH5a', 'Agarose', 'Phage T4 polynucleotide kinase', 'pH 7 buffer', 'Petroleum ether', '']) assert.equal(detectKind(name), null, name);
  const wrong = CATALOGUE.filter((i) => i.group !== 'Primers and DNA synthesis' && detectKind(i.name));
  assert.deepEqual(wrong.map((i) => i.name), []);
});

test('it reads FASTA, GenBank, tables and bare sequences', () => {
  assert.deepEqual(readSequences(`>27F forward\n${F.slice(0, 10)}\n${F.slice(10)}\n>1492R\n${R.toLowerCase()}\n`), [{ name: '27F forward', seq: F }, { name: '1492R', seq: R }]);
  assert.deepEqual(readSequences(`Name\tSequence\tScale\n27F\t${F}\t25 nmol\n1492R\t${R}\t25 nmol`), [{ name: '27F', seq: F }, { name: '1492R', seq: R }]);
  assert.deepEqual(readSequences(`"27F","${F}"\n1492R;${R}`).map((s) => s.name), ['27F', '1492R']);
  assert.deepEqual(readSequences(`27F ${F}\r\n${R}`), [{ name: '27F', seq: F }, { name: '', seq: R }]);
  assert.deepEqual(readSequences('LOCUS       pTEST   20 bp\nFEATURES\nORIGIN\n        1 acgtacgtac gtacgtacgt\n//\n'), [{ name: 'pTEST', seq: 'ACGTACGTACGTACGTACGT' }]);
  assert.deepEqual(readSequences('  1 ACGTACGTAC GTACGTACGT\n 21 TTTTACGTAC', true), [{ name: '', seq: 'ACGTACGTACGTACGTACGTTTTTACGTAC' }]);
  assert.deepEqual(readSequences('MKTAYIAKQR\nQISFVKSHFS', true), [{ name: '', seq: 'MKTAYIAKQRQISFVKSHFS' }]);
  assert.deepEqual(readSequences('please call me'), []);
});

test('label codes stay in the sequence but do not count as letters', () => {
  const probe = '/56-FAM/ACGTACGTACGTACGTAC/3BHQ_1/';
  assert.equal(letters(probe), 'ACGTACGTACGTACGTAC');
  assert.deepEqual(facts(probe), { length: 18, gc: 50 });
  assert.equal(readSequences(`P1, ${probe}`)[0].seq, probe);
  assert.equal(detectKind(`P1 ${probe}`), 'probe');
});

test('a pasted list gives one item for all primers and keeps the other lines', () => {
  const { rest, found } = takeSequences(`2 x Taq polymerase 500 U (M0273S) from NEB\n27F ${F}\n1492R: ${R}\nprobe1 /56-FAM/ACGTACGTACGTACGTAC/3BHQ_1/\nAgarose 500 g`);
  assert.equal(rest, '2 x Taq polymerase 500 U (M0273S) from NEB\nAgarose 500 g');
  assert.deepEqual(found.map((d) => [d.kind, d.seqs.map((s) => s.name)]), [['primer', ['27F', '1492R']], ['probe', ['probe1']]]);
  assert.equal(takeSequences(`Agarose\n>gene\n${'ACGT'.repeat(100)}`).found[0].kind, 'gene');
});

test('the questions fit the kind, and only what is missing is asked', () => {
  const d: SeqDetails = { ...blankDetails('primer'), fields: { scale: '25 nmol', purity: 'Desalted', supplied: 'Dry' } };
  assert.deepEqual(seqGaps(d), ['the sequence, or what it should target']);
  assert.deepEqual(seqGaps({ ...d, fields: { ...d.fields, target: 'KPC gene' } }), []);
  assert.deepEqual(seqGaps({ ...d, seqs: [{ name: 'F', seq: F }] }), []);
  const gene = blankDetails('gene');
  assert.ok(!fieldsFor(gene).some((f) => f.key === 'vector'));
  assert.ok(fieldsFor({ ...gene, fields: { form: 'Gene cloned in a plasmid' } }).some((f) => f.key === 'vector'));
  const asks = (fields: Record<string, string>) => fieldsFor({ ...gene, fields }).map((f) => f.key).filter((k) => ['host', 'codons'].includes(k));
  assert.deepEqual([asks({ input: 'DNA' }), asks({ input: 'Protein' })], [['codons'], ['host']]);
  assert.deepEqual(seqGaps({ ...blankDetails('plasmid'), fields: { type: 'A plasmid from a collection or catalogue', name: 'pUC19', supplied: 'Purified DNA', risk: 'No' } }), []);
});

test('it refuses wrong letters and warns about hard sequences', () => {
  const primer = { kind: 'primer' as const, fields: {} };
  assert.match(checkSequence({ name: 'a', seq: 'ACGTZJ' }, primer).error, /Z, J are not/);
  assert.match(checkSequence({ name: 'a', seq: '' }, primer).error, /Enter/);
  assert.equal(checkSequence({ name: 'a', seq: F }, primer).warn.length, 0);
  assert.equal(checkSequence({ name: 'a', seq: 'GGGGGGGGGGGGCCCCCCCC' }, primer).warn.length, 2);
  assert.match(checkSequence({ name: 'a', seq: 'MKTAYIAKQRQISFVKSHFSEEE' }, { kind: 'gene', fields: {} }).error, /choose Protein/);
  assert.equal(checkSequence({ name: 'a', seq: 'MKTAYIAKQRQISFVKSHFSEEE' }, { kind: 'gene', fields: { input: 'Protein' } }).error, '');
  assert.deepEqual(repeats([{ name: 'F', seq: F }, { name: 'f', seq: F }]), ['Two sequences are named "f".', 'One sequence is in the list twice.']);
});

test('what a browser sends is cleaned', () => {
  assert.equal(readDetails(null), null);
  assert.equal(readDetails({ kind: 'virus' }), null);
  const d = readDetails({ kind: 'gene', fields: { form: 'Linear DNA fragment', vector: 'pET', codons: 'nonsense', evil: 'x' }, seqs: [{ name: '', seq: 'acgt acgt' }], hidden: true })!;
  assert.deepEqual(d, { kind: 'gene', fields: { form: 'Linear DNA fragment' }, seqs: [{ name: 'Sequence 1', seq: 'ACGTACGT' }], hidden: true });
  assert.throws(() => readDetails({ kind: 'primer', seqs: [{ name: 'F', seq: 'HELLO!' }] }), /^Error: F: /);
  assert.throws(() => readDetails({ kind: 'primer', seqs: Array(201).fill({ seq: F }) }), /200/);
  assert.throws(() => readDetails({ kind: 'plasmid', seqs: [{ seq: 'ACGT'.repeat(60_000) }] }), /letters/);
});

test('hidden sequences and messages never show a base', () => {
  const d: SeqDetails = { ...blankDetails('primer'), fields: { scale: '25 nmol' }, seqs: [{ name: 'KPC-F', seq: F }, { name: 'KPC-R', seq: R }], hidden: true };
  const shown = JSON.stringify(hide(d)) + summary(hide(d)) + summary(d);
  assert.ok(!shown.includes(F) && !shown.includes('KPC'));
  assert.equal(summary(hide(d)), summary(d));
  assert.equal(summary(d), '2 sequences, 20 to 22 bases each; Amount of each: 25 nmol');
});

test('downloads and pool notes keep every sequence', () => {
  const d: SeqDetails = { ...blankDetails('gene'), seqs: [{ name: 'g', seq: 'ACGT'.repeat(40) }] };
  assert.deepEqual(readSequences(fasta(d)), d.seqs);
  assert.match(sequenceCsv(d), /"g","(ACGT)+","160","50"/);
  const note = withDetails('Call first', d);
  assert.equal(splitDetails(note).note, 'Call first');
  assert.deepEqual(readSequences(splitDetails(note).details), d.seqs);
  assert.deepEqual(splitDetails('plain'), { note: 'plain', details: '' });
  assert.equal(splitDetails(withDetails('', d)).note, '');
});

test('rules see what the item really is', () => {
  assert.match(ruleWords({ ...blankDetails('gene'), fields: { form: 'Gene cloned in a plasmid', supplied: 'Bacteria in glycerol' } }), /plasmid bacterial strain/);
  assert.match(ruleWords({ ...blankDetails('phage'), fields: { type: 'An engineered phage' } }), /genetically modified/);
  assert.equal(ruleWords(null), '');
});

test('names and labels fill in what they already say', () => {
  assert.deepEqual(detailsFrom('plasmid', 'pET-28a(+) plasmid').fields, { name: 'pET-28a(+)' });
  assert.deepEqual(detailsFrom('phage', 'T7 bacteriophage').fields, { name: 'T7' });
  assert.deepEqual(detailsFrom('plasmid', 'Plasmid from a collection').fields, {});
  assert.deepEqual(takeSequences('P1 /56-FAM/ACGTACGTACGTACGTAC/3BHQ_1/').found[0].fields, { dye: 'FAM', quencher: 'BHQ-1' });
});
