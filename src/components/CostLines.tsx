import type { BuyingModel } from '../lib/business';
import type { CostBreakdown } from '../lib/landedCost';
import { ugx, usd } from '../lib/poolFormatting';

/** One price list used everywhere. Pass `high` to show a range. */
export function CostLines({ cost, high, model, rate, taxesConfirmed = false, freightEstimate = false, unpriced = 0 }: {
  cost: CostBreakdown; high?: CostBreakdown; model: BuyingModel; rate: number | null; taxesConfirmed?: boolean; freightEstimate?: boolean;
  /** Items still without a price. A total that leaves them out must not look final. */
  unpriced?: number;
}) {
  const range = (key: keyof CostBreakdown) => {
    const [a, b] = [cost[key], high?.[key] ?? cost[key]];
    return Math.abs(b - a) < 0.005 ? usd(a) : `${usd(a)} to ${usd(b)}`;
  };
  const labs = model === 'labs_import';
  const rows: Array<[string, string]> = [
    ['Goods', unpriced === 0 ? range('goodsUsd') : cost.goodsUsd > 0 ? `${range('goodsUsd')} so far` : 'Price to come'],
    [`Your share of transport${freightEstimate ? ' (estimate)' : ''}`, range('freightUsd')],
    ...(cost.localUsd > 0 ? [['Clearing, handling and bank charges', range('localUsd')] as [string, string]] : []),
    ...(!labs ? [
      [`Import duty and levies${taxesConfirmed ? '' : ' (estimate)'}`, usdRange(cost.dutyUsd + cost.leviesUsd, (high ?? cost).dutyUsd + (high ?? cost).leviesUsd)] as [string, string],
      ...(cost.marginUsd > 0 ? [["Importer's margin", range('marginUsd')] as [string, string]] : []),
      ['VAT', range('vatUsd')] as [string, string],
    ] : []),
    ['HelixPool fee', range('feeUsd')],
  ];
  const total = unpriced > 0 ? 'Total without the missing prices' : labs ? 'To pay now' : 'Total, taxes included';
  return (
    <dl className="text-sm tabular-nums space-y-1.5">
      {rows.map(([label, value]) => <Row key={label} label={label} value={value} />)}
      <Row strong label={total} value={range('totalUsd')} />
      {labs && (
        <>
          <Row label={`You pay URA at customs${taxesConfirmed ? '' : ' (estimate)'}`} value={range('payUraUsd')} />
          <Row strong label="Everything together" value={range('landedUsd')} />
        </>
      )}
      {rate && <p className="text-right text-slate-600">about {ugx((high ?? cost).landedUsd, rate)}{high && cost.landedUsd !== high.landedUsd ? ' at most' : ''}</p>}
    </dl>
  );
}
const usdRange = (a: number, b: number) => (Math.abs(b - a) < 0.005 ? usd(a) : `${usd(a)} to ${usd(b)}`);

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'pt-1.5 border-t border-slate-200 font-semibold text-slate-900' : 'text-slate-700'}`}>
      <dt>{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
