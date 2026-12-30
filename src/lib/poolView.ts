/**
 * One weekly pool, worked out in full: packages, each lab's price, and what is still missing.
 * Pure, and shared by the server and the demo, so both always show the same numbers.
 */
import { missingToTrade, type BusinessConfig, type BuyingModel } from './business.ts';
import { costFor, round2, type CostBreakdown } from './landedCost.ts';
import {
  billableGrams, estimateFreightUsd, lanesFor, packageLabel, planPackages, sharingWeights, splitByWeight,
  type Dimensions, type Hazard, type PlanItem, type ShareBy, type Temperature,
} from './poolingEngine.ts';
import { blockersFor, nextStage, type PoolStage } from './poolLifecycle.ts';
import { clearingSteps, needsConformityCertificate, permitsFor, type EndUse } from './ugandaPermits.ts';

export interface PermitRecord { status: 'have' | 'not_needed'; reference: string }

export interface ItemData {
  id: number; memberId: number; productName: string; sku: string; quantity: number;
  unitPriceUsd: number | null; priceConfirmed: boolean; unitWeightG: number; weightEstimated: boolean;
  dims: Dimensions | null; temperature: Temperature; hazard: Hazard; needsReview: boolean;
  reviewReasons: string[]; reasons: string[]; care: string[]; note: string;
  endUse: EndUse; hsCode: string; dutyPct: number; vatExempt: boolean; levyExempt: boolean; taxConfirmed: boolean;
  permits: Record<string, PermitRecord>;
}

/** A lab's price, fixed when quotes go out. Nothing that happens to other labs can change it. */
export interface Quote {
  number: string; model: BuyingModel; breakdown: CostBreakdown; itemFreightUsd: Record<number, number>;
  issuedAt: string; dueAt: string; seller: string; payTo: string; feePayTo: string;
  ugxPerUsd: number | null; deliveryFrom: string; deliveryTo: string;
}

export interface MemberData {
  id: number; userId: number | null; name: string; institution: string; email: string; phone: string;
  deliveryCity: string; tin: string; maxFreightUsd: number | null; withholdingExempt: boolean;
  contactVerified: boolean; quote: Quote | null;
}

export interface ReceiptData {
  id: number; memberId: number; amountUsd: number; reference: string; fileName: string;
  status: 'submitted' | 'verified' | 'rejected'; adminNote: string; createdAt: string;
}

export type IssueKind = 'missing' | 'damaged' | 'warm' | 'wrong' | 'other' | 'refund';
export interface IssueData {
  id: number; memberId: number; kind: IssueKind; details: string; status: 'open' | 'resolved';
  resolution: string; refundUsd: number; createdAt: string;
}

export interface PoolData {
  id: number; poolCode: string; stage: PoolStage; closesAt: string; shareBy: ShareBy;
  freightQuoteUsd: number | null; localCostUsd: number | null; stockConfirmed: boolean; readyDate: string;
  paymentDueAt: string | null; supplierOrderRef: string; carrier: string; trackingNumber: string; clearing: string[];
}

export interface SupplierData {
  id: number; name: string; region: string; category: string; description: string;
  contactEmail: string; contactPhone: string; approved: boolean;
}

export interface ViewInput {
  pool: PoolData; supplier: SupplierData; items: ItemData[]; members: MemberData[];
  receipts: ReceiptData[]; issues: IssueData[]; config: BusinessConfig; hasPaymentDetails: boolean; now?: Date;
}

export const toPlanItem = (i: Pick<ItemData, 'id' | 'hazard' | 'temperature' | 'productName' | 'unitWeightG' | 'quantity' | 'dims'>): PlanItem => ({
  id: i.id, hazard: i.hazard, lanes: lanesFor(i.temperature, i.productName),
  grams: billableGrams({ unitWeightG: i.unitWeightG, quantity: i.quantity, dims: i.dims }),
});

export const itemPermits = (i: Pick<ItemData, 'productName' | 'endUse' | 'hazard' | 'permits'>) =>
  permitsFor(i).map((p) => ({ ...p, record: i.permits[p.id] ?? null }));

export function buildPoolView({ pool, supplier, items, members, receipts, issues, config, hasPaymentDetails, now = new Date() }: ViewInput) {
  const planItems = items.map(toPlanItem);
  const plan = planPackages(planItems);
  const freightUsd = pool.freightQuoteUsd ?? estimateFreightUsd(plan.grossKg);
  const weights = sharingWeights(planItems, plan, pool.shareBy);
  const freight = splitByWeight(freightUsd, weights);
  const local = splitByWeight(pool.localCostUsd ?? 0, weights);
  const quoteOf = new Map(members.map((m) => [m.id, m.quote]));

  const itemViews = items.map((item, idx) => ({
    ...item,
    packageKey: plan.packageKeyByItem.get(item.id)!,
    packageLabel: packageLabel(plan.packageKeyByItem.get(item.id)!),
    billableKg: planItems[idx].grams / 1000,
    freightShareUsd: quoteOf.get(item.memberId)?.itemFreightUsd[item.id] ?? freight[idx],
    localShareUsd: local[idx],
    permitList: itemPermits(item),
  }));

  const memberViews = members.map((member) => {
    const mine = itemViews.filter((i) => i.memberId === member.id);
    const myReceipts = receipts.filter((r) => r.memberId === member.id);
    const live = costFor({
      config,
      lines: mine.map((i) => ({ goodsUsd: (i.unitPriceUsd ?? 0) * i.quantity, dutyPct: i.dutyPct, vatExempt: i.vatExempt, levyExempt: i.levyExempt })),
      freightUsd: round2(mine.reduce((s, i) => s + i.freightShareUsd, 0)),
      localUsd: round2(mine.reduce((s, i) => s + i.localShareUsd, 0)),
      withholdingExempt: member.withholdingExempt,
    });
    const cost = member.quote?.breakdown ?? live;
    const verifiedUsd = round2(myReceipts.filter((r) => r.status === 'verified').reduce((s, r) => s + r.amountUsd, 0));
    const solo = planPackages(planItems.filter((p) => mine.some((i) => i.id === p.id)));
    return {
      ...member,
      itemCount: mine.length,
      weightKg: mine.reduce((s, i) => s + i.billableKg, 0),
      missingPrices: mine.filter((i) => i.unitPriceUsd === null).length,
      cost,
      goodsUsd: cost.goodsUsd,
      freightShareUsd: cost.freightUsd,
      soloFreightEstimateUsd: estimateFreightUsd(solo.grossKg),
      dueUsd: cost.totalUsd,
      verifiedUsd,
      paid: mine.length > 0 && member.quote !== null && verifiedUsd >= cost.totalUsd - 0.005,
      overdue: member.quote !== null && new Date(member.quote.dueAt) < now,
      overLimit: member.quote === null && member.maxFreightUsd !== null && mine.length > 0 && cost.freightUsd > member.maxFreightUsd,
      receipts: myReceipts,
      issues: issues.filter((i) => i.memberId === member.id),
    };
  }).filter((m) => m.itemCount > 0 || m.receipts.length > 0 || m.issues.length > 0);

  const active = memberViews.filter((m) => m.itemCount > 0);
  const goodsUsd = round2(active.reduce((s, m) => s + m.goodsUsd, 0));
  const steps = clearingSteps({
    model: config.buyingModel, goodsUsd,
    cold: plan.packages.some((p) => !['ambient', 'hold'].includes(p.lane)),
    dangerous: items.some((i) => !['none', 'unknown', 'biological'].includes(i.hazard)) || plan.packages.some((p) => p.lane === 'dry_ice'),
  }).map((s) => ({ ...s, done: pool.clearing.includes(s.id) }));
  const left = (before: string) => steps.filter((s) => s.before === before && !s.done).map((s) => `Still to tick: ${s.label}.`);
  const upcoming = nextStage(pool.stage);
  const blockers = upcoming && pool.stage !== 'open'
    ? blockersFor(upcoming, {
        itemCount: items.length,
        itemsToCheck: items.filter((i) => i.needsReview).length,
        itemsWithoutPrice: items.filter((i) => i.unitPriceUsd === null || !i.priceConfirmed).length,
        itemsWithoutTaxCode: config.buyingModel === 'distributor' ? items.filter((i) => !i.taxConfirmed).length : 0,
        itemsWithoutUse: items.filter((i) => i.endUse === 'unknown').length,
        permitsMissing: itemViews.reduce((s, i) => s + i.permitList.filter((p) => p.level === 'required' && !p.record).length, 0),
        supplierApproved: supplier.approved,
        stockConfirmed: pool.stockConfirmed && pool.readyDate !== '',
        unverifiedMembers: active.filter((m) => !m.contactVerified).length,
        membersWithoutTin: config.buyingModel === 'labs_import' ? active.filter((m) => !m.tin).length : 0,
        overLimit: active.filter((m) => m.overLimit).map((m) => m.institution),
        freightQuoteUsd: pool.freightQuoteUsd,
        localCostUsd: pool.localCostUsd,
        hasPaymentDetails,
        tradeMissing: missingToTrade(config, now.toISOString().slice(0, 10)),
        unpaidMembers: active.filter((m) => !m.paid).length,
        supplierOrderRef: pool.supplierOrderRef,
        trackingNumber: pool.trackingNumber,
        stepsLeft: { ordered: left('ordered'), shipped: left('shipped'), completed: left('completed') },
      })
    : [];

  const quoted = active.filter((m) => m.quote);
  const collected = quoted.reduce((s, m) => s + m.cost.freightUsd + m.cost.localUsd, 0);
  return {
    ...pool,
    nextStage: pool.stage === 'open' || pool.stage === 'cancelled' ? null : upcoming,
    blockers,
    supplier,
    model: quoted[0]?.quote?.model ?? config.buyingModel,
    freightUsd,
    freightIsEstimate: pool.freightQuoteUsd === null,
    goodsKg: plan.goodsKg,
    grossKg: plan.grossKg,
    goodsUsd,
    feesUsd: round2(active.reduce((s, m) => s + m.cost.feeUsd, 0)),
    /** Transport and clearing that a removed lab no longer pays. Never passed to the others. */
    shortfallUsd: quoted.length > 0 ? Math.max(0, round2(freightUsd + (pool.localCostUsd ?? 0) - collected)) : 0,
    conformityNeeded: needsConformityCertificate(goodsUsd),
    steps,
    packages: plan.packages,
    items: itemViews,
    members: memberViews,
  };
}
export type PoolView = ReturnType<typeof buildPoolView>;
export type MemberView = PoolView['members'][number];
export type ItemView = PoolView['items'][number];

const DAY = 86_400_000;
export function makeQuote(view: PoolView, member: MemberView, config: BusinessConfig, pay: { payTo: string; feePayTo: string }, now: Date): Quote {
  const ready = Math.max(new Date(`${view.readyDate}T00:00:00Z`).getTime(), now.getTime() + config.paymentDays * DAY);
  const day = (offset: number) => new Date(ready + offset * DAY).toISOString().slice(0, 10);
  const typical = config.transitDays + config.clearingDays;
  return {
    number: `${view.poolCode}-Q${member.id}`,
    model: config.buyingModel,
    breakdown: member.cost,
    itemFreightUsd: Object.fromEntries(view.items.filter((i) => i.memberId === member.id).map((i) => [i.id, i.freightShareUsd])),
    issuedAt: now.toISOString(),
    dueAt: new Date(now.getTime() + config.paymentDays * DAY).toISOString(),
    seller: config.buyingModel === 'distributor' ? config.importer.name : view.supplier.name,
    ...pay,
    ugxPerUsd: config.ugxPerUsd,
    deliveryFrom: day(typical),
    deliveryTo: day(typical + 7),
  };
}

/** What one lab may see of a pool: its own items and money, and only totals for the rest. */
export function memberPoolView(v: PoolView, me: MemberView) {
  return {
    id: v.id, poolCode: v.poolCode, supplierName: v.supplier.name, stage: v.stage, closesAt: v.closesAt,
    labCount: v.members.filter((m) => m.itemCount > 0).length,
    freightUsd: v.freightUsd, freightIsEstimate: v.freightIsEstimate, localIsEstimate: v.localCostUsd === null,
    goodsKg: v.goodsKg, shareBy: v.shareBy, carrier: v.carrier, trackingNumber: v.trackingNumber,
    model: me.quote?.model ?? v.model, me, items: v.items.filter((i) => i.memberId === me.id),
  };
}
export type MemberPoolView = ReturnType<typeof memberPoolView>;

export interface EstimateLine {
  productName: string; quantity: number; unitPriceUsd: number | null; unitWeightG: number; dims: Dimensions | null;
  temperature: Temperature; hazard: Hazard; dutyPct: number;
}
/** Price a basket for one supplier: best guess if the pool closed now, and the most it could be if nobody else joins. */
export function estimateOrder(lines: EstimateLine[], others: PlanItem[], config: BusinessConfig, shareBy: ShareBy, withholdingExempt: boolean) {
  const mine = lines.map((l, i) => toPlanItem({ ...l, id: -1 - i }));
  const shared = [...others, ...mine];
  const plan = planPackages(shared);
  const shares = splitByWeight(estimateFreightUsd(plan.grossKg), sharingWeights(shared, plan, shareBy));
  const nowUsd = round2(shares.slice(others.length).reduce((s, x) => s + x, 0));
  const aloneUsd = estimateFreightUsd(planPackages(mine).grossKg);
  const cost = (freightUsd: number) => costFor({
    config, freightUsd, localUsd: 0, withholdingExempt,
    lines: lines.map((l) => ({ goodsUsd: (l.unitPriceUsd ?? 0) * l.quantity, dutyPct: l.dutyPct, vatExempt: false, levyExempt: false })),
  });
  return { now: cost(Math.min(nowUsd, aloneUsd)), alone: cost(aloneUsd), missingPrices: lines.filter((l) => l.unitPriceUsd === null).length };
}
export type OrderEstimate = ReturnType<typeof estimateOrder>;
