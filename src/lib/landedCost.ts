/**
 * What an item costs by the time it is on the bench in Uganda.
 *
 * Customs value of air freight is goods plus insurance: URA leaves out the air freight. Duty and
 * levies are charged on that, and import VAT on customs value plus duty.
 */
import type { BusinessConfig } from './business.ts';

export interface CostLine { goodsUsd: number; dutyPct: number; vatExempt: boolean; levyExempt: boolean }

export interface CostBreakdown {
  goodsUsd: number;
  freightUsd: number;
  /** Clearing, handling and bank charges for the consignment, this lab's share. */
  localUsd: number;
  dutyUsd: number;
  leviesUsd: number;
  marginUsd: number;
  vatUsd: number;
  feeUsd: number;
  /** What the lab pays to the payee shown on the quote, plus HelixPool's fee. */
  totalUsd: number;
  /** Only when labs import: what the lab itself pays to URA. */
  payUraUsd: number;
  withholdingUsd: number;
  /** Everything: `totalUsd` plus `payUraUsd`. */
  landedUsd: number;
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/** Customs codes to start from. Staff confirm the code and duty with the clearing agent for each item. */
export interface TaxGuess { hsCode: string; dutyPct: number; vatExempt: boolean; levyExempt: boolean; note: string }

export function guessTax(productName: string): TaxGuess {
  const t = productName;
  const is = (re: RegExp) => re.test(t);
  const guess = (hsCode: string, dutyPct: number, note = '') => ({ hsCode, dutyPct, vatExempt: false, levyExempt: false, note });
  if (is(/\b(?:tips?|tubes?|plates?|pipettes?|gloves?|flasks?|racks?|cuvettes?|petri|dishes)\b/i)) return guess('3926', 25, 'Plastic goods can attract 25% duty.');
  if (is(/\b(?:cabinet|centrifuge|cycler|incubator|microscope|freezer|spectrophotometer)\b/i)) return guess('8419', 25, 'Equipment duty depends on the exact code.');
  if (is(/\b(?:antibod(?:y|ies)|serum|sera|fbs)\b/i)) return guess('3002', 0);
  if (is(/\b(?:culture medi(?:a|um)|dmem|rpmi|lb broth)\b/i)) return guess('3821', 0);
  if (is(/\b(?:kits?|master ?mix|reagents?|dntps?)\b/i)) return guess('3822', 0);
  if (is(/\b(?:polymerase|dnase|rnase|ligase|enzymes?|taq|trypsin|proteinase|endonuclease)\b/i)) return guess('3507', 0);
  if (is(/\b(?:primers?|oligos?|oligonucleotides?|probes?|gblocks?|gene (?:fragments?|inserts?)|dna)\b/i)) return guess('2934', 0);
  return guess('', 10, 'We could not suggest a customs code, so this assumes 10% duty.');
}

export function costFor(input: {
  config: Pick<BusinessConfig, 'buyingModel' | 'serviceFeeUsd' | 'importerMarginPct' | 'importer' | 'tax'>;
  lines: CostLine[];
  freightUsd: number;
  localUsd: number;
  /** URA's withholding-tax exemption certificate, in the labs-import model. */
  withholdingExempt: boolean;
}): CostBreakdown {
  const { config, lines } = input;
  const { tax } = config;
  const pct = (n: number, p: number) => (n * p) / 100;
  const goodsUsd = round2(sum(lines.map((l) => l.goodsUsd)));
  const customs = lines.map((l) => ({ ...l, value: l.goodsUsd * (1 + tax.insurancePct / 100) }));
  const dutyUsd = round2(sum(customs.map((l) => pct(l.value, l.dutyPct))));
  const leviesUsd = round2(sum(customs.map((l) => (l.levyExempt ? 0 : pct(l.value, tax.declarationPct + tax.infrastructurePct)))));
  const freightUsd = round2(input.freightUsd);
  const localUsd = round2(input.localUsd);
  const feeUsd = lines.length > 0 ? round2(config.serviceFeeUsd) : 0;

  if (config.buyingModel === 'distributor') {
    const marginUsd = round2(pct(goodsUsd, config.importerMarginPct));
    // The importer resells inside Uganda, so VAT falls on its whole price, shared by goods value.
    const beforeVat = goodsUsd + freightUsd + localUsd + dutyUsd + leviesUsd + marginUsd;
    const taxableShare = goodsUsd > 0 ? sum(lines.filter((l) => !l.vatExempt).map((l) => l.goodsUsd)) / goodsUsd : 1;
    const vatUsd = config.importer.vatRegistered ? round2(pct(beforeVat * taxableShare, tax.vatPct)) : round2(sum(customs.map((l) => (l.vatExempt ? 0 : pct(l.value * (1 + l.dutyPct / 100), tax.vatPct)))));
    const totalUsd = round2(beforeVat + vatUsd + feeUsd);
    return { goodsUsd, freightUsd, localUsd, dutyUsd, leviesUsd, marginUsd, vatUsd, feeUsd, totalUsd, payUraUsd: 0, withholdingUsd: 0, landedUsd: totalUsd };
  }

  const vatUsd = round2(sum(customs.map((l) => (l.vatExempt ? 0 : pct(l.value * (1 + l.dutyPct / 100), tax.vatPct)))));
  const withholdingUsd = input.withholdingExempt ? 0 : round2(pct(sum(customs.map((l) => l.value)), tax.withholdingPct));
  const payUraUsd = round2(dutyUsd + leviesUsd + vatUsd + withholdingUsd);
  const totalUsd = round2(goodsUsd + freightUsd + localUsd + feeUsd);
  return { goodsUsd, freightUsd, localUsd, dutyUsd, leviesUsd, marginUsd: 0, vatUsd, feeUsd, totalUsd, payUraUsd, withholdingUsd, landedUsd: round2(totalUsd + payUraUsd) };
}
