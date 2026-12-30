import React, { useCallback, useEffect, useState } from 'react';
import { splitDetails } from '../../lib/sequence';
import { PoolDetails } from '../SequenceForm';
import { Trash2 } from 'lucide-react';
import type { PublicConfig } from '../../lib/business';
import { closingTime, count, day, kg, timeLeft, usd } from '../../lib/poolFormatting';
import { POOL_STAGES, type PoolStage } from '../../lib/poolLifecycle';
import type { IssueKind, MemberPoolView, ReceiptData } from '../../lib/poolView';
import { apiService, type AuthUserDto } from '../../services/apiService';
import { CostLines } from '../CostLines';
import { cardClass, ConfirmButton, Field, inputClass, Notice, primaryClass, secondaryClass, useAction } from '../ui';
import { ProForma } from './ProForma';
import { ReceiptForm } from './ReceiptForm';

export const STEPS: Array<{ label: string; from: PoolStage }> = [
  { label: 'Open', from: 'open' }, { label: 'Price check', from: 'closed' }, { label: 'Payment', from: 'payment_due' },
  { label: 'Bought', from: 'ordered' }, { label: 'Shipped', from: 'shipped' }, { label: 'Customs', from: 'arrived' }, { label: 'Delivered', from: 'completed' },
];
const at = (stage: PoolStage) => (POOL_STAGES as readonly string[]).indexOf(stage);
export const stepOf = (stage: PoolStage) => STEPS.reduce((found, s, i) => (at(s.from) <= at(stage) ? i : found), 0);

function nextFor(pool: MemberPoolView): string {
  const labs = pool.model === 'labs_import';
  if (pool.me.itemCount === 0) return 'Nothing of yours is left in this order.';
  switch (pool.stage) {
    case 'open': return 'You can still change your order. You pay nothing yet.';
    case 'closed': return 'We are confirming price, stock and storage with the supplier. Next you get a final price to accept or decline.';
    case 'payment_due': return pool.me.paid ? 'Your payment is confirmed. We buy once every lab has paid or dropped out.' : 'Your final price is ready. It will not change.';
    case 'paid': return 'Every lab has paid. We are buying your order now.';
    case 'ordered': return 'Bought. The supplier is preparing the shipment.';
    case 'shipped': return labs ? 'On its way. Get your customs papers and permits ready.' : 'On its way to Uganda.';
    case 'arrived': return labs ? 'Arrived. Clear your items through customs, and pay URA by bank only.' : 'In Uganda. We are clearing it through customs for you.';
    case 'completed': return 'Delivered. Check it now and report any problem within 2 days.';
    case 'cancelled': return pool.me.issues.some((i) => i.kind === 'refund') ? 'This order was cancelled and you get your money back.' : 'This order was cancelled. You owe nothing.';
  }
}

export function MyOrdersView({ user, config, onSignIn, onStart }: { user: AuthUserDto | null; config: PublicConfig | null; onSignIn: () => void; onStart: () => void }) {
  const [pools, setPools] = useState<MemberPoolView[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!user) return;
    try {
      setPools((await apiService.pools.mine()).pools);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not load your orders.');
    }
  }, [user]);
  useEffect(() => { void load(); }, [load]);

  if (!user) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-2xl font-bold">My pool orders</h1>
        <p className="text-slate-700">Sign in to see your orders. To check one order by its code, use Help.</p>
        <button type="button" onClick={onSignIn} className={primaryClass}>Sign in</button>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl font-bold">My pool orders</h1>
      {error && <Notice kind="error">{error}</Notice>}
      {pools === null ? !error && <p className="text-slate-600">Loading...</p>
        : pools.length === 0 ? <p className="text-slate-700">No orders yet. <button type="button" onClick={onStart} className="min-h-11 font-semibold underline underline-offset-4">Start one</button></p>
          : pools.map((pool) => <OrderCard key={pool.id} pool={pool} config={config} reload={load} />)}
    </div>
  );
}

function OrderCard({ pool, config, reload }: { pool: MemberPoolView; config: PublicConfig | null; reload: () => Promise<void> }) {
  const { me } = pool;
  const { quote } = me;
  const { busy, run, messages } = useAction(reload);
  const [printing, setPrinting] = useState(false);
  const open = pool.stage === 'open';
  const step = stepOf(pool.stage);
  const checking = me.receipts.filter((r) => r.status === 'submitted').reduce((s, r) => s + r.amountUsd, 0);
  const owed = Math.max(0, me.dueUsd - me.verifiedUsd - checking);
  const mustPay = pool.stage === 'payment_due' && me.itemCount > 0 && !me.paid;
  const untouched = !me.receipts.some((r) => r.status !== 'rejected');

  return (
    <article className={`${cardClass} space-y-4`} aria-label={`${pool.supplierName} order ${pool.poolCode}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">{pool.supplierName}</h2>
          <p className="text-sm text-slate-600">{pool.poolCode}{open && ` · Closes ${closingTime(pool.closesAt)}, ${timeLeft(pool.closesAt)}`}</p>
        </div>
        {pool.trackingNumber && <p className="text-sm">Tracking: <strong>{pool.carrier} {pool.trackingNumber}</strong></p>}
      </header>

      {pool.stage !== 'cancelled' && (
        <div className="space-y-1.5">
          <ol className="flex gap-1" aria-label="Progress">
            {STEPS.map((s, i) => (
              <li key={s.label} aria-current={i === step ? 'step' : undefined} className={`flex-1 pt-1.5 border-t-4 text-sm ${i <= step ? 'border-emerald-700' : 'border-slate-200'} ${i === step ? 'font-semibold' : 'text-slate-600'}`}>
                <span className="max-sm:sr-only">{s.label}</span>
              </li>
            ))}
          </ol>
          <p className="sm:hidden text-sm font-semibold">Step {step + 1} of {STEPS.length}: {STEPS[step].label}</p>
        </div>
      )}
      <p>{nextFor(pool)}</p>
      {quote && !['completed', 'cancelled'].includes(pool.stage) && <p className="text-sm text-slate-700">Expected in {me.deliveryCity || 'your city'}: {day(quote.deliveryFrom)} to {day(quote.deliveryTo)}. An estimate, not a promise.</p>}
      {me.overLimit && <Notice kind="warn">Your transport share is above your limit of {usd(me.maxFreightUsd!)}. Unless it falls, this order waits for next week.</Notice>}
      {messages}

      <ul className="divide-y divide-slate-200 border-y border-slate-200">
        {pool.items.map((item) => (
          <li key={item.id} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <div className="flex-1 max-sm:basis-full">
              <p className="font-medium">{item.productName}</p>
              {splitDetails(item.note).details && <PoolDetails text={splitDetails(item.note).details} name={`item-${item.id}`} />}
              <p className="text-slate-600">{item.packageLabel}{item.needsReview && '. We are checking storage'}</p>
              {item.permitList.filter((p) => p.level === 'required').map((p) => (
                <p key={p.id} className={p.record ? 'text-emerald-800' : 'text-amber-900'}>
                  {p.title}: {p.record ? (p.record.status === 'have' ? `recorded, ${p.record.reference}` : 'not needed') : `send us the number. ${p.todo}`}
                </p>
              ))}
            </div>
            {open ? (
              <input
                type="number" min={1} defaultValue={item.quantity} key={item.quantity} disabled={busy} aria-label={`Quantity of ${item.productName}`}
                onBlur={(e) => { const next = Number(e.target.value); if (next !== item.quantity) void run(() => apiService.pools.changeQuantity(item.id, next)); }}
                className={`${inputClass} !w-24`}
              />
            ) : <span className="tabular-nums">× {item.quantity}</span>}
            <span className="ml-auto text-right tabular-nums">
              {item.unitPriceUsd === null ? 'Price coming' : usd(item.unitPriceUsd * item.quantity)}
              {item.unitPriceUsd !== null && !item.priceConfirmed && <span className="block text-slate-600">not confirmed yet</span>}
            </span>
            {open && (
              <button type="button" disabled={busy} aria-label={`Remove ${item.productName}`} onClick={() => void run(() => apiService.pools.removeItem(item.id), 'Item removed.')} className="size-11 inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-red-800 hover:bg-red-50"><Trash2 className="size-5" /></button>
            )}
          </li>
        ))}
      </ul>

      {me.itemCount > 0 && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="space-y-3">
            <h3 className="font-semibold">{quote ? `Final price, quote ${quote.number}` : 'Estimated price'}</h3>
            <CostLines cost={me.cost} model={pool.model} rate={quote ? quote.ugxPerUsd : config?.ugxPerUsd ?? null} taxesConfirmed={quote !== null && pool.model === 'distributor'} freightEstimate={!quote && pool.freightIsEstimate} unpriced={pool.items.filter((i) => i.unitPriceUsd === null).length} />
            {!quote && pool.localIsEstimate && <p className="text-sm text-slate-600">Clearing and handling charges are added in your final price.</p>}
            <p className="text-sm text-slate-600">
              {count(pool.labCount, 'lab')} {pool.labCount === 1 ? 'pays' : 'share'} one {usd(pool.freightUsd)} transport charge, split by weight{pool.shareBy === 'packed' && ' with box and coolant'}.
              {me.freightShareUsd < me.soloFreightEstimateUsd - 1 && ` Your share is ${usd(me.freightShareUsd)}. Alone it would be about ${usd(me.soloFreightEstimateUsd)}.`} Your items weigh about {kg(me.weightKg)}.
            </p>
            <button type="button" className={secondaryClass} onClick={() => setPrinting(true)}>{quote ? 'Pro-forma invoice for your finance office' : 'Print this estimate'}</button>
          </div>

          <div className="space-y-4">
            {mustPay && quote && (
              <>
                <div>
                  <h3 className="font-semibold">How to pay, by {day(quote.dueAt)}</h3>
                  {me.overdue && <p className="text-sm font-medium text-red-800">The last day has passed. Pay today or your order moves to next week.</p>}
                  <p className="mt-2 text-sm">Pay {usd(quote.breakdown.totalUsd - (quote.feePayTo ? quote.breakdown.feeUsd : 0))} to {quote.seller}:</p>
                  <p className="p-3 mt-1 rounded-lg bg-slate-100 whitespace-pre-wrap text-sm break-words">{quote.payTo}{'\n'}Reference: {quote.number}</p>
                  {quote.feePayTo && <><p className="mt-2 text-sm">Pay the {usd(quote.breakdown.feeUsd)} fee to HelixPool:</p><p className="p-3 mt-1 rounded-lg bg-slate-100 whitespace-pre-wrap text-sm break-words">{quote.feePayTo}{'\n'}Reference: {quote.number}-FEE</p></>}
                  <p className="mt-2 text-sm text-slate-700">These details only ever appear here. If a message gives you other bank details, do not pay. Call us.</p>
                </div>
                {owed >= 0.01
                  ? <ReceiptForm key={me.receipts.length} suggestedAmount={quote.feePayTo && untouched ? quote.breakdown.totalUsd - quote.breakdown.feeUsd : owed} submitLabel="Send receipt" onSubmit={async (r) => { await apiService.pools.sendReceipt(pool.id, r); await reload(); }} />
                  : <p className="text-sm font-medium">We are checking your payment with the bank. Nothing more to pay.</p>}
              </>
            )}
            <ReceiptList receipts={me.receipts} />
            {mustPay && untouched && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <p className="text-sm">Not happy with the price? It costs nothing to leave.</p>
                <div className="flex flex-wrap gap-2">
                  <ConfirmButton disabled={busy} label="Move to next week" confirmLabel="Yes, move it" onConfirm={() => void run(() => apiService.pools.decline(pool.id, 'roll'), 'Moved to next week’s order. You will get a new price.')} />
                  <ConfirmButton disabled={busy} label="Decline" confirmLabel="Yes, cancel my order" onConfirm={() => void run(() => apiService.pools.decline(pool.id, 'drop'), 'Your order is cancelled. You owe nothing.')} />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {me.issues.length > 0 && (
        <ul className="space-y-2 text-sm">
          {me.issues.map((i) => (
            <li key={i.id} className="p-3 rounded-lg bg-slate-100">
              <strong>{i.kind === 'refund' ? `Refund of ${usd(i.refundUsd)}` : 'Your report'}</strong>: {i.details}
              <br />{i.status === 'open' ? 'We are working on it.' : `Settled: ${i.resolution}${i.kind !== 'refund' && i.refundUsd > 0 ? ` Refund: ${usd(i.refundUsd)}.` : ''}`}
            </li>
          ))}
        </ul>
      )}
      {['shipped', 'arrived', 'completed'].includes(pool.stage) && me.itemCount > 0 && <ReportProblem busy={busy} onSend={(kind, details) => run(() => apiService.pools.reportIssue(pool.id, kind, details), 'Thank you. Our team will contact you.')} />}
      {printing && <ProForma pool={pool} config={config} onClose={() => setPrinting(false)} />}
    </article>
  );
}

const PROBLEMS: Array<[IssueKind, string]> = [['missing', 'Something is missing'], ['damaged', 'Damaged'], ['warm', 'Arrived warm or thawed'], ['wrong', 'Wrong item'], ['other', 'Something else']];
function ReportProblem({ busy, onSend }: { busy: boolean; onSend: (kind: string, details: string) => Promise<boolean> }) {
  const [kind, setKind] = useState<string>('missing');
  const [details, setDetails] = useState('');
  return (
    <details>
      <summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Report a problem</summary>
      <form className="space-y-3 pt-2 max-w-lg" onSubmit={(e: React.FormEvent) => { e.preventDefault(); void onSend(kind, details).then((ok) => ok && setDetails('')); }}>
        <Field label="What happened"><select value={kind} onChange={(e) => setKind(e.target.value)} className={inputClass}>{PROBLEMS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        <Field label="Which item, and what you saw" hint="Keep the packaging and take photos. We may ask for them."><textarea required rows={3} value={details} onChange={(e) => setDetails(e.target.value)} className={inputClass} /></Field>
        <button type="submit" disabled={busy} className={primaryClass}>Send report</button>
      </form>
    </details>
  );
}

const RECEIPT_STATUS = { submitted: 'Being checked', verified: 'Confirmed', rejected: 'Not accepted' };
function ReceiptList({ receipts }: { receipts: ReceiptData[] }) {
  if (receipts.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm">
      {receipts.map((r) => (
        <li key={r.id} className="flex flex-wrap justify-between gap-x-3 tabular-nums">
          <span>{usd(r.amountUsd)} · {r.reference || r.fileName}</span>
          <span className={r.status === 'rejected' ? 'text-red-800' : ''}>{RECEIPT_STATUS[r.status]}{r.adminNote && `: ${r.adminNote}`}</span>
        </li>
      ))}
    </ul>
  );
}
