/**
 * Stages of a weekly supplier pool, in order. Labs pay before anything is bought, so nobody orders
 * goods that are not paid for. `cancelled` is reached when a pool empties or staff cancel it.
 */
export const POOL_STAGES = ['open', 'closed', 'payment_due', 'paid', 'ordered', 'shipped', 'arrived', 'completed'] as const;

export type PoolStage = (typeof POOL_STAGES)[number] | 'cancelled';

export const STAGE_LABELS: Record<PoolStage, string> = {
  open: 'Open for orders',
  closed: 'Confirming price and stock',
  payment_due: 'Quotes sent, waiting for payment',
  paid: 'Paid, ready to buy',
  ordered: 'Bought from supplier',
  shipped: 'Shipped',
  arrived: 'In Uganda, clearing customs',
  completed: 'Delivered',
  cancelled: 'Cancelled',
};

/** What the staff button says when moving a pool into each stage. */
export const ADVANCE_LABELS: Partial<Record<PoolStage, string>> = {
  payment_due: 'Send final quotes to labs',
  paid: 'All paid, close payments',
  ordered: 'Mark as bought from supplier',
  shipped: 'Mark as shipped',
  arrived: 'Mark as arrived in Uganda',
  completed: 'Mark as delivered',
};

/** Items can be corrected until quotes go out. After that every price is fixed. */
export const EDITABLE_STAGES: PoolStage[] = ['open', 'closed'];

export const MIN_CYCLE_DAYS = 5;
export const MAX_CYCLE_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function nextStage(stage: PoolStage): PoolStage | null {
  const idx = (POOL_STAGES as readonly string[]).indexOf(stage);
  return idx < 0 || idx === POOL_STAGES.length - 1 ? null : POOL_STAGES[idx + 1];
}

/** The window after `previousClose`, skipping whole cycles if nobody visited for a while. */
export function nextWindow(
  previousClose: Date,
  cycleDays: number,
  now: Date
): { opensAt: Date; closesAt: Date } {
  const cycleMs = cycleDays * DAY_MS;
  const missed = Math.max(0, Math.floor((now.getTime() - previousClose.getTime()) / cycleMs));
  const opensAt = new Date(previousClose.getTime() + missed * cycleMs);
  return { opensAt, closesAt: new Date(opensAt.getTime() + cycleMs) };
}

export interface AdvanceFacts {
  itemCount: number;
  itemsToCheck: number;
  itemsWithoutPrice: number;
  itemsWithoutTaxCode: number;
  itemsWithoutUse: number;
  permitsMissing: number;
  supplierApproved: boolean;
  stockConfirmed: boolean;
  unverifiedMembers: number;
  membersWithoutTin: number;
  overLimit: string[];
  freightQuoteUsd: number | null;
  localCostUsd: number | null;
  hasPaymentDetails: boolean;
  tradeMissing: string[];
  unpaidMembers: number;
  supplierOrderRef: string;
  trackingNumber: string;
  stepsLeft: { ordered: string[]; shipped: string[]; completed: string[] };
}

/** Everything still missing before a pool may enter `to`. Empty means it can go ahead. */
export function blockersFor(to: PoolStage, f: AdvanceFacts): string[] {
  const out: string[] = [];
  const n = (value: number, word: string) => `${value} ${word}${value === 1 ? '' : 's'}`;
  if (f.itemCount === 0) out.push('The pool has no items.');
  if (to === 'payment_due') {
    if (!f.supplierApproved) out.push('Approve this supplier first. A lab suggested it.');
    if (f.itemsToCheck > 0) out.push(`Check storage and hazard for ${n(f.itemsToCheck, 'item')}.`);
    if (f.itemsWithoutPrice > 0) out.push(`Confirm the supplier's price for ${n(f.itemsWithoutPrice, 'item')}.`);
    if (!f.stockConfirmed) out.push('Record that the supplier confirmed stock and a ready date.');
    if (f.itemsWithoutUse > 0) out.push(`Ask what ${n(f.itemsWithoutUse, 'item')} will be used for.`);
    if (f.itemsWithoutTaxCode > 0) out.push(`Confirm the customs code and duty for ${n(f.itemsWithoutTaxCode, 'item')}.`);
    if (f.permitsMissing > 0) out.push(`Record ${n(f.permitsMissing, 'permit')}, or move those items to next week.`);
    if (f.freightQuoteUsd === null) out.push('Enter the transport charge.');
    if (f.localCostUsd === null) out.push('Enter clearing, handling and bank charges.');
    for (const lab of f.overLimit) out.push(`${lab} is over its transport limit. Move its order to next week.`);
    if (f.unverifiedMembers > 0) out.push(`Confirm the email or phone of ${n(f.unverifiedMembers, 'lab')}.`);
    if (f.membersWithoutTin > 0) out.push(`Get the TIN of ${n(f.membersWithoutTin, 'lab')}. Each lab clears under its own TIN.`);
    if (!f.hasPaymentDetails) out.push('Add payment details and have a second person approve them.');
    out.push(...f.tradeMissing);
  }
  if (to === 'paid' && f.unpaidMembers > 0) out.push(`Waiting for confirmed payment from ${n(f.unpaidMembers, 'lab')}.`);
  if (to === 'ordered') {
    if (!f.supplierOrderRef.trim()) out.push("Enter the supplier's order number.");
    out.push(...f.stepsLeft.ordered);
  }
  if (to === 'shipped') {
    if (!f.trackingNumber.trim()) out.push('Enter the tracking number.');
    out.push(...f.stepsLeft.shipped);
  }
  if (to === 'completed') out.push(...f.stepsLeft.completed);
  return out;
}
