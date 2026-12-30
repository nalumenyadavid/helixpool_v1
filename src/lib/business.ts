/**
 * How HelixPool trades: who imports, what the service costs, and the tax rates used for estimates.
 * Staff edit all of this in the console, so a changed rate or partner never needs new code.
 */

import { DEFAULT_PROMISE, type PromiseTerms } from './trust.ts';

/**
 * - `distributor`: one Ugandan company buys, imports, clears and invoices each lab. The default.
 * - `labs_import`: each lab pays the supplier and clears its own goods under its own TIN.
 */
export type BuyingModel = 'distributor' | 'labs_import';

export const BUYING_MODEL_LABELS: Record<BuyingModel, string> = {
  distributor: 'One importer buys and clears for everyone',
  labs_import: 'Each lab pays the supplier and clears its own goods',
};

export interface TaxRates {
  vatPct: number;
  withholdingPct: number;
  declarationPct: number;
  infrastructurePct: number;
  insurancePct: number;
  checkedOn: string;
}

export interface BusinessConfig {
  buyingModel: BuyingModel;
  /** HelixPool's own charge on each lab's order in a pool, shown on every price. */
  serviceFeeUsd: number;
  paymentDays: number;
  ugxPerUsd: number | null;
  ugxRateDate: string;
  transitDays: number;
  clearingDays: number;
  /** The importer's own margin on goods, in the distributor model. */
  importerMarginPct: number;
  company: { name: string; address: string; tin: string; phone: string; email: string; contactName: string; dataProtectionNo: string };
  importer: { name: string; address: string; tin: string; phone: string; email: string; vatRegistered: boolean };
  /** Where the supplier sends the single delivery, normally the forwarder's address in Europe. */
  forwarder: { name: string; address: string };
  clearingAgent: { name: string; licenceNo: string; licenceExpires: string };
  /** Empty means every supplier takes orders. Set it to launch with one or a few. */
  launchSupplierIds: number[];
  /** Flat monthly fee for distributors that won enough orders here. 0 means free for all. */
  partnerFeeUsd: number;
  /** Delivered orders without an open problem before that fee may start. */
  freeOrders: number;
  /** The promise on faulty goods every distributor agrees to. */
  promise: PromiseTerms;
  tax: TaxRates;
}

export const MIN_FEE_USD = 5;
export const MAX_FEE_USD = 10;

export const DEFAULT_CONFIG: BusinessConfig = {
  buyingModel: 'distributor',
  serviceFeeUsd: 7,
  paymentDays: 5,
  ugxPerUsd: null,
  ugxRateDate: '',
  transitDays: 7,
  clearingDays: 5,
  importerMarginPct: 0,
  company: { name: '', address: '', tin: '', phone: '', email: '', contactName: '', dataProtectionNo: '' },
  importer: { name: '', address: '', tin: '', phone: '', email: '', vatRegistered: true },
  forwarder: { name: '', address: '' },
  clearingAgent: { name: '', licenceNo: '', licenceExpires: '' },
  launchSupplierIds: [],
  partnerFeeUsd: 0,
  freeOrders: 3,
  promise: DEFAULT_PROMISE,
  // URA import FAQ and PwC Uganda 2026/27 tax card, read 29 December 2026.
  tax: { vatPct: 18, withholdingPct: 6, declarationPct: 1, infrastructurePct: 1.5, insurancePct: 1, checkedOn: '2026-12-29' },
};

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});

/** Read stored or submitted settings. Throws with a plain message when a value makes no sense. */
export function readConfig(raw: unknown, base: BusinessConfig = DEFAULT_CONFIG): BusinessConfig {
  const r = obj(raw);
  const num = (o: Loose, key: string, fallback: number, min: number, max: number, label: string) => {
    if (o[key] === undefined) return fallback;
    const n = Number(o[key]);
    if (o[key] === '' || o[key] === null || !Number.isFinite(n) || n < min || n > max) {
      throw new Error(`${label} must be between ${min} and ${max}.`);
    }
    return n;
  };
  const text = (o: Loose, key: string, fallback: string, max = 200) =>
    typeof o[key] === 'string' ? (o[key] as string).trim().slice(0, max) : fallback;
  const texts = <T extends object>(key: string, current: T): T => {
    const o = obj(r[key]);
    return Object.fromEntries(
      Object.entries(current).map(([k, v]) => [k, typeof v === 'boolean' ? (typeof o[k] === 'boolean' ? o[k] : v) : text(o, k, String(v), 400)])
    ) as T;
  };
  const tax = obj(r.tax);
  const promise = obj(r.promise);
  const pct = (key: keyof TaxRates, label: string) => num(tax, key, base.tax[key] as number, 0, 100, label);
  return {
    buyingModel: r.buyingModel === 'labs_import' || r.buyingModel === 'distributor' ? r.buyingModel : base.buyingModel,
    serviceFeeUsd: num(r, 'serviceFeeUsd', base.serviceFeeUsd, MIN_FEE_USD, MAX_FEE_USD, 'The HelixPool fee (USD)'),
    paymentDays: Math.round(num(r, 'paymentDays', base.paymentDays, 1, 30, 'Days to pay')),
    ugxPerUsd:
      r.ugxPerUsd === null || r.ugxPerUsd === '' ? null
        : r.ugxPerUsd === undefined ? base.ugxPerUsd : num(r, 'ugxPerUsd', 0, 1000, 10000, 'Shillings per dollar'),
    ugxRateDate: text(r, 'ugxRateDate', base.ugxRateDate, 10),
    transitDays: Math.round(num(r, 'transitDays', base.transitDays, 1, 90, 'Transit days')),
    clearingDays: Math.round(num(r, 'clearingDays', base.clearingDays, 0, 90, 'Clearing days')),
    importerMarginPct: num(r, 'importerMarginPct', base.importerMarginPct, 0, 100, "The importer's margin"),
    company: texts('company', base.company),
    importer: texts('importer', base.importer),
    forwarder: texts('forwarder', base.forwarder),
    clearingAgent: texts('clearingAgent', base.clearingAgent),
    launchSupplierIds: Array.isArray(r.launchSupplierIds)
      ? [...new Set(r.launchSupplierIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : base.launchSupplierIds,
    partnerFeeUsd: num(r, 'partnerFeeUsd', base.partnerFeeUsd, 0, 5000, 'The monthly fee for distributors (USD)'),
    freeOrders: Math.round(num(r, 'freeOrders', base.freeOrders, 1, 100, 'Free orders before the fee')),
    promise: {
      reportDays: Math.round(num(promise, 'reportDays', base.promise.reportDays, 1, 30, 'Working days to report a problem')),
      answerDays: Math.round(num(promise, 'answerDays', base.promise.answerDays, 1, 30, 'Working days to answer')),
      fixDays: Math.round(num(promise, 'fixDays', base.promise.fixDays, 1, 90, 'Days to replace or refund')),
      wording: text(promise, 'wording', base.promise.wording, 4000) || DEFAULT_PROMISE.wording,
    },
    tax: {
      vatPct: pct('vatPct', 'VAT'),
      withholdingPct: pct('withholdingPct', 'Withholding tax'),
      declarationPct: pct('declarationPct', 'Import declaration levy'),
      infrastructurePct: pct('infrastructurePct', 'Infrastructure levy'),
      insurancePct: pct('insurancePct', 'Insurance'),
      checkedOn: text(tax, 'checkedOn', base.tax.checkedOn, 10),
    },
  };
}

/** What the public site may show. Never includes payment details. */
export function publicConfig(c: BusinessConfig) {
  const { clearingAgent: _agent, forwarder: _forwarder, launchSupplierIds: _launch, importer, ...rest } = c;
  return { ...rest, importer };
}
export type PublicConfig = ReturnType<typeof publicConfig>;

/** What must be filled in before any lab can be asked for money. */
export function missingToTrade(c: BusinessConfig, today: string): string[] {
  const missing: string[] = [];
  if (!c.company.name || !c.company.phone || !c.company.email) missing.push("Enter HelixPool's registered name, phone and email.");
  if (c.buyingModel === 'distributor') {
    if (!c.importer.name || !c.importer.tin || !c.importer.address) missing.push("Enter the importer's name, address and TIN.");
    if (!c.clearingAgent.name || !c.clearingAgent.licenceNo) missing.push('Enter the clearing agent and its URA licence number.');
    else if (!c.clearingAgent.licenceExpires || c.clearingAgent.licenceExpires < today) {
      missing.push("The clearing agent's URA licence date is missing or has passed. Licences end on 31 December.");
    }
  }
  if (!c.forwarder.address) missing.push('Enter the delivery address the supplier ships to.');
  return missing;
}
