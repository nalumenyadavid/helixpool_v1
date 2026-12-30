/**
 * Which Ugandan papers an item is likely to need, in plain words.
 *
 * Guidance, not a legal decision: it asks a person to check and never clears an item by itself.
 * `confirmed` marks rules read on an official page on 29 December 2026. The rest come from the
 * guidance notes supplied to the project and must be confirmed with the authority named.
 */

export type EndUse = 'research' | 'teaching' | 'diagnostic' | 'resale' | 'unknown';
export const END_USES: EndUse[] = ['unknown', 'research', 'teaching', 'diagnostic', 'resale'];
export const END_USE_LABELS: Record<EndUse, string> = {
  unknown: 'Choose one',
  research: 'Research only',
  teaching: 'Teaching',
  diagnostic: 'Testing patients or animals',
  resale: 'Resale',
};

export interface Permit {
  id: string;
  title: string;
  authority: string;
  website: string;
  /** `required` stops the order until someone records the permit; `carry` is a paper to have ready. */
  level: 'required' | 'carry';
  why: string;
  todo: string;
  confirmed: boolean;
}

interface Rule extends Permit {
  applies: (item: { text: string; endUse: EndUse; hazard: string }) => boolean;
}

const AUTHORITY = {
  nda: ['National Drug Authority (NDA)', 'https://www.nda.or.ug'],
  uncst: ['Uganda National Council for Science and Technology (UNCST)', 'https://www.uncst.go.ug'],
  maaif: ['Ministry of Agriculture (MAAIF)', 'https://www.agriculture.go.ug'],
  nema: ['National Environment Management Authority (NEMA)', 'https://www.nema.go.ug'],
  osh: ['Department of Occupational Safety and Health', 'https://www.mglsd.go.ug'],
  aec: ['Atomic Energy Council', 'https://www.atomiccouncil.go.ug'],
} as const;
const by = (key: keyof typeof AUTHORITY) => ({ authority: AUTHORITY[key][0], website: AUTHORITY[key][1] });

const SYNTHETIC = /\b(?:primers?|oligos?|oligonucleotides?|gblocks?|gene (?:fragments?|inserts?|synthesis)|synthetic (?:gene|dna)s?|dna fragments?|probes?)\b/i;

/** Research material that is, or carries, something that can grow. */
const LIVING = /\b(?:plasmids?|phagemids?|vectors?|(?:bacterio)?phages?|cell lines?|bacterial strains?|vir(?:us|al) stock|live virus|competent)\b/i;

const RULES: Rule[] = [
  {
    id: 'nda-diagnostic', title: 'NDA import licence and verification certificate', ...by('nda'), level: 'required', confirmed: true,
    why: 'Items used to test patients or animals are diagnostic reagents.',
    todo: 'Get the NDA import licence before the goods ship, then a verification certificate for this consignment.',
    applies: ({ endUse, text }) => endUse === 'diagnostic' || (endUse !== 'research' && /\b(?:ivd|in[- ]vitro diagnostic|rapid test|test kits?|diagnostic)\b/i.test(text)),
  },
  {
    id: 'nda-medicine', title: 'NDA import licence for medicines', ...by('nda'), level: 'required', confirmed: false,
    why: 'This looks like a medicine or vaccine.',
    todo: 'Import only through NDA-licensed premises, with the licence approved before shipping.',
    applies: ({ text }) => /\b(?:vaccines?|tablets?|capsules?|injections?|medicines?)\b/i.test(text),
  },
  {
    id: 'gmo', title: 'Biosafety approval for modified organisms', ...by('uncst'), level: 'required', confirmed: false,
    why: 'Genetically modified or live recombinant organisms need approval from the National Biosafety Committee.',
    todo: 'Apply through UNCST at least 30 days before the committee meets. Do not order until it is approved.',
    applies: ({ text }) => /\b(?:gmo|lmo|transgenic|genetically modified|lentivir\w*|adenovir\w*|aav|recombinant (?:strain|virus|bacteri\w*|organism))\b/i.test(text),
  },
  {
    id: 'plasmid', title: 'UNCST clearance and transfer agreement', ...by('uncst'), level: 'required', confirmed: false,
    why: 'Plasmids, vectors, phages, strains and cell lines are biological research material.',
    todo: 'Send the UNCST research clearance and the material transfer agreement. Ask UNCST if biosafety approval is also needed.',
    applies: ({ text }) => LIVING.test(text) && !/\b(?:kits?|mini-?prep|midi-?prep|maxi-?prep|ligase|polymerase|kinase|lysozyme)\b/i.test(text),
  },
  {
    id: 'animal', title: 'MAAIF import permit for animal products', ...by('maaif'), level: 'required', confirmed: false,
    why: 'Serum, antibodies raised in animals and other animal material can carry disease.',
    todo: 'Ask MAAIF whether this product needs a veterinary import permit, and get it before shipping.',
    applies: ({ text }) => /\b(?:serum|sera|fbs|bovine|fetal calf|goat|horse blood|sheep blood|animal)\b/i.test(text) && !/serum[- ]free/i.test(text),
  },
  {
    id: 'plant', title: 'MAAIF plant import permit', ...by('maaif'), level: 'required', confirmed: false,
    why: 'Plants, seed, soil and plant cultures need a phytosanitary permit.',
    todo: 'Get the plant import permit from MAAIF, and the phytosanitary certificate from the sending country.',
    applies: ({ text }) => /\b(?:seeds?|soil|seedlings?|plant (?:tissue|material|cultures?)|callus)\b/i.test(text),
  },
  {
    id: 'precursor', title: 'NDA licence for controlled chemicals', ...by('nda'), level: 'required', confirmed: false,
    why: 'Some acids and solvents are controlled because they can be used to make drugs.',
    todo: 'Ask NDA whether this chemical and amount need a precursor licence, and get it before shipping.',
    applies: ({ text }) => /\b(?:hydrochloric acid|hcl|sulph?uric acid|acetone|toluene|diethyl ether|potassium permanganate|acetic anhydride|ephedrine|ketamine|morphine|diazepam)\b/i.test(text),
  },
  {
    id: 'chemical', title: 'Chemical import licence', ...by('osh'), level: 'required', confirmed: false,
    why: 'Toxic, corrosive, flammable and oxidising chemicals may need a yearly licence.',
    todo: 'Ask the Department of Occupational Safety and Health which licence applies, and send the safety data sheet.',
    applies: ({ hazard }) => ['toxic', 'corrosive', 'flammable', 'oxidiser'].includes(hazard),
  },
  {
    id: 'radioactive', title: 'Atomic Energy Council authorisation', ...by('aec'), level: 'required', confirmed: false,
    why: 'This looks radioactive.',
    todo: 'Get the import authorisation before ordering.',
    applies: ({ text }) => /\b(?:radioactive|radiolabel\w*|p-?32|32p|s-?35|i-?125|tritium)\b/i.test(text),
  },
  {
    id: 'research-letter', title: 'Research-use letter', ...by('uncst'), level: 'carry', confirmed: false,
    why: 'Customs may ask what a DNA or reagent parcel is for.',
    todo: 'Have your UNCST research clearance and a signed letter from your institution ready. We put the right wording on the invoice.',
    applies: ({ endUse }) => endUse === 'research' || endUse === 'teaching',
  },
];

export function permitsFor(item: { productName: string; endUse: EndUse; hazard: string }): Permit[] {
  const facts = { text: item.productName, endUse: item.endUse, hazard: item.hazard };
  return RULES.filter((r) => r.applies(facts)).map(({ applies: _applies, ...permit }) => permit);
}

/** The sentence customs should see for a line. Only says "synthetic, non-living" where that is true. */
export function invoiceStatement(productName: string, endUse: EndUse): string {
  const use = { research: 'For research use only.', teaching: 'For teaching use only.', diagnostic: 'For diagnostic use.', resale: 'For resale.', unknown: '' }[endUse];
  return [SYNTHETIC.test(productName) && !LIVING.test(productName) && 'Synthetic oligonucleotides or DNA, non-infectious, non-living.', use].filter(Boolean).join(' ');
}

/** UNBS pre-export check. Threshold and fees from the Bureau Veritas Uganda datasheet, revision 11.3. */
export const CONFORMITY_THRESHOLD_USD = 2000;
export const needsConformityCertificate = (fobUsd: number) => fobUsd >= CONFORMITY_THRESHOLD_USD;

export interface ClearingStep { id: string; label: string; before: 'ordered' | 'shipped' | 'completed' }

/** What must be true before goods are bought, fly and are handed over. */
export function clearingSteps(facts: { model: 'distributor' | 'labs_import'; goodsUsd: number; cold: boolean; dangerous: boolean }): ClearingStep[] {
  const steps: ClearingStep[] = [];
  if (needsConformityCertificate(facts.goodsUsd)) {
    steps.push({ id: 'pvoc', label: 'UNBS certificate of conformity arranged with the supplier (goods are USD 2,000 or more)', before: 'shipped' });
  }
  steps.push(
    { id: 'invoice', label: 'Supplier invoice and packing list checked: names, quantities, values, origin and customs codes', before: 'shipped' },
    { id: 'waybill', label: facts.model === 'distributor' ? "Air waybill names the importer, with the importer's TIN" : 'A separate house air waybill for each lab, with that lab\'s own name and TIN', before: 'shipped' },
    { id: 'alert', label: 'Clearing agent has every paper before the plane leaves', before: 'shipped' }
  );
  if (facts.cold) steps.push({ id: 'cold', label: 'Cold storage at Entebbe booked, and the agent can top up coolant', before: 'shipped' });
  if (facts.dangerous) steps.push({ id: 'dg', label: 'Dangerous goods declaration signed by a certified shipper', before: 'shipped' });
  steps.push(
    { id: 'tax', label: facts.model === 'distributor' ? "Taxes paid by bank to URA against the payment number, under the importer's TIN. Never cash to an agent" : 'Each lab paid URA by bank under its own TIN. Never cash to an agent', before: 'completed' },
    { id: 'entry', label: 'Customs entry and tax receipts filed', before: 'completed' }
  );
  return steps;
}
