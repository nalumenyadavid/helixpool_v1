/**
 * Recognise the same supplier under different spellings and brand names, so "thermofischer",
 * "Invitrogen" and "Thermo Fisher Scientific" all land in one pool.
 */

// `whole` aliases are short, so they must match a complete word.
const KNOWN: Array<{ key: string; whole?: string[]; names: string[] }> = [
  {
    key: 'thermofisher',
    whole: ['thermo'],
    names: ['thermofisher', 'invitrogen', 'appliedbiosystems', 'lifetechnologies', 'gibco', 'ambion'],
  },
  { key: 'idt', whole: ['idt'], names: ['integrateddna'] },
  { key: 'neb', whole: ['neb'], names: ['newenglandbiolabs'] },
  { key: 'merck', whole: ['sigma', 'merck'], names: ['sigmaaldrich', 'milliporesigma', 'millipore'] },
  { key: 'biorad', names: ['biorad'] },
  { key: 'eurofins', names: ['eurofins'] },
  { key: 'twist', whole: ['twist'], names: ['twistbio'] },
  { key: 'bgi', whole: ['bgi'], names: ['beijinggenomics'] },
  { key: 'genscript', names: ['genscript', 'genscrip'] },
  { key: 'genewiz', whole: ['azenta'], names: ['genewiz'] },
  { key: 'lgcbiosearch', whole: ['lgc'], names: ['biosearchtech'] },
  { key: 'carlroth', whole: ['roth'], names: ['carlroth'] },
  { key: 'carloerba', names: ['carloerba'] },
  { key: 'panreac', whole: ['itw'], names: ['panreac', 'applichem'] },
  { key: 'qiagen', names: ['qiagen', 'quiagen'] },
  { key: 'roche', whole: ['roche'], names: [] },
  { key: 'machereynagel', whole: ['macherey'], names: ['machereynagel'] },
  { key: 'solisbiodyne', whole: ['solis'], names: ['solisbiodyne'] },
  { key: 'serva', whole: ['serva'], names: [] },
  { key: 'eurogentec', names: ['eurogentec', 'kanekaeurogentec'] },
  { key: 'biomers', names: ['biomers'] },
  { key: 'metabion', names: ['metabion'] },
  { key: 'biolegio', names: ['biolegio'] },
  { key: 'tibmolbiol', names: ['tibmolbiol'] },
  { key: 'medix', whole: ['diaclone'], names: ['medixbiochemica'] },
  { key: 'synapticsystems', whole: ['sysy'], names: ['synapticsystems'] },
  { key: 'miltenyi', names: ['miltenyi'] },
  { key: 'exbio', whole: ['exbio'], names: [] },
  { key: 'genaxxon', names: ['genaxxon'] },
  { key: 'canvax', names: ['canvax'] },
  { key: 'adipogen', names: ['adipogen'] },
  { key: 'iba', whole: ['iba'], names: [] },
];

const FILLER =
  /\b(?:inc|incorporated|ltd|limited|llc|gmbh|ag|plc|corp|corporation|company|co|bv|international|scientific|eu|usa|uk)\b/g;

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** One or two typing mistakes in a long name; none in a short one. */
function closeEnough(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 7) return false;
  return editDistance(a, b) <= (shorter >= 11 ? 2 : 1);
}

export function supplierKey(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  const squashed = words.replace(/ /g, '');
  const trimmed = words.replace(FILLER, ' ').replace(/ /g, '') || squashed;
  const firstWord = words.split(' ')[0];

  for (const known of KNOWN) {
    if (known.whole?.includes(firstWord)) return known.key;
    if (known.names.some((n) => squashed.startsWith(n) || closeEnough(trimmed, n))) return known.key;
  }
  return trimmed;
}

export function findSupplier<T extends { id: number; name: string }>(
  name: string,
  suppliers: T[],
  aliases: Array<{ aliasKey: string; supplierId: number }>
): T | null {
  const key = supplierKey(name);
  if (!key) return null;
  const alias = aliases.find((a) => a.aliasKey === key);
  if (alias) return suppliers.find((s) => s.id === alias.supplierId) ?? null;
  const ordered = [...suppliers].sort((a, b) => a.id - b.id);
  const match =
    ordered.find((s) => supplierKey(s.name) === key) ??
    ordered.find((s) => closeEnough(supplierKey(s.name), key));
  if (!match) return null;
  // The matched supplier may itself have been merged into another one.
  const redirected = aliases.find((a) => a.aliasKey === supplierKey(match.name));
  return redirected ? suppliers.find((s) => s.id === redirected.supplierId) ?? match : match;
}
