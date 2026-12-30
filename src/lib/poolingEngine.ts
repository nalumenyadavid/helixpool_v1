/**
 * Weekly supplier pooling engine.
 *
 * One pool = one supplier = one consignment. Inside the consignment, items are sorted into
 * packages that can safely travel together. The plan is recalculated on every change, so an
 * item can move to a different package as the rest of the pool changes around it.
 *
 * Pure functions only: no database, no clock, no network.
 */

export type Temperature = 'ambient' | '4C' | 'minus20' | 'minus80' | 'dry_ice' | 'unknown';
export type Hazard =
  | 'none'
  | 'flammable'
  | 'corrosive'
  | 'toxic'
  | 'oxidiser'
  | 'biological'
  | 'unknown';
export type Lane = 'ambient' | 'chilled' | 'frozen' | 'dry_ice';
export type PackageLane = Lane | 'hold';

export const TEMPERATURES: Temperature[] = [
  'ambient',
  '4C',
  'minus20',
  'minus80',
  'dry_ice',
  'unknown',
];
export const HAZARDS: Hazard[] = [
  'none',
  'flammable',
  'corrosive',
  'toxic',
  'oxidiser',
  'biological',
  'unknown',
];

export const TEMPERATURE_LABELS: Record<Temperature, string> = {
  ambient: 'Room temperature',
  '4C': 'Chilled, 2–8°C',
  minus20: 'Frozen, −20°C',
  minus80: 'Ultra-cold, −80°C',
  dry_ice: 'Dry ice',
  unknown: 'Not sure',
};

export const HAZARD_LABELS: Record<Hazard, string> = {
  none: 'Not hazardous',
  flammable: 'Flammable',
  corrosive: 'Corrosive',
  toxic: 'Toxic',
  oxidiser: 'Oxidiser',
  biological: 'Biological material',
  unknown: 'Not sure',
};

/** Warmest first. Ties in the optimiser go to the warmer, cheaper lane. */
const LANES: Lane[] = ['ambient', 'chilled', 'frozen', 'dry_ice'];

/**
 * Planning weights for packaging and coolant. `baseKg` is the empty box, `perKg` the extra
 * coolant and insulation for each kilogram of goods. These are estimates used to choose between
 * plans; the supplier's real freight quote replaces the estimate before anyone pays.
 */
export const PACKAGING: Record<Lane, { label: string; baseKg: number; perKg: number }> = {
  ambient: { label: 'Room-temperature box', baseKg: 0.3, perKg: 0.1 },
  chilled: { label: 'Chilled box (gel packs, 2–8°C)', baseKg: 1.5, perKg: 0.5 },
  frozen: { label: 'Frozen box (−20°C)', baseKg: 3, perKg: 0.8 },
  dry_ice: { label: 'Dry-ice box (UN1845)', baseKg: 5, perKg: 1 },
};

/** Same planning rate the console already used when sealing batches. */
export const FREIGHT_ESTIMATE = { minimumUsd: 120, perKgUsd: 32 };

const TEMPERATURE_RANK: Record<Exclude<Temperature, 'unknown'>, number> = {
  ambient: 0,
  '4C': 1,
  minus20: 2,
  minus80: 3,
  dry_ice: 3,
};

const LANES_FOR_TEMPERATURE: Record<Temperature, Lane[]> = {
  ambient: ['ambient'],
  '4C': ['chilled'], // never frozen: many chilled reagents are destroyed by freezing
  minus20: ['frozen', 'dry_ice'],
  minus80: ['dry_ice'],
  dry_ice: ['dry_ice'],
  unknown: [],
};

interface ProductRule {
  kind: string;
  pattern: RegExp;
  temperature: Exclude<Temperature, 'unknown'>;
  /** False when products of this kind vary, so a person must confirm unless the buyer said. */
  certain: boolean;
  defaultWeightG: number;
  /** Stable dry DNA may ride in any box, which lets it fill space in one already needed. */
  travelsAnywhere?: boolean;
  care?: string;
}

// First match wins, so narrower rules come first.
const PRODUCT_RULES: ProductRule[] = [
  {
    kind: 'magnetic beads',
    pattern: /\b(?:magnetic|dynabeads?|ampure|spri|streptavidin)\b.*\bbeads?\b|\bdynabeads?\b|\bampure\b|\bbeads?\b/i,
    temperature: '4C',
    certain: false,
    defaultWeightG: 100,
    care: 'Do not freeze',
  },
  {
    kind: 'precast gels',
    pattern: /\bpre-?cast\b|\b(?:bis-tris|tris-glycine|page|polyacrylamide) gels?\b/i,
    temperature: '4C',
    certain: false,
    defaultWeightG: 600,
    care: 'Do not freeze',
  },
  {
    kind: 'poured or coated plates',
    pattern: /\b(?:agar|collagen|matrigel|laminin|poly-?[dl]-?lysine|coated)\b.*\b(?:plates?|dishes|flasks?)\b/i,
    temperature: '4C',
    certain: false,
    defaultWeightG: 800,
    care: 'Do not freeze',
  },
  {
    kind: 'competent cells',
    pattern: /\bcompetent (?:e\.? ?coli|cells?)\b|\bcompetent\b.*\bcells?\b/i,
    temperature: 'minus80',
    certain: true,
    defaultWeightG: 100,
    care: 'Must not thaw in transit',
  },
  {
    kind: 'live cells or strains',
    pattern: /\bcell lines?\b|\bvir(?:us|al) stock\b|\blive virus\b|\bbacterial strains?\b/i,
    temperature: 'dry_ice',
    certain: false,
    defaultWeightG: 150,
    care: 'Import permit likely',
  },
  {
    kind: 'phage',
    pattern: /\b(?:bacterio)?phages?\b(?!.*\b(?:ligase|polymerase|kinase|lysozyme|kit)\b)/i,
    temperature: '4C',
    certain: false,
    defaultWeightG: 100,
    care: 'Import permit likely. Do not freeze unless the maker says so',
  },
  {
    kind: 'extraction or purification kit',
    pattern: /\b(?:extraction|purification|mini-?prep|midi-?prep|gel clean-?up|spin[- ]column)\b/i,
    temperature: 'ambient',
    certain: true,
    defaultWeightG: 700,
  },
  {
    kind: 'enzyme or PCR reagent',
    pattern:
      /\b(?:dnase|rnase|polymerase|taq|ligase|reverse transcriptase|restriction enzyme|endonuclease|phosphatase|kinase|cas9|enzymes?|master ?mix|dntps?|library prep)\b/i,
    temperature: 'minus20',
    certain: true,
    defaultWeightG: 100,
  },
  {
    kind: 'purified RNA',
    pattern: /\b(?:mrna|total rna|rna (?:ladder|control|standard|transcript))\b/i,
    temperature: 'minus80',
    certain: false,
    defaultWeightG: 50,
  },
  {
    kind: 'antibody or protein',
    pattern: /\b(?:antibod(?:y|ies)|anti-[a-z0-9]+|elisa|recombinant protein|cytokine|conjugate)\b/i,
    temperature: '4C',
    certain: false,
    defaultWeightG: 100,
    care: 'Some versions ship frozen: check the datasheet',
  },
  {
    kind: 'serum or culture medium',
    pattern: /\b(?:serum|fbs|dmem|rpmi|culture medi(?:a|um)|trypsin)\b/i,
    temperature: '4C',
    certain: false,
    defaultWeightG: 650,
  },
  {
    kind: 'fluorescent probe',
    pattern: /\b(?:taqman|qpcr probe|dual-?labell?ed|fluorescent probe|fam|bhq\d?)\b/i,
    temperature: 'ambient',
    certain: false,
    defaultWeightG: 20,
    care: 'Protect from light',
  },
  {
    kind: 'primers or oligos',
    pattern: /\b(?:primers?|oligos?|oligonucleotides?)\b/i,
    temperature: 'ambient',
    certain: true,
    defaultWeightG: 20,
    travelsAnywhere: true,
  },
  {
    kind: 'gene fragment or insert',
    pattern: /\b(?:gblocks?|gene (?:fragments?|inserts?|synthesis)|synthetic (?:gene|dna)s?|dna fragments?)\b/i,
    temperature: 'ambient',
    certain: true,
    defaultWeightG: 20,
    travelsAnywhere: true,
  },
  {
    kind: 'plasmid',
    pattern: /\b(?:plasmids?|vectors?)\b/i,
    temperature: 'ambient',
    certain: false,
    defaultWeightG: 20,
    care: 'Import permit likely',
  },
  {
    kind: 'plasticware or consumables',
    pattern: /\b(?:tips?|tubes?|plates?|pipettes?|gloves?|filters?|flasks?|racks?|cuvettes?|petri|nuclease-free water|water)\b/i,
    temperature: 'ambient',
    certain: true,
    defaultWeightG: 1000,
  },
  {
    kind: 'stable salt, buffer or powder',
    pattern:
      /\b(?:sodium chloride|nacl|potassium chloride|kcl|magnesium chloride|calcium chloride|tris|edta|pbs|agarose|agar|glucose|sucrose|glycine|lb broth|tryptone|yeast extract|sds)\b/i,
    temperature: 'ambient',
    certain: true,
    defaultWeightG: 1000,
  },
];

const HAZARD_RULES: Array<{ hazard: Exclude<Hazard, 'none' | 'unknown'>; pattern: RegExp }> = [
  {
    hazard: 'flammable',
    pattern: /\b(?:ethanol|methanol|isopropanol|propanol|acetone|acetonitrile|xylene|toluene|hexane|diethyl ether)\b/i,
  },
  {
    hazard: 'corrosive',
    pattern:
      /\b(?:(?:hydrochloric|sulph?uric|nitric|phosphoric|trifluoroacetic|glacial acetic) acid|(?:sodium|potassium) hydroxide|naoh|koh|hcl)\b/i,
  },
  {
    hazard: 'oxidiser',
    pattern: /\b(?:peroxide|permanganate|persulph?ate|perchlorate|perchloric)\b/i,
  },
  {
    hazard: 'toxic',
    pattern:
      /\b(?:phenol(?! red)|chloroform|trizol|sodium azide|cyanide|mercaptoethanol|acrylamide|ethidium bromide|(?:para)?formaldehyde|formalin)\b/i,
  },
  {
    hazard: 'biological',
    pattern: /\b(?:cell lines?|vir(?:us|al) stock|live virus|bacterial strains?|clinical samples?)\b/i,
  },
];

/** "RNase/DNase-free tips" and "methanol-free" name what is absent, so they must not match. */
function stripAbsentIngredients(text: string): string {
  return text.replace(/\b[a-z]+(?:\s*(?:\/|,|&|and)\s*[a-z]+ase)*[- ]free\b/gi, (match) =>
    /nuclease-free/i.test(match) ? 'nuclease-free' : ' '
  );
}

/** Read a pack size such as "500 g" or "1 L" from the product name; adds 15% for the container. */
function weightFromPackSize(text: string): number | null {
  // "PCR tubes 0.2 ml" is the size of a tube, not what the pack weighs.
  if (/\b(?:tubes?|tips?|plates?|flasks?|pipettes?|cuvettes?|bottles?|vials? \(empty\)|filters?)\b/i.test(text)) return null;
  const match = text.match(/(?:^|[\s(,])(\d+(?:\.\d+)?)\s?(kg|g|l|ml)(?=$|[\s),.;])/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const grams = unit === 'kg' || unit === 'l' ? amount * 1000 : amount;
  return grams > 0 && grams <= 50_000 ? Math.max(20, Math.round(grams * 1.15)) : null;
}

export interface ClassificationInput {
  productName: string;
  declaredTemperature?: Temperature;
  declaredHazard?: Hazard;
}

export interface Classification {
  temperature: Temperature;
  hazard: Hazard;
  lanes: Lane[];
  care: string[];
  reasons: string[];
  needsReview: boolean;
  reviewReasons: string[];
  suggestedWeightG: number;
}

export function classifyItem(input: ClassificationInput): Classification {
  const text = stripAbsentIngredients(input.productName);
  const declaredTemperature = input.declaredTemperature ?? 'unknown';
  const declaredHazard = input.declaredHazard ?? 'unknown';
  const rule = PRODUCT_RULES.find((r) => r.pattern.test(text));
  const hazardRule = HAZARD_RULES.find((r) => r.pattern.test(text));
  const reasons: string[] = [];
  const reviewReasons: string[] = [];
  const care: string[] = rule?.care ? [rule.care] : [];

  // --- Temperature: trust the buyer unless they chose something warmer than the product allows.
  let temperature: Temperature = declaredTemperature;
  if (declaredTemperature === 'unknown') {
    if (rule) {
      temperature = rule.temperature;
      reasons.push(`Recognised as ${rule.kind}`);
      if (!rule.certain) {
        reviewReasons.push(`Storage temperature varies for ${rule.kind}. Check the datasheet.`);
      }
    } else if (hazardRule?.hazard === 'flammable' || hazardRule?.hazard === 'corrosive') {
      temperature = 'ambient';
      reasons.push('Recognised as a solvent, acid or base');
    } else {
      reviewReasons.push('We could not recognise this product. Set its temperature from the datasheet.');
    }
  } else {
    reasons.push(`Buyer asked for: ${TEMPERATURE_LABELS[declaredTemperature].toLowerCase()}`);
    if (rule) {
      const declaredRank = TEMPERATURE_RANK[declaredTemperature];
      const expectedRank = TEMPERATURE_RANK[rule.temperature];
      if (declaredRank < expectedRank && rule.certain) {
        temperature = rule.temperature;
        reasons.push(`Kept colder, because it looks like ${rule.kind}`);
        reviewReasons.push(
          `Buyer chose ${TEMPERATURE_LABELS[declaredTemperature].toLowerCase()}, but ${rule.kind} normally travels colder.`
        );
      } else if (declaredRank !== expectedRank && !rule.certain) {
        reviewReasons.push(`Storage temperature varies for ${rule.kind}. Check the datasheet.`);
      }
    }
  }

  // --- Hazard: a detected hazard is always confirmed by a person from the safety data sheet.
  let hazard: Hazard = declaredHazard;
  if (hazardRule) {
    if (declaredHazard === 'none' || declaredHazard === 'unknown') hazard = hazardRule.hazard;
    reviewReasons.push('Confirm the hazard class from the safety data sheet.');
  } else if (declaredHazard === 'unknown') {
    if (rule) {
      hazard = 'none';
    } else {
      reviewReasons.push('Confirm whether this product is hazardous.');
    }
  } else if (declaredHazard !== 'none') {
    reviewReasons.push('Confirm the hazard class from the safety data sheet.');
  }

  return {
    temperature,
    hazard,
    lanes: lanesFor(temperature, input.productName),
    care,
    reasons,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
    suggestedWeightG: weightFromPackSize(input.productName) ?? rule?.defaultWeightG ?? 500,
  };
}

/** Boxes an item may travel in once its temperature is settled. */
export function lanesFor(temperature: Temperature, productName: string): Lane[] {
  if (temperature === 'ambient') {
    const rule = PRODUCT_RULES.find((r) => r.pattern.test(stripAbsentIngredients(productName)));
    if (rule?.travelsAnywhere) return [...LANES];
  }
  return LANES_FOR_TEMPERATURE[temperature];
}

export interface Dimensions {
  l: number;
  w: number;
  h: number;
}

/** Billable grams for a line: real weight, or size-based weight when the parcel is bulky. */
export function billableGrams(line: {
  unitWeightG: number;
  quantity: number;
  dims?: Dimensions | null;
}): number {
  const quantity = Math.max(1, Math.round(line.quantity));
  const actual = Math.max(1, line.unitWeightG) * quantity;
  const volumetric = line.dims
    ? ((line.dims.l * line.dims.w * line.dims.h) / 5000) * 1000 * quantity
    : 0;
  return Math.round(Math.max(actual, volumetric));
}

export interface PlanItem {
  id: number;
  hazard: Hazard;
  lanes: Lane[];
  grams: number;
}

export interface PlannedPackage {
  key: string;
  label: string;
  lane: PackageLane;
  hazard: Hazard;
  itemIds: number[];
  goodsKg: number;
  packagingKg: number;
}

export interface PackagePlan {
  packages: PlannedPackage[];
  packageKeyByItem: Map<number, string>;
  goodsKg: number;
  grossKg: number;
}

export function packageLabel(key: string): string {
  const [hazard, lane] = key.split(':') as [Hazard, PackageLane];
  if (lane === 'hold') return 'Waiting for a storage check';
  const base = PACKAGING[lane]?.label ?? key;
  return hazard === 'none' ? base : `${HAZARD_LABELS[hazard]} goods: ${base}`;
}

/**
 * Sort items into the lightest set of packages that respects every item's limits.
 *
 * Each hazard class is packed on its own. Within a class, every combination of the four box
 * types is tried and the one with the lowest total weight wins.
 */
export function planPackages(items: PlanItem[]): PackagePlan {
  const packages: PlannedPackage[] = [];
  const packageKeyByItem = new Map<number, string>();

  for (const hazard of HAZARDS) {
    const compartment = items.filter((i) => i.hazard === hazard);
    // Hazard not yet known, or no safe lane yet: hold for a person instead of guessing.
    const held = compartment.filter((i) => hazard === 'unknown' || i.lanes.length === 0);
    const packable = compartment.filter((i) => !held.includes(i));

    if (held.length > 0) {
      addPackage(hazard, 'hold', held);
    }
    if (packable.length === 0) continue;

    let best: { kg: number; assignment: Map<Lane, PlanItem[]> } | null = null;
    for (let mask = 1; mask < 1 << LANES.length; mask += 1) {
      const openLanes = LANES.filter((_, idx) => mask & (1 << idx));
      const assignment = new Map<Lane, PlanItem[]>();
      let feasible = true;
      for (const item of packable) {
        const options = openLanes.filter((lane) => item.lanes.includes(lane));
        if (options.length === 0) {
          feasible = false;
          break;
        }
        const lane = options.reduce((a, b) => (PACKAGING[b].perKg < PACKAGING[a].perKg ? b : a));
        assignment.set(lane, [...(assignment.get(lane) ?? []), item]);
      }
      if (!feasible) continue;
      let kg = 0;
      for (const [lane, laneItems] of assignment) kg += packagingKg(lane, laneItems);
      if (!best || kg < best.kg - 1e-9) best = { kg, assignment };
    }

    for (const lane of LANES) {
      const laneItems = best?.assignment.get(lane);
      if (laneItems) addPackage(hazard, lane, laneItems);
    }
  }

  const goodsKg = packages.reduce((s, p) => s + p.goodsKg, 0);
  const grossKg = packages.reduce((s, p) => s + p.goodsKg + p.packagingKg, 0);
  return { packages, packageKeyByItem, goodsKg, grossKg };

  function addPackage(hazard: Hazard, lane: PackageLane, laneItems: PlanItem[]) {
    const key = `${hazard}:${lane}`;
    for (const item of laneItems) packageKeyByItem.set(item.id, key);
    packages.push({
      key,
      label: packageLabel(key),
      lane,
      hazard,
      itemIds: laneItems.map((i) => i.id),
      goodsKg: laneItems.reduce((s, i) => s + i.grams, 0) / 1000,
      // Plan a held item as if it needs a chilled box, so the estimate is not misleadingly low.
      packagingKg: packagingKg(lane === 'hold' ? 'chilled' : lane, laneItems),
    });
  }
}

function packagingKg(lane: Lane, items: PlanItem[]): number {
  const goodsKg = items.reduce((s, i) => s + i.grams, 0) / 1000;
  return PACKAGING[lane].baseKg + PACKAGING[lane].perKg * goodsKg;
}

export function estimateFreightUsd(grossKg: number): number {
  if (grossKg <= 0) return 0;
  return Math.round(Math.max(FREIGHT_ESTIMATE.minimumUsd, grossKg * FREIGHT_ESTIMATE.perKgUsd) * 100) / 100;
}

/**
 * How the single transport charge is shared.
 * - `item`: by the weight of each item alone.
 * - `packed`: by item weight plus the box and coolant that item needs, so goods on dry ice carry
 *   the cost of the dry ice.
 */
export type ShareBy = 'item' | 'packed';

export function sharingWeights(items: PlanItem[], plan: PackagePlan, shareBy: ShareBy): number[] {
  if (shareBy === 'item') return items.map((i) => i.grams);
  return items.map((i) => {
    const box = plan.packages.find((p) => p.key === plan.packageKeyByItem.get(i.id))!;
    return i.grams * (1 + box.packagingKg / box.goodsKg);
  });
}

/**
 * Share one transport charge by weight. Works in whole cents and hands leftover cents to the
 * largest remainders, so the shares always add up to exactly the amount charged.
 */
export function splitByWeight(totalUsd: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const totalCents = Math.round(totalUsd * 100);
  const sum = weights.reduce((s, w) => s + w, 0);
  const exact = weights.map((w) => (sum > 0 ? (totalCents * w) / sum : totalCents / weights.length));
  const cents = exact.map(Math.floor);
  let left = totalCents - cents.reduce((s, c) => s + c, 0);
  const order = exact
    .map((value, idx) => ({ idx, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);
  for (const { idx } of order) {
    if (left <= 0) break;
    cents[idx] += 1;
    left -= 1;
  }
  return cents.map((c) => c / 100);
}
