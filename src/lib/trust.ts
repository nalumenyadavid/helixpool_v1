/**
 * Rules that make a seller safe to buy from: the written promise on faulty goods, proof that ends,
 * delivery records, and a monthly fee that starts only after orders were won.
 */
import type { BusinessConfig } from './business.ts';
import type { Brand, Distributor, MarketOrder, RequestItem } from './market.ts';

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Quotes are due within two working days. Weekends do not count. */
export const TARGET_HOURS = 48;
/** Working hours after which a silent seller is reminded. */
export const CHASE_AT = [20, 40];
export const ENOUGH_QUOTES = 2;
export const WARN_DAYS = 30;

export function addWorkingDays(date: string, n: number): string {
  let t = Date.parse(date);
  for (let left = n; left > 0; ) {
    t += DAY;
    if (![0, 6].includes(new Date(t).getUTCDay())) left -= 1;
  }
  return iso(t);
}

// ---------------------------------------------------------------- the promise

export interface PromiseTerms { reportDays: number; answerDays: number; fixDays: number; wording: string }
/** What a seller agreed to, in the exact words it saw. Copied onto every quote and order, so later edits never change it. */
export interface Promised { text: string; by: string; at: string; how: 'online' | 'paper'; reportDays: number; answerDays: number; fixDays: number }

export const DEFAULT_PROMISE: PromiseTerms = {
  reportDays: 3, answerDays: 2, fixDays: 14,
  wording: [
    'If goods arrive wrong, missing, damaged, too warm or expired, we put it right at our own cost.',
    'The lab reports the problem in HelixPool within {report} working days of delivery, with photos where it can.',
    'We answer within {answer} working days.',
    'Within {fix} days of the report we replace the goods, or refund their full price with delivery and tax. The lab chooses. If we cannot replace them in time, we refund.',
    'We pay for the return or disposal of faulty goods.',
    'This does not cover goods the lab stored wrongly after delivery, or problems it reports too late.',
    'The sale is between the lab and us. HelixPool records the problem and how it was settled.',
  ].join('\n'),
};
export const promiseText = (p: PromiseTerms) =>
  p.wording.replaceAll('{report}', String(p.reportDays)).replaceAll('{answer}', String(p.answerDays)).replaceAll('{fix}', String(p.fixDays));
export const promised = (p: PromiseTerms, by: string, at: string, how: Promised['how']): Promised =>
  ({ text: promiseText(p), by, at, how, reportDays: p.reportDays, answerDays: p.answerDays, fixDays: p.fixDays });

export type Remedy = 'replace' | 'refund';
export type Outcome = 'replaced' | 'refunded' | 'other';
export const REMEDY_LABELS: Record<Remedy, string> = { replace: 'Replace the goods', refund: 'Refund the money' };
export const OUTCOME_LABELS: Record<Outcome, string> = { replaced: 'Replaced', refunded: 'Refunded', other: 'Settled another way' };
export interface Claim { at: string; wants: Remedy; answerBy: string; fixBy: string; late: boolean; plan: Remedy | ''; planOn: string; outcome: Outcome | ''; settledOn: string }
export const lastDayToReport = (o: Pick<MarketOrder, 'deliveredOn' | 'quote'>, p: PromiseTerms) => addWorkingDays(o.deliveredOn, o.quote.promise?.reportDays ?? p.reportDays);

// ---------------------------------------------------------------- proof that ends

/** Checked by staff, and not past its end date. */
export const brandLive = (b: Pick<Brand, 'checkedOn' | 'expiresOn'>, on: string) => b.checkedOn !== '' && (!b.expiresOn || b.expiresOn >= on);
export const endsSoon = (b: Pick<Brand, 'checkedOn' | 'expiresOn'>, on: string) => b.checkedOn !== '' && Boolean(b.expiresOn) && b.expiresOn <= iso(Date.parse(on) + WARN_DAYS * DAY);

// ---------------------------------------------------------------- delivery records

export interface Batch { itemId: number; lot: string; expires: string }
export interface ColdRecord { method: string; packedC: number | null; arrivedC: number | null }
export const isCold = (i: Pick<RequestItem, 'temperature'>) => ['4C', 'minus20', 'minus80', 'dry_ice'].includes(i.temperature);
/** Batches with less shelf life than the seller promised in its quote. */
export const shortDated = (o: Pick<MarketOrder, 'batches' | 'quote' | 'deliveredOn'>, on: string) =>
  o.batches.filter((b) => b.expires && b.expires < iso(Date.parse(o.deliveredOn || on) + (o.quote.shelfMonths ?? 0) * 30 * DAY));

export interface StoredFile { id: number; kind: 'brand' | 'order' | 'approval'; refId: number; label: string; by: 'seller' | 'lab' | 'staff'; fileName: string; mimeType: string; createdAt: string }
export interface Upload { fileName: string; mimeType: string; content: string }
const STARTS: Record<string, (head: string) => boolean> = {
  'application/pdf': (h) => h.startsWith('%PDF-'), 'image/png': (h) => h.startsWith('\x89PNG\r\n\x1a\n'),
  'image/jpeg': (h) => h.startsWith('\xff\xd8\xff'), 'image/webp': (h) => h.startsWith('RIFF') && h.slice(8, 12) === 'WEBP',
};
/** Read a file sent with a form. Null when there is none; throws a plain message when it is not safe to keep. */
export function readUpload(value: unknown): Upload | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const content = typeof v.contentBase64 === 'string' ? v.contentBase64 : '';
  if (!content) return null;
  if (content.length > 5 * 1024 * 1024 * 4 / 3 + 4) throw new Error('The file must be smaller than 5 MB.');
  const mimeType = String(v.mimeType ?? '').toLowerCase();
  // Only the characters of base64, and the first bytes must match the type it claims.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content) || content.length % 4 || !STARTS[mimeType]?.(atob(content.slice(0, 24)))) throw new Error('Attach a PDF, PNG, JPEG or WebP file.');
  return { mimeType, content, fileName: String(v.fileName ?? '').slice(0, 120).replace(/[^\w.\- ]/g, '_') || 'file' };
}

// ---------------------------------------------------------------- proof before price

/** Orders that count as won: delivered, with no open problem. */
export const wonOrders = (orders: MarketOrder[]) => orders.filter((o) => o.status === 'delivered' && (!o.problem || o.problemSettled));
export interface Plan { state: 'free' | 'notice' | 'paid' | 'ended'; won: number; left: number; feeUsd: number; until: string }
/** Free until enough orders were won, then 30 days' notice, then a flat monthly fee. No fee set means free for everyone. */
export function planFor(d: Pick<Distributor, 'planUntil' | 'planFeeUsd'>, won: number, c: Pick<BusinessConfig, 'partnerFeeUsd' | 'freeOrders'>, on: string): Plan {
  const plan = { won, left: Math.max(0, c.freeOrders - won), feeUsd: c.partnerFeeUsd, until: d.planUntil };
  if (c.partnerFeeUsd === 0) return { ...plan, state: 'free' };
  if (d.planUntil >= on) return { ...plan, state: d.planFeeUsd > 0 ? 'paid' : 'notice' };
  if (won < c.freeOrders) return { ...plan, state: 'free' };
  return { ...plan, state: d.planUntil ? 'ended' : 'notice' };
}

// ---------------------------------------------------------------- repeat orders

export interface Reminder { id: number; userId: number; orderId: number; name: string; lastsDays: number; runsOutOn: string; remindOn: string; sentAt: string }
export const LASTS = [14, 30, 60, 90, 180, 365];
/** Remind early enough to order again: the seller's delivery time and a week. */
export function reminderDates(from: string, lastsDays: number, deliveryDays: number, on: string) {
  const runsOutOn = iso(Date.parse(from) + lastsDays * DAY);
  const early = iso(Date.parse(runsOutOn) - (deliveryDays + 7) * DAY);
  return { runsOutOn, remindOn: early > on ? early : iso(Date.parse(on) + DAY) };
}
