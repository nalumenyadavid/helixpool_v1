/**
 * Items made to a sequence: primers, probes, RNA oligos, genes, plasmids and phages. Spots them by name,
 * says what a maker must know, and reads and checks the sequences. Plain rules, so it works at once and
 * sends nothing to an AI service. The lab can always correct the guess.
 */
import { csvSafeCell } from './csv.ts';

export const SEQ_KINDS = ['primer', 'probe', 'rna', 'gene', 'plasmid', 'phage'] as const;
export type SeqKind = (typeof SEQ_KINDS)[number];
export const SEQ_LABELS: Record<SeqKind, string> = {
  primer: 'Primers or DNA oligos', probe: 'Labelled probes', rna: 'RNA oligos: siRNA, guide RNA', gene: 'Gene construct or DNA fragment', plasmid: 'Plasmid', phage: 'Phage',
};

export interface Seq { name: string; seq: string }
export interface SeqDetails {
  kind: SeqKind;
  /** Answers by field key. */
  fields: Record<string, string>;
  seqs: Seq[];
  /** Sellers see only the number, length and GC until the lab orders from them. */
  hidden: boolean;
}
/** What a seller sees of a hidden sequence. */
export interface SeqFacts { length: number; gc: number | null }
export type SeqShown = SeqDetails & { facts?: SeqFacts[] };

// ---------------------------------------------------------------- what to ask

export interface SeqField { key: string; label: string; options?: string[]; hint?: string; need?: boolean; /** Asked when any of these answers was given. */ when?: Array<[string, string[]]> }
const ADVISE = 'Not sure, please advise';
const AMOUNTS = ['25 nmol', '50 nmol', '100 nmol', '250 nmol', '1 µmol', ADVISE];
const PURITY = ['Desalted', 'Cartridge', 'HPLC', 'PAGE', ADVISE];
const SUPPLIED = ['Dry', 'In TE buffer, 100 µM', 'In water, 100 µM'];
const RESISTANCE = ['Ampicillin', 'Kanamycin', 'Chloramphenicol', 'Spectinomycin', 'Other, see the notes', ADVISE];
const RISK: SeqField = {
  key: 'risk', label: 'Does it come from, or code for part of, a pathogen or a toxin?', options: ['No', 'Yes', 'Not sure'], need: true,
  hint: 'Makers check this themselves and may ask who you are and what it is for.',
};
const TARGET: SeqField = { key: 'target', label: 'No sequence yet? Say what it should target', hint: 'Gene, organism and accession number, so the seller can design it.' };
const NOTES: SeqField = { key: 'notes', label: 'Anything else the maker should know' };

export const SEQ_FIELDS: Record<SeqKind, SeqField[]> = {
  primer: [
    { key: 'use', label: 'What the primers are for', options: ['PCR', 'qPCR', 'Sequencing', 'Cloning', 'Mutagenesis', 'Genotyping', 'LAMP', 'Next-generation sequencing', 'Other'] },
    { key: 'scale', label: 'Amount of each', options: AMOUNTS, need: true },
    { key: 'purity', label: 'Purification', options: PURITY, need: true, hint: 'Desalted suits most PCR. Choose HPLC or PAGE for long or modified primers.' },
    { key: 'supplied', label: 'Supplied', options: SUPPLIED, need: true },
    { key: 'mods', label: 'Modifications', hint: 'For example 5′ phosphate, 5′ biotin or a dye, and on which primer.' },
    TARGET, NOTES,
  ],
  probe: [
    { key: 'type', label: 'Type of probe', options: ['Hydrolysis (TaqMan type)', 'Hydrolysis with MGB', 'Molecular beacon', 'FISH', 'LNA probe', 'Capture or blotting', 'Other'], need: true },
    { key: 'dye', label: '5′ label', options: ['FAM', 'HEX', 'VIC', 'TET', 'JOE', 'ROX', 'Cy3', 'Cy5', 'Texas Red', 'Biotin', 'Other, see the notes', 'None'], need: true },
    { key: 'quencher', label: '3′ quencher or label', options: ['BHQ-1', 'BHQ-2', 'BHQ-3', 'TAMRA', 'MGB with quencher', 'Iowa Black', 'Biotin', 'Other, see the notes', 'None', ADVISE], need: true },
    { key: 'scale', label: 'Amount of each', options: AMOUNTS, need: true },
    { key: 'purity', label: 'Purification', options: PURITY, need: true, hint: 'HPLC is usual for labelled probes.' },
    { key: 'machine', label: 'qPCR machine', hint: 'So the dye fits its channels.' },
    TARGET, NOTES,
  ],
  rna: [
    { key: 'type', label: 'Type', options: ['siRNA duplex', 'Guide RNA (sgRNA)', 'crRNA and tracrRNA', 'miRNA mimic or inhibitor', 'Antisense oligo', 'Other RNA oligo'], need: true },
    { key: 'scale', label: 'Amount of each', options: ['2 nmol', '5 nmol', '10 nmol', '20 nmol', '100 nmol', ADVISE], need: true },
    { key: 'purity', label: 'Purification', options: PURITY, need: true },
    { key: 'mods', label: 'Modifications', hint: 'For example 2′-O-methyl ends or phosphorothioate bonds.' },
    TARGET, NOTES,
  ],
  gene: [
    { key: 'form', label: 'What you want back', options: ['Linear DNA fragment', 'Gene cloned in a plasmid', ADVISE], need: true },
    { key: 'vector', label: 'Vector', hint: 'For example pET-28a(+). Say so if you will send your own.', need: true, when: [['form', ['Gene cloned in a plasmid']]] },
    { key: 'sites', label: 'Cloning sites, tags and direction', when: [['form', ['Gene cloned in a plasmid', ADVISE]]] },
    { key: 'resistance', label: 'Antibiotic resistance', options: RESISTANCE, when: [['form', ['Gene cloned in a plasmid']]] },
    { key: 'input', label: 'Your sequence is', options: ['DNA', 'Protein'], need: true },
    { key: 'host', label: 'Organism that will express it', hint: 'For example E. coli or HEK293. Needed to choose the codons.', when: [['codons', ['Optimise for the host']], ['input', ['Protein']]], need: true },
    { key: 'codons', label: 'Codons', options: ['Keep exactly as I send it', 'Optimise for the host'], need: true, when: [['input', ['DNA']]] },
    { key: 'amount', label: 'Amount', hint: 'For example 4 µg. Leave empty for the maker’s usual amount.' },
    { key: 'supplied', label: 'Supplied as', options: ['Dry DNA', 'DNA in buffer', 'Bacteria in glycerol', ADVISE] },
    { key: 'source', label: 'Organism the gene comes from', need: true },
    RISK, TARGET, NOTES,
  ],
  plasmid: [
    { key: 'type', label: 'What you need', options: ['A plasmid from a collection or catalogue', 'My insert cloned into a vector', 'More DNA of my own plasmid'], need: true },
    { key: 'name', label: 'Plasmid name and number', hint: 'For example pUC19, or a collection number.', need: true },
    { key: 'insert', label: 'Insert, and where it goes', need: true, when: [['type', ['My insert cloned into a vector']]] },
    { key: 'resistance', label: 'Antibiotic resistance', options: RESISTANCE },
    { key: 'strain', label: 'Host strain', hint: 'For example DH5α.' },
    { key: 'supplied', label: 'Supplied as', options: ['Purified DNA', 'Bacteria in a stab', 'Bacteria in glycerol', ADVISE], need: true },
    { key: 'amount', label: 'Amount', hint: 'For example 10 µg, or 1 mg free of endotoxin.' },
    RISK, NOTES,
  ],
  phage: [
    { key: 'type', label: 'What you need', options: ['A known phage from a collection', 'A phage display library', 'An engineered phage', 'Phage DNA only', 'A mix of phages'], need: true },
    { key: 'name', label: 'Phage name and collection number', hint: 'For example T4, or a collection number.', need: true },
    { key: 'strain', label: 'Host bacteria and strain', need: true },
    { key: 'change', label: 'What is changed or displayed', need: true, when: [['type', ['An engineered phage']]] },
    { key: 'titre', label: 'Titre and volume', hint: 'For example 1 mL at 10⁹ PFU per mL.' },
    { key: 'life', label: 'Life cycle', options: ['Lytic', 'Temperate', 'Not known'] },
    { key: 'hostToo', label: 'Do you need the host strain as well?', options: ['No, we have it', 'Yes'] },
    RISK, NOTES,
  ],
};
/** Kinds that cannot be made without a sequence, or a target to design for. */
const NEEDS_SEQUENCE: SeqKind[] = ['primer', 'probe', 'rna', 'gene'];
export const canDesign = (kind: SeqKind) => NEEDS_SEQUENCE.includes(kind);
/** Makers that commonly supply each kind. Only used to find which checked distributors to ask. */
export const SEQ_MAKERS: Record<SeqKind, string[]> = {
  primer: ['Inqaba Biotec', 'Integrated DNA Technologies', 'Eurofins Genomics', 'Thermo Fisher Scientific', 'Merck (Sigma-Aldrich)', 'GenScript'],
  probe: ['Inqaba Biotec', 'Integrated DNA Technologies', 'Eurofins Genomics', 'Thermo Fisher Scientific', 'Merck (Sigma-Aldrich)', 'GenScript'],
  rna: ['Integrated DNA Technologies', 'Eurofins Genomics', 'Thermo Fisher Scientific', 'Merck (Sigma-Aldrich)', 'GenScript'],
  gene: ['Integrated DNA Technologies', 'Eurofins Genomics', 'Thermo Fisher Scientific', 'GenScript'],
  plasmid: ['GenScript', 'Thermo Fisher Scientific', 'New England Biolabs'],
  phage: ['New England Biolabs'],
};
/** Found on price lists too: a seller that lists custom primers can quote for them. */
export const listsKind = (kind: SeqKind, productName: string) => detectKind(productName) === kind;

const asked = (f: SeqField, fields: Record<string, string>) => !f.when || f.when.some(([key, answers]) => answers.includes(fields[key] ?? ''));
export const fieldsFor = (d: Pick<SeqDetails, 'kind' | 'fields'>) => SEQ_FIELDS[d.kind].filter((f) => asked(f, d.fields));
export const blankDetails = (kind: SeqKind): SeqDetails => ({ kind, fields: {}, seqs: [], hidden: false });

/** Correct the kind, and keep the answers that still make sense. */
export function changeKind(d: SeqDetails | null, kind: SeqKind): SeqDetails {
  const old = d?.fields ?? {};
  return { kind, seqs: d?.seqs ?? [], hidden: d?.hidden ?? false, fields: Object.fromEntries(SEQ_FIELDS[kind].filter((f) => old[f.key] && (!f.options || f.options.includes(old[f.key]))).map((f) => [f.key, old[f.key]])) };
}

/** What the maker would have to ask before quoting. */
export function seqGaps(d: SeqDetails): string[] {
  const missing = fieldsFor(d).filter((f) => f.need && !d.fields[f.key]).map((f) => f.label.toLowerCase().replace(/\?$/, ''));
  if (canDesign(d.kind) && d.seqs.length === 0 && !d.fields.target) missing.unshift('the sequence, or what it should target');
  return missing;
}

// ---------------------------------------------------------------- spotting them

/** Products that name a primer, plasmid or phage but are bought off the shelf. */
const READY_MADE = /\b(?:kits?|preps?|purification|master ?mix|mastermix|ladders?|markers?|polymerase|ligase|kinase|enzymes?|buffers?|gels?|plates?|tips?|tubes?|antibod(?:y|ies)|beads?|columns?|software|books?|sonicator|oligo ?\(?dt\)?|random (?:hexamers?|primers?)|universal primers?|competent|electroporat\w*|transfection)\b/i;
const NAMED: Array<[SeqKind, RegExp]> = [
  ['phage', /\b(?:bacterio)?phages?\b|\bphagemids?\b/i],
  ['probe', /\b(?:taqman|hydrolysis|dual[- ]?labell?ed|labell?ed|fluorescent|fish|molecular beacons?|mgb|lna|qpcr|bhq-?\d?)\b.*\bprobes?\b|\bprobes?\b.*\b(?:qpcr|fam|hex|vic|cy[35]|rox|bhq-?\d?|tamra|mgb|taqman|fish)\b|\b(?:dna|custom|oligo) probes?\b|\bmolecular beacons?\b/i],
  ['rna', /\b(?:sirna|shrna oligos?|sgrna|grna|crrna|tracrrna|guide rnas?|mirna (?:mimics?|inhibitors?)|antisense oligos?|(?:custom )?rna oligos?|rna oligonucleotides?)\b/i],
  ['gene', /\b(?:gblocks?|gene (?:synthesis|constructs?|fragments?|inserts?|strings?)|synthetic (?:genes?|dna)|dna (?:synthesis|fragments?|constructs?)|(?:expression|fusion|reporter) constructs?|orf clones?|cdna clones?|codon[- ]optimi[sz]ed)\b/i],
  ['plasmid', /\b(?:plasmids?|cloning vectors?|expression vectors?|(?:lentiviral|shuttle|binary) vectors?)\b/i],
  ['primer', /\b(?:primers?|oligos?|oligonucleotides?|amplimers?)\b/i],
];
/** Plasmid names as they are written, so capitals count: pET-28a, but not Petri. */
const PLASMID_NAME = /\bp(?:UC|ET|cDNA|CDNA|BR|GEX|BAD|LKO|GEM|Bluescript|ACYC|X330|X459|EGFP|CMV|QE|MAL|RSET|Lenti|AAV|CR)[-\d.(A-Z]/;
const LETTERS = 'ACGTUNRYKMSWBDHV';
const RUN = new RegExp(`(?:^|[\\s:,;=|\\t"'])(?:5['′]?-)?((?:/[^/\\s]{1,24}/|\\[[^\\]\\s]{1,24}\\])*[${LETTERS}]{12,}(?:(?:/[^/\\s]{1,24}/|\\[[^\\]\\s]{1,24}\\]|\\*)?[${LETTERS}]*)*(?:-3['′]?)?)(?=$|[\\s,;|\\t"'])`, 'i');

/** The kind of sequence order this looks like, or null. */
export function detectKind(productName: string, note = ''): SeqKind | null {
  const text = productName.replace(/[_]/g, ' ');
  if (READY_MADE.test(text)) return null;
  const named = NAMED.find(([, re]) => re.test(text));
  if (named) return named[0];
  if (PLASMID_NAME.test(text)) return 'plasmid';
  const run = `${productName} ${note}`.match(RUN)?.[1];
  return run ? kindOfSequence(run) : null;
}
/** From the sequence alone: labels mean a probe, U means RNA, and long means a gene. */
const looksProtein = (bare: string) => new RegExp(`[^${LETTERS}]`).test(bare) && /^[A-Z]+$/.test(bare);
function kindOfSequence(seq: string, name = ''): SeqKind {
  if (/probe/i.test(name) || /FAM|HEX|VIC|BHQ|TAMRA|Cy[35]|ROX|MGB|IABk/i.test(seq.replace(new RegExp(`[${LETTERS}]{12,}`, 'gi'), ' '))) return 'probe';
  const bare = letters(seq);
  if (looksProtein(bare)) return 'gene';
  if (/U/i.test(bare) && !/T/i.test(bare)) return 'rna';
  return bare.length > 200 ? 'gene' : 'primer';
}

// ---------------------------------------------------------------- reading sequences

export const MAX_SEQS = 200;
export const MAX_LETTERS = 200_000;

/** Only the bases or amino acids: without label codes such as /56-FAM/ or [Phos], bond marks and end marks. */
export const letters = (seq: string) => seq.replace(/\/[^/\s]{1,24}\/|\[[^\]\s]{1,24}\]/g, '').replace(/[*\s\d-]/g, '').toUpperCase();
const tidy = (seq: string) => {
  const s = seq.replace(/^5['′]?-|-3['′]?$/g, '').replace(/\s+/g, '');
  return s.includes('/') || s.includes('[') ? s : s.toUpperCase();
};
export function facts(seq: string, protein = false): SeqFacts {
  const s = letters(seq);
  const known = s.replace(/[^ACGTU]/g, '').length;
  return { length: s.length, gc: protein || known === 0 ? null : Math.round((s.replace(/[^GC]/g, '').length / known) * 100) };
}

/**
 * Read pasted or uploaded text: FASTA, GenBank, a table of names and sequences, or bare sequences.
 * `whole` joins bare lines into one long sequence, as a gene is often wrapped over many lines.
 */
export function readSequences(text: string, whole = false): Seq[] {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^LOCUS\s/m.test(clean) && /^ORIGIN/m.test(clean)) {
    return clean.split(/^\/\/\s*$/m).flatMap((record) => {
      const body = record.split(/^ORIGIN.*$/m)[1];
      return body ? [{ name: record.match(/^LOCUS\s+(\S+)/m)?.[1] ?? '', seq: tidy(body.replace(/[\d\s]/g, '')) }] : [];
    });
  }
  if (/^\s*>/m.test(clean)) {
    return clean.slice(clean.search(/^\s*>/m)).split(/^\s*>/m).slice(1).map((r) => {
      const [name, ...rest] = r.split('\n');
      return { name: name.trim().slice(0, 80), seq: tidy(rest.join('')) };
    }).filter((s) => s.seq);
  }
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  // A name and a sequence on one line. The sequence is the longest cell that looks like one.
  const rows = lines.map((line) => {
    const cells = line.split(/\t|,|;/).length > 1 ? line.split(/\t|,|;/) : line.split(/\s+/);
    const parts = cells.map((c) => c.trim().replace(/^"|"$/g, ''));
    const at = parts.reduce((best, c, i) => (isSequence(c) && letters(c).length > letters(parts[best] ?? '').length ? i : best), -1);
    return { line, name: at > 0 ? parts.slice(0, at).join(' ').replace(/[:=]$/, '').trim().slice(0, 80) : '', seq: at >= 0 ? tidy(parts[at]) : '' };
  });
  // A gene over many lines, or in blocks of ten letters.
  const bare = lines.every((l) => /^[\d\sA-Z*]+$/i.test(l));
  if (whole && bare && !rows.some((r) => /[a-z]/i.test(r.name) && !isSequence(r.name.replace(/[\d\s]/g, '')))) return [{ name: '', seq: tidy(clean.replace(/[\d\s]/g, '')) }].filter((s) => s.seq);
  return rows.filter((r) => r.seq).map(({ name, seq }) => ({ name, seq }));
}
const isSequence = (cell: string) => { const s = letters(cell.replace(/^5['′]?-|-3['′]?$/g, '')); return s.length >= 5 && new RegExp(`^[${LETTERS}]+$`).test(s); };

/**
 * Take the sequences out of a pasted shopping list, so ten primers become one item with ten sequences.
 * Lines that name another product, a price or a seller stay in the list.
 */
export function takeSequences(text: string): { rest: string; found: SeqDetails[] } {
  if (/^\s*>/m.test(text) || /^LOCUS\s/m.test(text)) {
    const start = text.search(/^\s*>|^LOCUS\s/m);
    return { rest: text.slice(0, start), found: grouped(readSequences(text.slice(start))) };
  }
  const rest: string[] = [];
  const seqs: Seq[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(RUN);
    const [before, after] = (m ? [line.slice(0, line.indexOf(m[1])), line.slice(line.indexOf(m[1]) + m[1].length)] : ['', '']).map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/[\s,;:|=\t"]+/g, ' ').trim());
    const name = before || after;
    if (/^\W*(?:name|primer|oligo|probe|id)\b.*\bseq/i.test(line) && !m) continue;
    if (m && before.length <= 60 && after.length <= 60 && !/[$]|\b(?:usd|from|qty|cat)\b|\b\d+\s?[x×]\s/i.test(`${before} ${after}`)) seqs.push({ name, seq: tidy(m[1]) });
    else rest.push(line);
  }
  return { rest: rest.join('\n'), found: grouped(seqs) };
}
/** An empty form, with the plasmid or phage name when the product name gives it. */
export function detailsFrom(kind: SeqKind, productName: string): SeqDetails {
  const name = kind === 'plasmid' ? productName.match(new RegExp(`${PLASMID_NAME.source}[-\\w.()+]*`))?.[0] : kind === 'phage' ? productName.match(/\b(?:T[1-7]|M13(?:KE|KO7)?|P1|MS2|lambda|phiX174)\b/i)?.[0] : '';
  return { ...blankDetails(kind), fields: name ? { name } : {} };
}
/** The dye and quencher written into a probe, such as /56-FAM/ and /3BHQ_1/. */
function labelsIn(seq: string): Record<string, string> {
  const codes = (seq.match(/\/[^/\s]+\/|\[[^\]\s]+\]/g) ?? []).join(' ');
  const pick = (key: string) => SEQ_FIELDS.probe.find((f) => f.key === key)!.options!.find((o) => /^[A-Z][A-Za-z]*-?\d?$/.test(o) && codes.replace(/[_-]/g, '').toUpperCase().includes(o.replace('-', '').toUpperCase()) && !['Biotin', 'None'].includes(o));
  return Object.fromEntries([['dye', pick('dye')], ['quencher', pick('quencher')]].filter((x): x is [string, string] => Boolean(x[1])));
}
/** Add sequences, and note what they say: DNA or protein for a gene, the labels for a probe. */
export function withSequences(d: SeqDetails, more: Seq[]): SeqDetails {
  const input = d.kind !== 'gene' ? '' : more.some((s) => looksProtein(letters(s.seq))) ? 'Protein' : d.fields.input || 'DNA';
  return { ...d, seqs: [...d.seqs, ...more], fields: { ...(d.kind === 'probe' && more[0] ? labelsIn(more[0].seq) : {}), ...d.fields, ...(input ? { input } : {}) } };
}
const grouped = (seqs: Seq[]): SeqDetails[] => SEQ_KINDS.flatMap((kind) => {
  const mine = seqs.filter((s) => kindOfSequence(s.seq, s.name) === kind);
  return mine.length ? [withSequences(blankDetails(kind), mine)] : [];
});
export const nameFor = (kind: SeqKind) => ({ primer: 'Custom DNA primers', probe: 'Custom labelled probes', rna: 'Custom RNA oligos', gene: 'Gene synthesis', plasmid: 'Plasmid', phage: 'Phage' })[kind];

// ---------------------------------------------------------------- checks

/** Problems that stop an order, and things worth a second look. */
export function checkSequence(s: Seq, d: Pick<SeqDetails, 'kind' | 'fields'>): { error: string; warn: string[] } {
  const protein = d.kind === 'gene' && d.fields.input === 'Protein';
  const text = letters(s.seq);
  const bad = [...new Set(text.replace(protein ? /[ACDEFGHIKLMNPQRSTVWYX]/g : new RegExp(`[${LETTERS}]`, 'g'), ''))];
  if (!text) return { error: 'Enter the sequence.', warn: [] };
  if (bad.length) return { error: `${bad.slice(0, 5).join(', ')} ${bad.length === 1 ? 'is' : 'are'} not ${protein ? 'an amino acid letter' : 'a DNA or RNA letter'}.${!protein && d.kind === 'gene' ? ' If this is a protein, choose Protein above.' : ''}`, warn: [] };
  const warn: string[] = [];
  const { length, gc } = facts(s.seq, protein);
  if (!protein && /U/.test(text) && /T/.test(text)) warn.push('It mixes T and U. Check whether you want DNA or RNA.');
  else if (/U/.test(text) && (d.kind === 'primer' || d.kind === 'gene')) warn.push('It contains U, which is an RNA letter.');
  if (d.kind === 'primer' || d.kind === 'probe') {
    if (length < 15) warn.push('Short: most are 18 to 30 letters.');
    if (length > 100) warn.push('Longer than 100 letters. It costs more, and a DNA fragment may suit better.');
  }
  if (gc !== null && length >= 15 && (gc < 25 || gc > 70)) warn.push(`${gc}% GC is ${gc < 25 ? 'low' : 'high'}, and may be hard to ${d.kind === 'gene' ? 'make' : 'use'}.`);
  if (!protein && /([ACGTU])\1{9}/.test(text)) warn.push('One letter repeats ten times or more, which makers may refuse.');
  return { error: '', warn };
}
/** Names that repeat, and the same sequence twice. */
export function repeats(seqs: Seq[]): string[] {
  const twice = (list: string[]) => [...new Set(list.filter((x, i) => x && list.indexOf(x) !== i))];
  const same = twice(seqs.map((s) => letters(s.seq))).length;
  return [
    ...twice(seqs.map((s) => s.name.toLowerCase())).slice(0, 3).map((n) => `Two sequences are named "${n}".`),
    ...(same ? [`${same === 1 ? 'One sequence is' : `${same} sequences are`} in the list twice.`] : []),
  ];
}

/** Everything that still stops this item from being sent. */
export const seqProblems = (d: SeqDetails): string[] => [
  ...seqGaps(d), ...d.seqs.flatMap((s, i) => (checkSequence(s, d).error ? [`a correction in ${s.name || `sequence ${i + 1}`}`] : [])),
];

/** Read what a browser sent. Throws a plain message. Unknown fields and answers are dropped. */
export function readDetails(value: unknown): SeqDetails | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const kind = SEQ_KINDS.find((k) => k === v.kind);
  if (!kind) return null;
  const given = (v.fields && typeof v.fields === 'object' ? v.fields : {}) as Record<string, unknown>;
  const all: Record<string, string> = {};
  for (const f of SEQ_FIELDS[kind]) {
    const answer = typeof given[f.key] === 'string' ? (given[f.key] as string).trim().slice(0, 500) : '';
    if (answer && (!f.options || f.options.includes(answer))) all[f.key] = answer;
  }
  // An answer to a question that no longer applies must not reach the maker.
  const fields = Object.fromEntries(SEQ_FIELDS[kind].filter((f) => all[f.key] && asked(f, all)).map((f) => [f.key, all[f.key]]));
  const list = Array.isArray(v.seqs) ? v.seqs : [];
  if (list.length > MAX_SEQS) throw new Error(`Put up to ${MAX_SEQS} sequences in one item.`);
  const seqs = list.map((s, i) => {
    const r = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    return { name: (typeof r.name === 'string' ? r.name.trim().slice(0, 80) : '') || `Sequence ${i + 1}`, seq: typeof r.seq === 'string' ? tidy(r.seq.slice(0, MAX_LETTERS + 1000)) : '' };
  });
  if (seqs.reduce((n, s) => n + s.seq.length, 0) > MAX_LETTERS) throw new Error(`One item can hold up to ${MAX_LETTERS.toLocaleString('en-GB')} letters. Split it into more items.`);
  for (const s of seqs) {
    const { error } = checkSequence(s, { kind, fields });
    if (error) throw new Error(`${s.name}: ${error}`);
  }
  return { kind, fields, seqs, hidden: v.hidden === true };
}

// ---------------------------------------------------------------- showing them

const span = (n: number[]) => (Math.min(...n) === Math.max(...n) ? `${n[0].toLocaleString('en-GB')}` : `${Math.min(...n).toLocaleString('en-GB')} to ${Math.max(...n).toLocaleString('en-GB')}`);
export const isProtein = (d: Pick<SeqDetails, 'kind' | 'fields'>) => d.kind === 'gene' && d.fields.input === 'Protein';
/** "4 sequences, 20 to 24 letters each". Never the sequence itself. */
export function sizeText(d: SeqShown): string {
  const list = d.facts ?? d.seqs.map((s) => facts(s.seq, isProtein(d)));
  if (list.length === 0) return '';
  return `${list.length} ${list.length === 1 ? 'sequence' : 'sequences'}, ${span(list.map((f) => f.length))} ${isProtein(d) ? 'amino acids' : 'bases'}${list.length > 1 ? ' each' : ''}`;
}
/** The answers in one line, for messages, papers and lists. Safe to email: it holds no sequence. */
export const summary = (d: SeqShown) =>
  [sizeText(d), ...fieldsFor(d).filter((f) => d.fields[f.key]).map((f) => `${f.label.replace(/\?$/, '')}: ${d.fields[f.key]}`)].filter(Boolean).join('; ');
/** Free text with any run of bases taken out, for places that must not carry a sequence. */
export const noBases = (text: string) => text.replace(/[ACGTUN]{12,}/gi, '(sequence)');
export function hide(d: SeqDetails): SeqShown {
  return { ...d, fields: Object.fromEntries(Object.entries(d.fields).map(([k, v]) => [k, noBases(v)])), seqs: [], facts: d.seqs.map((s) => facts(s.seq, isProtein(d))) };
}
export const fasta = (d: Pick<SeqDetails, 'seqs'>) => d.seqs.map((s) => `>${s.name}\n${s.seq.replace(/(.{70})(?=.)/g, '$1\n')}`).join('\n');
export const sequenceCsv = (d: Pick<SeqDetails, 'kind' | 'fields' | 'seqs'>) =>
  [['Name', 'Sequence', 'Length', 'GC %'], ...d.seqs.map((s) => { const f = facts(s.seq, isProtein(d)); return [s.name, s.seq, f.length, f.gc ?? '']; })].map((r) => r.map(csvSafeCell).join(',')).join('\r\n');

/** Words that make the storage, customs and permit rules see what the item really is. */
export function ruleWords(d: SeqDetails | null | undefined): string {
  if (!d) return '';
  const live = /bacteria/i.test(d.fields.supplied ?? '') || d.fields.hostToo === 'Yes' ? ' bacterial strain' : '';
  const words = {
    primer: 'primers', probe: 'fluorescent probe', rna: 'RNA oligonucleotide', plasmid: 'plasmid',
    gene: d.fields.form === 'Gene cloned in a plasmid' ? 'plasmid' : 'gene fragment',
    phage: `bacteriophage${d.fields.type === 'An engineered phage' || d.fields.type === 'A phage display library' ? ' genetically modified' : ''}`,
  }[d.kind];
  return ` ${words}${live}`;
}

// ---------------------------------------------------------------- the weekly pool

// A pool item keeps these details inside its note, under this line, so the database needs no new column.
const MARK = '--- For the maker ---';
export function withDetails(note: string, d: SeqDetails | null | undefined): string {
  if (!d) return note;
  return [note, MARK, `${SEQ_LABELS[d.kind]}. ${summary(d)}`, ...(d.seqs.length ? [fasta(d)] : [])].filter(Boolean).join('\n');
}
/** A pool item is known by its name alone, so the name must say what it is. */
export function poolName(name: string, d: SeqDetails | null | undefined): string {
  const word = { primer: 'primers', probe: 'probe', rna: 'RNA oligo', gene: d?.fields.form === 'Gene cloned in a plasmid' ? 'gene in a plasmid' : 'gene fragment', plasmid: 'plasmid', phage: d && /genetically/.test(ruleWords(d)) ? 'genetically modified phage' : 'phage' };
  const add = d ? word[d.kind] + (/strain/.test(ruleWords(d)) ? ', bacterial strain' : '') : '';
  return !add || noBases(name).toLowerCase().includes(add.toLowerCase()) ? name : `${noBases(name).slice(0, 150)} (${add})`;
}
/** What a pool stores for an item, from what the browser sent. */
export function forPool(line: { productName: string; note: string }, value: unknown, draft: boolean): { productName: string; note: string } {
  const d = readDetails(value);
  if (!d) return line;
  const missing = draft ? [] : seqGaps(d);
  if (missing.length) throw new Error(`"${line.productName}" still needs: ${missing.join(', ')}.`);
  return { productName: poolName(line.productName, d), note: withDetails(splitDetails(line.note).note, d) };
}
export function splitDetails(note: string): { note: string; details: string } {
  const at = note.indexOf(MARK);
  return at < 0 ? { note, details: '' } : { note: note.slice(0, at).trim(), details: note.slice(at + MARK.length).trim() };
}
