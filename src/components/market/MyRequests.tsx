import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { BasketEstimate } from '../../lib/basket';
import { CONDITION_LABELS, money, ORDER_LABELS, today, totals, type Condition } from '../../lib/market';
import { isCold, LASTS, OUTCOME_LABELS, REMEDY_LABELS, type Outcome, type Remedy } from '../../lib/trust';
import type { LabOrder, LabRequest, LabRequests, MarketPlan } from '../../lib/marketService';
import { closingTime, count, day, ugx, usd } from '../../lib/poolFormatting';
import { apiService, type AuthUserDto, type DraftLine } from '../../services/apiService';
import { draftAgain, marketApi, type QuoteDraft } from '../../services/marketApi';
import { cardClass, ConfirmButton, Field, inputClass, Notice, primaryClass, quietClass, secondaryClass, useAction } from '../ui';
import { emptyLine } from '../pooledpay/OrderView';
import { FileField, FileList, PoolNudge, PromiseDetails, Record as SellerRecord, type FilePick } from './Parts';
import { PaperDialog, type Paper } from './Papers';
import { SequenceView } from '../SequenceForm';
import { QuoteForm } from './QuoteForm';

type Invite = LabRequest['invites'][number];
type Run = ReturnType<typeof useAction>['run'];

export function MyRequests({ user, note, onSignIn, onStart, onAgain, onPool }: {
  user: AuthUserDto | null; note: string; onSignIn: () => void; onStart: () => void; onAgain: (list: QuoteDraft[]) => void; onPool: (lines: DraftLine[]) => void;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof marketApi.mine>> | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await marketApi.mine()); setError(''); } catch (err) { setError(err instanceof Error ? err.message : 'We could not load your requests.'); }
  }, []);
  useEffect(() => {
    if (!user) return;
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [user, load]);

  if (!user) return <div className="space-y-3"><h1 className="font-display text-2xl font-bold">My requests</h1><p>Sign in to see your quotes and orders.</p><button type="button" className={primaryClass} onClick={onSignIn}>Sign in</button></div>;
  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl font-bold">My requests</h1>
      {note && <Notice kind="good">{note}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <p>Loading...</p>}
      {data && <Routine data={data} reload={load} />}
      {data?.requests.length === 0 && <div className={`${cardClass} space-y-3`}><p>Nothing here yet. Pick items in the marketplace or paste your list, and quotes will appear here side by side.</p><button type="button" className={primaryClass} onClick={onStart}>Open the marketplace</button></div>}
      {data?.requests.map((r, n) => <Request key={r.id} r={r} rate={data.ugxPerUsd} startOpen={n === 0 || (r.status === 'open' && r.orders.length === 0 && r.rows.length > 0) || r.orders.some((o) => ['placed', 'accepted', 'dispatched', 'with_office'].includes(o.status))} reminders={data.reminders} reload={load} onAgain={onAgain} onPool={onPool} />)}
    </div>
  );
}

const LAST_LABELS: Record<number, string> = { 14: '2 weeks', 30: '1 month', 60: '2 months', 90: '3 months', 180: '6 months', 365: '1 year' };
/** Orders the lab repeats, with the ones that run out soon first. */
function Routine({ data, reload }: { data: LabRequests; reload: () => Promise<void> }) {
  const { busy, run, messages } = useAction(reload);
  if (data.reminders.length === 0) return null;
  const find = (id: number) => data.requests.flatMap((r) => r.orders.map((o) => ({ r, o }))).find((x) => x.o.id === id);
  return (
    <section className={`${cardClass} space-y-3 text-sm`} aria-labelledby="routine-title">
      <h2 id="routine-title" className="font-display text-lg font-bold">Routine items</h2>
      {messages}
      <ul>{data.reminders.map((m) => {
        const at = find(m.orderId);
        return (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 border-t border-slate-200">
            <div className="min-w-0"><p className="font-semibold">{m.name}</p><p className={m.due ? 'text-amber-900 font-medium' : 'text-slate-700'}>{m.runsOutOn < today() ? `Should have run out on ${day(m.runsOutOn)}` : `Runs out around ${day(m.runsOutOn)}`}.{!m.due && ` We remind you on ${day(m.remindOn)}.`}</p></div>
            <div className="flex flex-wrap gap-2">{at && <Again r={at.r} o={at.o} busy={busy} run={run} first={m.due} />}<button type="button" disabled={busy} aria-label={`Stop the reminder for ${m.name}`} className={quietClass} onClick={() => void run(() => marketApi.remind(m.orderId, 0), 'We will not remind you of this order.')}>Stop reminding</button></div>
          </li>
        );
      })}</ul>
    </section>
  );
}

/** One press repeats the order. A second press confirms, because it tells a seller that you are buying. */
function Again({ r, o, busy, run, first }: { r: LabRequest; o: LabOrder; busy: boolean; run: Run; first?: boolean }) {
  if (!o.again) return null;
  const price = money(totals(o.quote, r.items, o.itemIds).total, o.quote.currency);
  const look = first ? primaryClass : secondaryClass;
  return o.again === 'order'
    ? <ConfirmButton label={`Order again, ${price}`} confirmLabel={r.publicBuyer ? 'Save it for my procurement office' : `Yes, order from ${o.sellerName}`} tone="go" disabled={busy} className={look} onConfirm={() => void run(() => marketApi.again(o.id, 'order'), r.publicBuyer ? 'Saved for your procurement office.' : `Ordered again from ${o.sellerName}, at the same price.`)} />
    : <ConfirmButton label="Order again" confirmLabel="The price expired. Ask for new quotes in my name" tone="go" disabled={busy} className={look} onConfirm={() => void run(() => marketApi.again(o.id, 'ask'), 'We asked for new quotes for the same items.')} />;
}

function Request({ r, rate, reminders, startOpen, reload, onAgain, onPool }: { reminders: LabRequests['reminders']; r: LabRequest; rate: number | null; startOpen: boolean; reload: () => Promise<void>; onAgain: (list: QuoteDraft[]) => void; onPool: (lines: DraftLine[]) => void }) {
  const [open, setOpen] = useState(startOpen);
  const [paper, setPaper] = useState<Paper | null>(null);
  const { busy, run, messages } = useAction(reload);
  const quoted = r.invites.filter((i) => i.quote).length;
  const live = r.orders.filter((o) => !['cancelled', 'declined'].includes(o.status));
  const ordered = new Set(live.flatMap((o) => o.itemIds));
  const state = r.status === 'closed' ? 'Closed' : live.length ? count(live.length, 'order') : r.invites.length ? `${quoted} of ${count(r.invites.length, 'quote')} in` : 'We are looking for sellers';
  const waiting = r.invites.filter((i) => !i.quote && i.status !== 'declined');
  return (
    <section className={`${cardClass} space-y-5`} aria-label={`Request ${r.code}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full min-h-11 text-left flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span><span className="font-display text-lg font-bold">{r.code}</span> <span className="text-slate-700">{r.items.slice(0, 2).map((i) => i.productName).join(', ')}{r.items.length > 2 && ` and ${r.items.length - 2} more`}</span></span>
        <span className="text-sm font-semibold">{state}</span>
      </button>
      {open && (
        <>
          {r.heldReason && <Notice kind={r.status === 'closed' ? 'warn' : 'info'}>{r.status === 'closed' ? `We could not send this: ${r.heldReason}` : `Nothing has gone out yet. ${r.heldReason} We usually answer within one working day.`}</Notice>}
          {live.length > 0 && <div className="space-y-4">{live.map((o) => <Order key={o.id} o={o} r={r} reminder={reminders.find((m) => m.orderId === o.id)} busy={busy} run={run} onPaper={setPaper} />)}</div>}
          {r.rows.length > 0 && ordered.size < r.items.length && r.items.some((x) => !ordered.has(x.id) && r.invites.some((i) => i.quote?.lines[x.id]?.price != null)) && <Quotes r={r} ordered={ordered} rate={rate} busy={busy} run={run} />}
          {waiting.length > 0 && ordered.size < r.items.length && (
            <div className="text-sm space-y-2">
              <h3 className="font-semibold">Waiting for an answer</h3>
              <ul className="space-y-2">{waiting.map((i) => <Waiting key={i.id} i={i} r={r} run={run} />)}</ul>
              {r.replyBy >= today() && <p className="text-slate-600">{r.dueAt && r.dueAt > new Date().toISOString() ? `Our target is two quotes by ${closingTime(r.dueAt)}.` : `Sellers were asked to answer by ${day(r.replyBy)}.`} We remind them after one and two working days{r.allowMore && !r.widenedAt && ', and ask more sellers if quotes are still missing'}.</p>}
              {r.widenedAt && <p className="text-slate-600">Fewer than two quotes came in time, so we looked for more sellers {closingTime(r.widenedAt)}.</p>}
            </div>
          )}
          {r.invites.filter((i) => i.status === 'declined').map((i) => <p key={i.id} className="text-sm">{i.sellerName} cannot quote: {i.declineReason}{i.referral && `. They suggest: ${i.referral}`}</p>)}
          {r.items.some((i) => i.seq) && <Sequences r={r} busy={busy} run={run} />}
          {messages}
          <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
            {quoted > 0 && <button type="button" className={secondaryClass} onClick={() => setPaper({ kind: 'comparison' })}>Comparison sheet</button>}
            <button type="button" className={secondaryClass} onClick={() => onAgain(r.items.map(draftAgain))}>Ask for this list again</button>
            {r.status === 'open' && <MoreSellers r={r} busy={busy} run={run} />}
            {r.status === 'open' && <ConfirmButton label="Close this request" confirmLabel="Yes, close it" disabled={busy} onConfirm={() => void run(() => marketApi.close(r.id))} className={quietClass} />}
          </div>
          {r.status === 'open' && live.length === 0 && r.country === 'Uganda' && <PoolOption r={r} onPool={onPool} />}
        </>
      )}
      {paper && <PaperDialog paper={paper} r={r} onClose={() => setPaper(null)} />}
    </section>
  );
}

function Quotes({ r, ordered, rate, busy, run }: { r: LabRequest; ordered: Set<number>; rate: number | null; busy: boolean; run: Run }) {
  const [ordering, setOrdering] = useState<number | null>(null);
  return (
    <div className="space-y-3">
      <h3 className="font-semibold">Quotes, all costs included</h3>
      <ul className="space-y-3">
        {r.rows.filter((row) => ordered.size === 0 || r.items.some((x) => !ordered.has(x.id) && r.invites.find((i) => i.id === row.inviteId)!.quote!.lines[x.id]?.price != null)).map((row) => {
          const i = r.invites.find((x) => x.id === row.inviteId)!;
          const q = i.quote!;
          const t = totals(q, r.items);
          return (
            <li key={row.inviteId} className={`border rounded-lg p-4 space-y-3 text-sm ${row.cheapest ? 'border-emerald-700' : 'border-slate-300'}`}>
              <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-x-6 gap-y-2">
                <div>
                  <p className="text-base font-semibold">{i.sellerName}</p>
                  <p className="font-semibold text-emerald-800">{[row.cheapest && 'Lowest total', row.fastest && 'Fastest'].filter(Boolean).join(', ')}</p>
                </div>
                <div className="sm:text-right tabular-nums shrink-0 max-w-full">
                  <p className="text-xl font-bold">{money(row.total, row.currency)}</p>
                  {row.currency === 'USD' && rate && <p className="text-slate-600">about {ugx(row.total, rate)}</p>}
                  <p className="text-slate-700">{money(t.goods, q.currency)} goods, {q.delivery ? `${money(t.delivery, q.currency)} delivery` : 'free delivery'}, {q.taxPct ? `${money(t.tax, q.currency)} tax` : 'tax included'}</p>
                </div>
              </div>
              {i.score && <SellerRecord s={i.score} />}
              {q.promise ? <PromiseDetails text={q.promise.text} title="Replaces or refunds faulty goods. Read the promise" /> : <p className="text-amber-900">No written promise on faulty goods. Agree with {i.sellerName} who replaces or refunds before you order.</p>}
              <p><strong>{q.days === 0 ? 'Same day' : count(q.days, 'day')}</strong> to deliver. Valid until {day(q.validUntil)}.{q.paymentTerms && ` Payment: ${q.paymentTerms}.`}{q.coldChain && ` Cold items: ${q.coldChain}.`}{q.shelfMonths ? ` At least ${count(q.shelfMonths, 'month')} of shelf life.` : ''}{q.note && ` ${q.note}`}</p>
              {row.expired && <Notice kind="warn">This quote has expired. Ask {i.sellerName} to renew it.</Notice>}
              {(row.covered < row.asked || row.differs) && (
                <ul className="list-disc pl-5 text-amber-900">
                  {r.items.filter((x) => q.lines[x.id]?.price == null).map((x) => <li key={x.id}>Not offered: {x.productName}</li>)}
                  {r.items.filter((x) => q.lines[x.id]?.differs).map((x) => <li key={x.id}>Instead of {x.productName}: {q.lines[x.id].offered}</li>)}
                </ul>
              )}
              {r.items.length > 1 && (
                <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Price of each item</summary>
                  <ul className="tabular-nums">{r.items.filter((x) => q.lines[x.id]?.price != null).map((x) => <li key={x.id} className="flex justify-between gap-4 py-1 border-b border-slate-100"><span>{x.quantity} × {x.productName}</span><span>{money(q.lines[x.id].price! * x.quantity, q.currency)}</span></li>)}</ul>
                </details>
              )}
              {i.email || i.phone ? <p className="text-slate-600">Questions? {[i.phone, i.email].filter(Boolean).join(', ')}</p> : null}
              {ordering === i.id
                ? <PlaceOrder r={r} i={i} ordered={ordered} busy={busy} onCancel={() => setOrdering(null)} onOrder={(body) => void run(() => marketApi.order(r.id, { ...body, inviteId: i.id, quoteAt: q.at }), body.viaOffice ? 'Saved. Print the comparison sheet and order for your procurement office.' : `Order sent to ${i.sellerName}. They confirm the delivery day here.`).then((ok) => ok && setOrdering(null))} />
                : !row.expired && r.status === 'open' && <button type="button" className={row.cheapest || r.rows.length === 1 ? primaryClass : secondaryClass} onClick={() => setOrdering(i.id)}>Order from {i.sellerName}</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PlaceOrder({ r, i, ordered, busy, onCancel, onOrder }: { r: LabRequest; i: Invite; ordered: Set<number>; busy: boolean; onCancel: () => void; onOrder: (body: { itemIds: number[]; poNumber: string; viaOffice: boolean }) => void }) {
  const q = i.quote!;
  const can = r.items.filter((x) => q.lines[x.id]?.price != null && !ordered.has(x.id));
  const [itemIds, setItemIds] = useState(can.map((x) => x.id));
  const [viaOffice, setViaOffice] = useState(r.publicBuyer);
  const [poNumber, setPoNumber] = useState('');
  const t = totals(q, r.items, itemIds);
  if (can.length === 0) return <p>You already ordered everything in this quote.</p>;
  return (
    <form className="border-t border-slate-200 pt-3 space-y-3" onSubmit={(e: React.FormEvent) => { e.preventDefault(); onOrder({ itemIds, poNumber, viaOffice }); }}>
      <fieldset><legend className="font-semibold">Items to order</legend>
        {can.map((x) => <label key={x.id} className="flex items-center gap-3 min-h-11"><input type="checkbox" checked={itemIds.includes(x.id)} onChange={(e) => setItemIds(e.target.checked ? [...itemIds, x.id] : itemIds.filter((n) => n !== x.id))} className="size-6 accent-emerald-700" />{x.quantity} × {q.lines[x.id].differs ? q.lines[x.id].offered : x.productName}, {money(q.lines[x.id].price! * x.quantity, q.currency)}</label>)}
      </fieldset>
      <fieldset><legend className="font-semibold">Who places the order?</legend>
        <label className="flex items-center gap-3 min-h-11"><input type="radio" name={`who${i.id}`} checked={!viaOffice} onChange={() => setViaOffice(false)} className="size-5 accent-emerald-700" />I can order now</label>
        <label className="flex items-center gap-3 min-h-11"><input type="radio" name={`who${i.id}`} checked={viaOffice} onChange={() => setViaOffice(true)} className="size-5 accent-emerald-700" />My procurement office must approve first</label>
      </fieldset>
      {!viaOffice && <Field label="Your purchase order number, if you use one" className="max-w-xs"><input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} className={inputClass} /></Field>}
      <p>{viaOffice ? 'Nothing goes to the seller yet.' : `This tells ${i.sellerName} that you are buying. You pay them directly, on their own invoice.`}</p>
      <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy || itemIds.length === 0} className={primaryClass}>{viaOffice ? 'Save for my procurement office' : `Order, ${money(t.total, q.currency)}`}</button><button type="button" className={secondaryClass} onClick={onCancel}>Back</button></div>
    </form>
  );
}

const sentWords = (i: Invite) => (i.viewedAt ? `opened it ${closingTime(i.viewedAt)}` : i.sentAt ? `sent ${closingTime(i.sentAt)}, not opened yet` : i.distributorId ? 'our team is sending it' : 'please send this one yourself');
function Waiting({ i, r, run }: { i: Invite; r: LabRequest; run: Run }) {
  const [typing, setTyping] = useState(false);
  const items = r.items.filter((x) => i.itemIds.includes(x.id));
  return (
    <li className="border border-slate-200 rounded-lg p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><p><strong>{i.sellerName}</strong>, {sentWords(i)}.</p>{r.status === 'open' && <button type="button" className={quietClass} onClick={() => setTyping(!typing)}>{typing ? 'Cancel' : 'I got their quote by email'}</button>}</div>
      {i.message && <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Message to send</summary><p className="whitespace-pre-wrap break-words bg-slate-50 border border-slate-200 rounded-lg p-3">{i.message.body}</p></details>}
      {typing && <QuoteForm items={items} quote={null} label="Add this quote" onSend={async (quote) => { await marketApi.typeQuote(i.id, quote); setTyping(false); await run(async () => undefined, 'Quote added.'); }} />}
    </li>
  );
}

function MoreSellers({ r, busy, run }: { r: LabRequest; busy: boolean; run: Run }) {
  const [more, setMore] = useState<MarketPlan['options'] | null>(null);
  if (!more) return <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => setMore((await marketApi.plan(r.items as never, r.country)).options.filter((o) => !r.invites.some((i) => i.distributorId === o.distributorId))))}>Ask more sellers</button>;
  if (more.length === 0) return <p className="text-sm self-center">You already asked every checked seller we have for this list.</p>;
  return <>{more.map((o) => <button key={o.distributorId} type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => { await marketApi.ask(r.id, [o.distributorId]); setMore(null); }, `${o.name} was asked too.`)}>Ask {o.name}</button>)}</>;
}

/** What the lab sent for items made to a sequence, and who can see it. */
function Sequences({ r, busy, run }: { r: LabRequest; busy: boolean; run: Run }) {
  const made = r.items.filter((i) => i.seq);
  const has = made.some((i) => i.seq!.seqs.length > 0);
  const hidden = made.some((i) => i.seq!.hidden);
  return (
    <details className="text-sm">
      <summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Your sequences and options</summary>
      <div className="space-y-4 pt-2">
        {made.map((i) => <div key={i.id}><h3 className="font-semibold">{i.quantity} × {i.productName}</h3><SequenceView d={i.seq!} name={`${r.code}-${i.id}`} /></div>)}
        {has && r.status === 'open' && (
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3">
            <p className="flex-1 min-w-56">{hidden ? 'Sellers see only the number, length and GC until you order from them.' : 'The sellers you asked can see these sequences.'}</p>
            {hidden
              ? <ConfirmButton label="Show them to the sellers" confirmLabel="Yes, show my sequences" tone="go" disabled={busy} onConfirm={() => void run(() => marketApi.showSequences(r.id, false), 'The sellers you asked can now see the sequences.')} />
              : <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => marketApi.showSequences(r.id, true), 'Hidden until you order. A seller that already opened them may have a copy.')}>Hide them until I order</button>}
          </div>
        )}
      </div>
    </details>
  );
}

/** The weekly shared order as one more way to buy the same list. */
function PoolOption({ r, onPool }: { r: LabRequest; onPool: (lines: DraftLine[]) => void }) {
  const [estimate, setEstimate] = useState<BasketEstimate | null>(null);
  const { busy, run, messages } = useAction();
  const asked = useRef(false);
  const lines = r.items.filter((i) => i.brand).map((i) => emptyLine({ supplierName: i.brand, productName: [i.productName, i.packSize].filter(Boolean).join(', '), sku: i.sku, quantity: String(i.quantity), unitPriceUsd: i.knownPriceUsd === null ? '' : String(i.knownPriceUsd), temperature: i.temperature, endUse: i.endUse, note: i.note, seq: i.seq ?? null }));
  const left = r.items.filter((i) => !i.brand).map((i) => i.productName);
  const noPrice = lines.some((l) => !l.unitPriceUsd);
  const sum = (key: 'now' | 'alone') => estimate?.groups.reduce((s, g) => s + g[key].totalUsd, 0) ?? 0;
  // Ask once, quietly, so a lab that could join an open pool is told instead of ordering alone again.
  useEffect(() => {
    if (asked.current || lines.length === 0) return;
    asked.current = true;
    void apiService.pools.estimate(lines, false).then(setEstimate, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request card
  }, []);
  if (lines.length === 0) return null;
  const open = estimate?.groups.filter((g) => g.closesAt) ?? [];
  const saving = sum('alone') - sum('now');
  if (open.length > 0) {
    return (
      <div className="space-y-3">
        {messages}
        <PoolNudge
          title={`A pool is already open for ${open.map((g) => g.supplierName).join(' and ')}`}
          lines={[
            `${open.map((g) => `${g.supplierName} closes ${closingTime(g.closesAt!)}`).join('. ')}.`,
            saving > 0.005
              ? `Joining it costs about ${usd(sum('now'))} for transport, taxes and fees, against about ${usd(sum('alone'))} if you import this alone. That is about ${usd(saving)} saved, because the shipment is shared.`
              : `About ${usd(sum('now'))} for transport, taxes and fees. More labs joining this pool lowers your share again.`,
            left.length > 0 ? `Without a brand we cannot import ${left.join(', ')}.` : '',
          ].filter(Boolean)}
          action="Put these in the open pool"
          busy={busy}
          onAct={() => onPool(lines)}
        />
      </div>
    );
  }
  return (
    <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3 text-sm">
      <div><h3 className="font-semibold">Or import it in the weekly pool</h3><p className="text-slate-700">Labs that order from the same maker share one shipment and one transport charge. Slower than local stock, and useful when nobody local has it.</p></div>
      {messages}
      {!estimate ? <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => setEstimate(await apiService.pools.estimate(lines, false)))}>See what it would cost</button> : (
        <>
          <p className="tabular-nums">{noPrice
            ? <>About <strong>{usd(sum('now'))}</strong> for transport, taxes and fees, plus the goods. At least one item has no maker’s price yet.</>
            : <>About <strong>{usd(sum('now'))}</strong> in all{sum('alone') - sum('now') > 0.005 && `, or ${usd(sum('alone'))} if no other lab joins`}. Clearing charges come with the final price.</>}
            {estimate.groups.map((g) => g.closesAt && ` ${g.supplierName} closes ${closingTime(g.closesAt)}.`)}{left.length > 0 && ` Without a brand we cannot import ${left.join(', ')}.`}</p>
          <button type="button" className={secondaryClass} onClick={() => onPool(lines)}>Put these in my weekly pool basket</button>
        </>
      )}
    </div>
  );
}

function Order({ o, r, reminder, busy, run, onPaper }: { o: LabOrder; r: LabRequest; busy: boolean; run: Run; reminder?: LabRequests['reminders'][number]; onPaper: (p: Paper) => void }) {
  const [poNumber, setPo] = useState('');
  const [arrival, setArrival] = useState<{ late?: boolean; condition: Condition | ''; deliveredOn: string; problem: string; wants: Remedy | ''; arrivedC: string; record: FilePick; photo: FilePick } | null>(null);
  const [outcome, setOutcome] = useState('');
  const blank = { condition: '' as const, deliveredOn: today(), problem: '', wants: '' as const, arrivedC: '', record: null, photo: null };
  const cold = r.items.some((i) => o.itemIds.includes(i.id) && isCold(i));
  const c = o.claim;
  // The newest order of a repeated list carries the reminder and the button.
  const repeated = r.orders.some((x) => x.repeatOf === o.id && !['cancelled', 'declined'].includes(x.status));
  const step = (body: Record<string, unknown>, done: string) => void run(() => marketApi.orderStep(o.id, body), done);
  const t = totals(o.quote, r.items, o.itemIds);
  const late = ['accepted', 'dispatched'].includes(o.status) && o.promisedOn < today();
  const seller = r.invites.find((i) => i.id === o.inviteId);
  return (
    <article className="border border-slate-300 rounded-lg p-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h3 className="text-base font-semibold">{o.code}, {o.sellerName}</h3><p>{r.items.filter((i) => o.itemIds.includes(i.id)).map((i) => `${i.quantity} × ${i.productName}`).join(', ')}</p></div>
        <p className="text-base font-bold tabular-nums">{money(t.total, o.quote.currency)}</p>
      </div>
      <p className="font-semibold">{ORDER_LABELS[o.status]}{o.status === 'delivered' ? ` ${day(o.deliveredOn)}. ${CONDITION_LABELS[o.condition as Condition]}.` : o.promisedOn && `. Promised for ${day(o.promisedOn)}.`}{late && <span className="text-red-800"> Late. Call {o.sellerName}{seller?.phone && ` on ${seller.phone}`}.</span>}</p>
      {o.tracking && <p>Delivery: {o.tracking}</p>}
      {o.batches.length > 0 ? <ul>{o.batches.map((b) => <li key={b.itemId}>{r.items.find((i) => i.id === b.itemId)?.productName}: {[b.lot && `batch ${b.lot}`, b.expires && `expires ${day(b.expires)}`].filter(Boolean).join(', ')}</li>)}</ul> : o.lots && <p className="whitespace-pre-wrap">Batch and expiry: {o.lots}</p>}
      {o.short.length > 0 && o.status === 'dispatched' && <Notice kind="warn">A batch has less shelf life than the seller quoted. Check it when it arrives, and report it if you cannot accept it.</Notice>}
      {o.cold && <p>Cold items: {[o.cold.method, o.cold.packedC !== null && `${o.cold.packedC} °C when packed`, o.cold.arrivedC !== null && `${o.cold.arrivedC} °C on arrival`].filter(Boolean).join(', ')}.</p>}
      <FileList files={o.files} open={marketApi.file} />
      {o.problem && <Notice kind={o.problemSettled ? 'info' : 'warn'}>You reported: {o.problem.replace(/\.$/, '')}.{c && ` You asked for a ${c.wants === 'refund' ? 'refund' : 'replacement'}.`}
        {c?.late && !o.problemSettled && ' You reported it after the last day in the promise, so the seller may refuse.'}
        {o.problemReply && <><br />{o.sellerName}: {c?.plan && `${REMEDY_LABELS[c.plan]} by ${day(c.planOn)}. `}{o.problemReply}</>}
        {o.problemSettled ? <><br />{c?.outcome ? OUTCOME_LABELS[c.outcome] : 'Settled'}.</> : c && <><br />{!o.problemReply && (c.answerBy < today() ? `Their answer was due by ${day(c.answerBy)}. We reminded them. ` : `They have until ${day(c.answerBy)} to answer. `)}{c.fixBy < today() ? `They had until ${day(c.fixBy)} to put it right. Contact us, and we call them.` : `They have until ${day(c.fixBy)} to put it right.`}</>}</Notice>}
      {arrival && (
        <form className="grid sm:grid-cols-2 gap-3 border-t border-slate-200 pt-3" onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.orderStep(o.id, { ...arrival, action: arrival.late ? 'problem' : 'delivered' }), arrival.condition === 'good' ? 'Saved. It counts in the seller’s record.' : `Saved. ${o.sellerName} was told, and it counts in their record.`).then((ok) => ok && setArrival(null)); }}>
          <Field label={arrival.late ? 'What is wrong?' : 'How did it arrive?'}><select required value={arrival.condition} onChange={(e) => setArrival({ ...arrival, condition: e.target.value as Condition })} className={inputClass}><option value="" disabled>Choose one</option>{Object.entries(CONDITION_LABELS).filter(([k]) => !arrival.late || k !== 'good').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          {!arrival.late && <Field label="Day it arrived"><input type="date" required max={today()} value={arrival.deliveredOn} onChange={(e) => setArrival({ ...arrival, deliveredOn: e.target.value })} className={inputClass} /></Field>}
          {cold && !arrival.late && <><Field label="Temperature on arrival (°C), if you measured it"><input type="number" step="any" min={-200} max={60} value={arrival.arrivedC} onChange={(e) => setArrival({ ...arrival, arrivedC: e.target.value })} className={inputClass} /></Field><FileField label="Temperature logger file or photo, optional" onPick={(record) => setArrival((old) => old && { ...old, record })} /></>}
          {arrival.condition && arrival.condition !== 'good' && <><Field label="Describe the problem" className="sm:col-span-2"><textarea required rows={2} value={arrival.problem} onChange={(e) => setArrival({ ...arrival, problem: e.target.value })} className={inputClass} /></Field><Field label="What do you want?"><select required value={arrival.wants} onChange={(e) => setArrival({ ...arrival, wants: e.target.value as Remedy })} className={inputClass}><option value="" disabled>Choose one</option>{Object.entries(REMEDY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><FileField label="Photo, optional" onPick={(photo) => setArrival((old) => old && { ...old, photo })} /></>}
          <div className="flex gap-2 sm:col-span-2"><button type="submit" disabled={busy} className={primaryClass}>Save</button><button type="button" className={secondaryClass} onClick={() => setArrival(null)}>Back</button></div>
        </form>
      )}
      {o.status === 'with_office' && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); step({ action: 'send', poNumber }, `Order sent to ${o.sellerName}.`); }}>
          <Field label="Purchase order number, once approved"><input required value={poNumber} onChange={(e) => setPo(e.target.value)} className={inputClass} /></Field><button type="submit" disabled={busy} className={primaryClass}>Send the order</button>
        </form>
      )}
      <div className="flex flex-wrap gap-2">
        {['accepted', 'dispatched'].includes(o.status) && !arrival && <button type="button" className={primaryClass} onClick={() => setArrival(blank)}>It arrived</button>}
        {o.problem && !o.problemSettled && o.status === 'delivered' && <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); step({ action: 'settled', outcome }, 'Marked as settled.'); }}><select required aria-label="How it was settled" value={outcome} onChange={(e) => setOutcome(e.target.value)} className={`${inputClass} !w-auto`}><option value="" disabled>How was it settled?</option>{(Object.keys(OUTCOME_LABELS) as Outcome[]).map((k) => <option key={k} value={k}>{OUTCOME_LABELS[k]}</option>)}</select><button type="submit" disabled={busy} className={primaryClass}>It is settled</button></form>}
        {!arrival && !repeated && <Again r={r} o={o} busy={busy} run={run} />}
        {o.reportBy >= today() && !arrival && <button type="button" className={secondaryClass} onClick={() => setArrival({ ...blank, late: true })}>Report a problem, until {day(o.reportBy)}</button>}
        <button type="button" className={secondaryClass} onClick={() => onPaper({ kind: 'order', order: o })}>Purchase order</button>
        <button type="button" className={secondaryClass} onClick={() => onPaper({ kind: 'letter', order: o })}>End-use letter</button>
        {['with_office', 'placed'].includes(o.status) && <ConfirmButton label="Cancel the order" confirmLabel="Yes, cancel it" disabled={busy} onConfirm={() => step({ action: 'cancel' }, 'Cancelled.')} className={quietClass} />}
      </div>
      {o.quote.promise && <PromiseDetails text={o.quote.promise.text} title={`Promise on faulty goods, accepted by ${o.quote.promise.by} on ${day(o.quote.promise.at)}`} />}
      {o.status === 'delivered' && !repeated && <Remind o={o} reminder={reminder} busy={busy} run={run} />}
      <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">What happened so far</summary><ul>{o.events.map((e) => <li key={e.at + e.text} className="py-1">{closingTime(e.at)}: {e.text}</li>)}</ul></details>
    </article>
  );
}

/** Tell the lab before a routine item runs out. */
function Remind({ o, reminder, busy, run }: { o: LabOrder; reminder?: LabRequests['reminders'][number]; busy: boolean; run: Run }) {
  // A first guess from how long the last order lasted.
  const guess = o.usual ? LASTS.reduce((a, b) => (Math.abs(b - o.usual) < Math.abs(a - o.usual) ? b : a)) : 90;
  const [lasts, setLasts] = useState(guess);
  if (reminder) return <p>We remind you on {day(reminder.remindOn)}, before this runs out around {day(reminder.runsOutOn)}.</p>;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.remind(o.id, lasts), 'We will remind you in time to order again.'); }}>
      <Field label="How long does this order last you?" hint={o.usual ? `You ordered this twice, ${count(o.usual, 'day')} apart.` : undefined}><select value={lasts} onChange={(e) => setLasts(Number(e.target.value))} className={inputClass}>{LASTS.map((n) => <option key={n} value={n}>{LAST_LABELS[n]}</option>)}</select></Field>
      <button type="submit" disabled={busy} className={secondaryClass}>Remind me before it runs out</button>
    </form>
  );
}
