import React, { useCallback, useState } from 'react';
import { splitDetails } from '../../lib/sequence';
import { PoolDetails } from '../SequenceForm';
import { closingTime, count, day, kg, timeLeft, usd } from '../../lib/poolFormatting';
import { ADVANCE_LABELS, EDITABLE_STAGES, STAGE_LABELS } from '../../lib/poolLifecycle';
import { HAZARD_LABELS, HAZARDS, TEMPERATURE_LABELS, TEMPERATURES } from '../../lib/poolingEngine';
import type { ItemView, MemberView, PermitRecord, PoolView, ReceiptData } from '../../lib/poolView';
import { supplierOrderCsv, supplierOrderText, type SupplierOrderView, type SupplierReply } from '../../lib/supplierOrder';
import { END_USE_LABELS, END_USES } from '../../lib/ugandaPermits';
import type { AdminCall } from '../AdminConsoleView';
import { ReceiptForm } from '../pooledpay/ReceiptForm';
import { cardClass, ConfirmButton, download, Field, inputClass, Notice, primaryClass, quietClass, secondaryClass, useAction } from '../ui';
import { useLoaded } from './StaffPanels';

type Detail = PoolView & {
  events: Array<{ id: number; kind: string; message: string; createdAt: string }>;
  supplierReply: (SupplierReply & { repliedAt: string }) | null;
  order: SupplierOrderView;
};
type Run = (action: () => Promise<unknown>, done?: string) => Promise<boolean>;
interface Part { pool: Detail; call: AdminCall; run: Run; busy: boolean }

export function WeeklyPoolDetail({ poolId, call, onBack }: { poolId: number; call: AdminCall; onBack: () => void }) {
  const { data: pool, reload, waiting } = useLoaded(useCallback(() => call<Detail>('GET', `/pooling/pools/${poolId}`), [call, poolId]));
  const { busy, run, messages } = useAction(reload);
  const back = <button type="button" onClick={onBack} className={quietClass}>All orders</button>;
  if (!pool) return <div className="space-y-3">{back}{waiting}</div>;
  const part: Part = { pool, call, run, busy };
  const editable = EDITABLE_STAGES.includes(pool.stage);
  const post = (path: string, body: unknown, done?: string) => void run(() => call('POST', `/pooling/pools/${pool.id}/${path}`, body), done);

  return (
    <div className="space-y-5">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">{pool.supplier.name}</h1>
          <p className="text-sm text-slate-700">{pool.poolCode} · {STAGE_LABELS[pool.stage]}{pool.stage === 'open' && ` · Closes ${closingTime(pool.closesAt)}, ${timeLeft(pool.closesAt)}`}</p>
        </div>
        {pool.stage === 'open' && <ConfirmButton label="Close now" confirmLabel="Close it, no more orders this week" disabled={busy || pool.items.length === 0} onConfirm={() => post('close', {}, 'Closed. A new empty order is open for next week.')} />}
      </div>
      {messages}

      {pool.nextStage && (
        <section className={`${cardClass} border-slate-400 space-y-3`} aria-label="Next step">
          {pool.blockers.length === 0 ? <p className="text-sm">Everything for the next step is ready.</p> : (
            <div className="text-sm"><h2 className="font-semibold">Before the next step</h2><ul className="list-disc pl-5 text-amber-950">{pool.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || pool.blockers.length > 0} onClick={() => post('advance', { toStage: pool.nextStage })} className={primaryClass}>{ADVANCE_LABELS[pool.nextStage]}</button>
            {pool.stage === 'payment_due' && <ConfirmButton label="Take quotes back to correct them" confirmLabel="Take them back" disabled={busy} onConfirm={() => post('withdraw-quotes', {}, 'Quotes taken back. Correct them and send them again.')} />}
          </div>
        </section>
      )}

      {pool.stage === 'closed' && <AskSupplier {...part} />}
      {editable && <Costs key={`costs-${pool.freightQuoteUsd}-${pool.localCostUsd}-${pool.stockConfirmed}-${pool.readyDate}`} {...part} />}

      <section className="space-y-3">
        <div>
          <h2 className="font-display text-lg font-bold">{count(pool.items.length, 'item')} in {count(pool.packages.length, 'box').replace('boxs', 'boxes')}</h2>
          <p className="text-sm text-slate-600">{kg(pool.goodsKg)} of goods, about {kg(pool.grossKg)} packed.{pool.conformityNeeded && ' Goods are USD 2,000 or more, so UNBS needs a certificate of conformity.'}</p>
        </div>
        {pool.packages.map((pkg) => (
          <div key={pkg.key} className={`bg-white border rounded-xl ${pkg.lane === 'hold' ? 'border-amber-400' : 'border-slate-200'}`}>
            <h3 className="px-4 py-3 border-b border-slate-200 font-semibold text-sm">{pkg.label}</h3>
            <ul className="divide-y divide-slate-200">{pool.items.filter((i) => i.packageKey === pkg.key).map((i) => <ItemRow key={i.id} item={i} editable={editable} {...part} />)}</ul>
          </div>
        ))}
      </section>

      <Members {...part} reload={reload} />
      {!editable && pool.stage !== 'cancelled' && <Shipping key={pool.stage} {...part} />}
      <Issues {...part} />

      <section className={`${cardClass} text-sm`}>
        <h2 className="font-semibold mb-2">History</h2>
        <ol className="max-h-80 overflow-y-auto space-y-1.5" tabIndex={0} aria-label="History">{pool.events.map((e) => <li key={e.id}><span className="text-slate-600 tabular-nums">{closingTime(e.createdAt)}</span> {e.message}</li>)}</ol>
      </section>
      {['closed', 'payment_due', 'paid'].includes(pool.stage) && <Cancel disabled={busy} onCancel={(reason) => post('cancel', { reason }, 'Cancelled. Any refunds are listed under Problems and refunds.')} />}
    </div>
  );
}

function AskSupplier({ pool, call, run, busy }: Part) {
  const [link, setLink] = useState('');
  const [contact, setContact] = useState({ contactEmail: pool.supplier.contactEmail, contactPhone: pool.supplier.contactPhone });
  const reply = pool.supplierReply;
  const inUse = reply !== null && pool.freightQuoteUsd === reply.freightUsd && pool.readyDate === reply.readyDate
    && pool.items.every((i) => { const l = reply.lines[i.id]; return !l?.inStock || (i.priceConfirmed && i.unitPriceUsd === l.unitPriceUsd); });
  const make = async () => {
    const { token } = await call<{ token: string }>('POST', `/pooling/pools/${pool.id}/supplier-link`);
    const url = `${window.location.origin}${window.location.pathname}#/supplier/${token}`;
    setLink(url);
    await navigator.clipboard.writeText(supplierOrderText(pool.order, url)).catch(() => undefined);
  };
  return (
    <section className={`${cardClass} space-y-3 text-sm`}>
      <h2 className="font-semibold">Ask the supplier</h2>
      <p>The message has one order and a private link where the supplier fills in price, stock, transport and date. No account needed. The link works for 14 days.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={primaryClass} onClick={() => void run(make, 'Message copied. Paste it into your email to the supplier and attach the order file.')}>Copy message with a new link</button>
        <OrderFile pool={pool} />
      </div>
      {link && <p className="break-all">Link: <a href={link} target="_blank" rel="noreferrer" className="underline underline-offset-4">{link}</a></p>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => call('PATCH', `/pooling/suppliers/${pool.supplier.id}`, contact), 'Contact saved.'); }}>
        <Field label="Supplier email"><input type="email" value={contact.contactEmail} onChange={(e) => setContact({ ...contact, contactEmail: e.target.value })} className={inputClass} /></Field>
        <Field label="Supplier phone"><input value={contact.contactPhone} onChange={(e) => setContact({ ...contact, contactPhone: e.target.value })} className={inputClass} /></Field>
        <button type="submit" disabled={busy} className={secondaryClass}>Save contact</button>
      </form>
      {reply && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-2">
          <h3 className="font-semibold">The supplier answered, {closingTime(reply.repliedAt)}</h3>
          <ul>{pool.items.map((i) => { const l = reply.lines[i.id]; return <li key={i.id}>{i.productName}: {!l ? 'not in the answer' : !l.inStock ? <strong className="text-red-800">cannot supply. Move or remove it.</strong> : `${usd(l.unitPriceUsd ?? 0)} each${i.unitPriceUsd !== null && !i.priceConfirmed ? ` (lab typed ${usd(i.unitPriceUsd)})` : ''}${l.hsCode ? `, code ${l.hsCode}` : ''}`}</li>; })}</ul>
          <p>Transport {usd(reply.freightUsd)}. Ready {day(reply.readyDate)}.{reply.note && ` "${reply.note}"`}</p>
          {inUse ? <p className="font-semibold">These prices are in use.</p> : <button type="button" disabled={busy} className={primaryClass} onClick={() => void run(() => call('POST', `/pooling/pools/${pool.id}/use-reply`), 'Prices, transport and date filled in.')}>Use these prices</button>}
        </div>
      )}
    </section>
  );
}

const OrderFile = ({ pool }: { pool: Detail }) => (
  <button type="button" className={secondaryClass} onClick={() => download(`${pool.poolCode}-order.csv`, new Blob(['\uFEFF', supplierOrderCsv(pool.order)], { type: 'text/csv' }))}>Download order file</button>
);

function Costs({ pool, call, run, busy }: Part) {
  const [form, setForm] = useState({ freightQuoteUsd: pool.freightQuoteUsd?.toString() ?? '', localCostUsd: pool.localCostUsd?.toString() ?? '', readyDate: pool.readyDate, stockConfirmed: pool.stockConfirmed });
  return (
    <form className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); void run(() => call('PATCH', `/pooling/pools/${pool.id}`, form), 'Costs saved.'); }}>
      <h2 className="font-semibold text-sm">Costs shared by the labs</h2>
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label="Transport to Uganda (USD)" hint={`Our estimate: ${usd(pool.freightUsd)}`}><input type="number" min={0} step="0.01" value={form.freightQuoteUsd} onChange={(e) => setForm({ ...form, freightQuoteUsd: e.target.value })} className={inputClass} /></Field>
        <Field label="Clearing, handling, delivery, bank (USD)" hint="Ask the clearing agent for one figure in writing."><input type="number" min={0} step="0.01" value={form.localCostUsd} onChange={(e) => setForm({ ...form, localCostUsd: e.target.value })} className={inputClass} /></Field>
        <Field label="Supplier ready date"><input type="date" value={form.readyDate} onChange={(e) => setForm({ ...form, readyDate: e.target.value })} className={inputClass} /></Field>
      </div>
      <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={form.stockConfirmed} onChange={(e) => setForm({ ...form, stockConfirmed: e.target.checked })} className="size-6 accent-emerald-700" />The supplier confirmed that everything is in stock</label>
      <button type="submit" disabled={busy} className={secondaryClass}>Save costs</button>
    </form>
  );
}

function ItemRow({ item, editable, pool, call, run, busy }: Part & { item: ItemView; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const lab = pool.members.find((m) => m.id === item.memberId)?.institution ?? '';
  const missing = [
    item.needsReview && 'storage check', !item.priceConfirmed && 'supplier price', item.endUse === 'unknown' && 'use', pool.model === 'distributor' && !item.taxConfirmed && 'customs code',
    ...item.permitList.filter((p) => p.level === 'required' && !p.record).map((p) => p.title),
  ].filter(Boolean);
  return (
    <li className="px-4 py-3 text-sm space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex-1 min-w-60">
          <p className="font-semibold">{item.quantity} × {item.productName}{item.sku && <span className="font-normal text-slate-600"> {item.sku}</span>}</p>
          <p className="text-slate-700">{lab} · {TEMPERATURE_LABELS[item.temperature]}{item.hazard !== 'none' && ` · ${HAZARD_LABELS[item.hazard]}`} · {END_USE_LABELS[item.endUse]}{item.hsCode && ` · code ${item.hsCode}, duty ${item.dutyPct}%`}</p>
          {editable && missing.length > 0 && <p className="font-medium text-amber-900">Missing: {missing.join(', ')}</p>}
          {splitDetails(item.note).note && <p>Lab’s note: {splitDetails(item.note).note}</p>}
          {splitDetails(item.note).details && <PoolDetails text={splitDetails(item.note).details} name={`item-${item.id}`} />}
        </div>
        <span className="tabular-nums">{item.unitPriceUsd === null ? 'No price' : usd(item.unitPriceUsd * item.quantity)}</span>
        {editable && <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)} className={secondaryClass}>{missing.length ? 'Check' : 'Edit'}</button>}
      </div>
      {editing && editable && <ItemForm item={item} pool={pool} busy={busy} onSave={(body) => { void run(() => call('PATCH', `/pooling/items/${item.id}`, body), `${item.productName} saved.`).then((ok) => ok && setEditing(false)); }} onMove={(action) => void run(() => call('POST', `/pooling/items/${item.id}/move`, { action }), action === 'roll' ? 'Moved to next week.' : 'Removed.')} />}
    </li>
  );
}

function ItemForm({ item, pool, busy, onSave, onMove }: { item: ItemView; pool: Detail; busy: boolean; onSave: (body: unknown) => void; onMove: (action: 'roll' | 'drop') => void }) {
  const [form, setForm] = useState({
    temperature: item.temperature, hazard: item.hazard, endUse: item.endUse, quantity: String(item.quantity), unitWeightG: String(item.unitWeightG),
    unitPriceUsd: item.unitPriceUsd?.toString() ?? '', hsCode: item.hsCode, dutyPct: String(item.dutyPct), vatExempt: item.vatExempt, levyExempt: item.levyExempt,
  });
  const [priceSure, setPriceSure] = useState(item.priceConfirmed);
  const [taxSure, setTaxSure] = useState(item.taxConfirmed);
  const [permits, setPermits] = useState<Record<string, PermitRecord>>(item.permits);
  const set = (patch: Partial<Record<keyof typeof form, unknown>>) => setForm({ ...form, ...patch } as typeof form);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const { unitPriceUsd, hsCode, dutyPct, ...rest } = form;
    onSave({
      ...rest, permits: Object.fromEntries(Object.entries(permits).filter(([, p]) => p.reference.trim())),
      ...(priceSure ? { unitPriceUsd } : {}), ...(taxSure ? { hsCode, dutyPct } : {}),
      approve: form.temperature !== 'unknown' && form.hazard !== 'unknown',
    });
  };
  const select = (key: 'temperature' | 'hazard' | 'endUse', label: string, options: readonly string[], names: Record<string, string>) => (
    <Field label={label}><select value={form[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputClass}>{options.map((o) => <option key={o} value={o}>{names[o]}</option>)}</select></Field>
  );
  const number = (key: 'quantity' | 'unitWeightG' | 'unitPriceUsd' | 'dutyPct', label: string, props = {}) => <Field label={label}><input type="number" min={0} step="any" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} {...props} /></Field>;
  const tick = (checked: boolean, onChange: (v: boolean) => void, label: string) => <label className="flex items-center gap-3 min-h-11"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-emerald-700" />{label}</label>;
  return (
    <form onSubmit={save} className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-4">
      {[...item.reviewReasons, ...item.reasons].length > 0 && <p>{[...item.reviewReasons, ...item.reasons].join('. ')}.</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {select('temperature', 'Storage', TEMPERATURES, TEMPERATURE_LABELS)}
        {select('hazard', 'Hazard', HAZARDS, HAZARD_LABELS)}
        {select('endUse', 'Used for', END_USES, END_USE_LABELS)}
        {number('quantity', 'Quantity', { min: 1, step: 1, required: true })}
        {number('unitWeightG', 'Weight of one (g)', { min: 1, required: true })}
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="space-y-1">
          {number('unitPriceUsd', 'Price each (USD)')}
          {tick(priceSure, setPriceSure, 'The supplier confirmed this price')}
        </div>
        <div className="space-y-1">
          <div className="grid grid-cols-2 gap-3"><Field label="Customs (HS) code"><input value={form.hsCode} onChange={(e) => set({ hsCode: e.target.value })} className={inputClass} /></Field>{number('dutyPct', 'Import duty %', { max: 100 })}</div>
          <div className="flex flex-wrap gap-x-5">{tick(form.vatExempt, (v) => set({ vatExempt: v }), 'No VAT')}{tick(form.levyExempt, (v) => set({ levyExempt: v }), 'No import levies')}</div>
          {pool.model === 'distributor' && tick(taxSure, setTaxSure, 'The clearing agent confirmed the code, duty and exemptions')}
        </div>
      </div>
      {item.permitList.filter((p) => p.level === 'required').map((p) => {
        const record = permits[p.id] ?? { status: 'have', reference: '' };
        const update = (patch: Partial<PermitRecord>) => setPermits({ ...permits, [p.id]: { ...record, ...patch } });
        return (
          <fieldset key={p.id} className="p-3 rounded-lg border border-amber-300 bg-amber-50 space-y-2">
            <legend className="sr-only">{p.title}</legend>
            <p><strong>{p.title}</strong>. {p.why} {p.todo} <a href={p.website} target="_blank" rel="noreferrer" className="underline underline-offset-4">{p.authority}</a>{!p.confirmed && '. Confirm this rule with them.'}</p>
            <div className="grid sm:grid-cols-2 gap-3">
              <select aria-label={p.title} value={record.status} onChange={(e) => update({ status: e.target.value as PermitRecord['status'] })} className={inputClass}><option value="have">We have the permit</option><option value="not_needed">The authority says it is not needed</option></select>
              <input aria-label="Reference" value={record.reference} onChange={(e) => update({ reference: e.target.value })} placeholder={record.status === 'have' ? 'Permit number and end date' : 'Who confirmed it, and when'} className={inputClass} />
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap justify-between gap-2">
        <button type="submit" disabled={busy} className={primaryClass}>Save and confirm storage</button>
        <div className="flex flex-wrap gap-2">
          {pool.stage !== 'open' && <ConfirmButton disabled={busy} label="Move to next week" confirmLabel="Move it" onConfirm={() => onMove('roll')} />}
          <ConfirmButton disabled={busy} label="Remove" confirmLabel="Remove it" onConfirm={() => onMove('drop')} />
        </div>
      </div>
    </form>
  );
}

function Members({ pool, call, run, busy, reload }: Part & { reload: () => Promise<void> }) {
  const [recording, setRecording] = useState<number | null>(null);
  const collecting = pool.stage === 'payment_due';
  const movable = collecting || EDITABLE_STAGES.includes(pool.stage);
  if (pool.members.length === 0) return null;
  const openReceipt = (r: ReceiptData) => run(async () => {
    const file = await call<{ fileName: string; mimeType: string; contentBase64: string }>('GET', `/pooling/receipts/${r.id}/file`);
    download(file.fileName, new Blob([Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0))], { type: file.mimeType }));
  });
  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-display text-lg font-bold">Labs and payments</h2>
        <p className="text-sm text-slate-700">
          {pool.freightIsEstimate ? 'Estimated transport' : 'Transport'} {usd(pool.freightUsd)}, shared by weight. HelixPool fees in this order: {usd(pool.feesUsd)}.
          {pool.shortfallUsd > 0 && <strong className="text-red-800"> A lab left after quotes went out, so {usd(pool.shortfallUsd)} of shared costs is not covered. The other labs’ prices stay fixed. Ask the supplier for a lower charge, or cover it.</strong>}
        </p>
      </div>
      <ul className="space-y-3">
        {pool.members.map((m) => (
          <li key={m.id} className={`${cardClass} text-sm space-y-3`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-base">{m.institution}</p>
                <p>{[m.name, m.phone, m.email, m.deliveryCity, m.tin && `TIN ${m.tin}`].filter(Boolean).join(' · ')}</p>
                {!m.contactVerified && <p className="font-medium text-amber-900">Contact not confirmed. Call them, then confirm under Labs.</p>}
                {m.overLimit && <p className="font-medium text-amber-900">Transport share {usd(m.freightShareUsd)} is above their limit of {usd(m.maxFreightUsd!)}.</p>}
              </div>
              <div className="text-right tabular-nums">
                <p className="font-semibold text-base">{usd(m.dueUsd)}</p>
                <p>goods {usd(m.goodsUsd)}, transport {usd(m.freightShareUsd)}, fee {usd(m.cost.feeUsd)}</p>
                <Status member={m} pool={pool} />
              </div>
            </div>
            {m.receipts.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                <button type="button" onClick={() => void openReceipt(r)} className={quietClass}>{usd(r.amountUsd)}, ref {r.reference || 'none'}</button>
                {r.status === 'submitted' && collecting ? (
                  <>
                    <ConfirmButton disabled={busy} className={primaryClass} label="Confirm payment" confirmLabel="I see it in the bank account" onConfirm={() => void run(() => call('POST', `/pooling/receipts/${r.id}/decision`, { status: 'verified', seenInBank: true }), 'Payment confirmed.')} />
                    <ConfirmButton disabled={busy} label="Reject" confirmLabel="Reject it" onConfirm={() => void run(() => call('POST', `/pooling/receipts/${r.id}/decision`, { status: 'rejected', note: 'We could not find this payment. Please call us.' }), 'Rejected.')} />
                  </>
                ) : <span>{{ submitted: 'not checked', verified: 'confirmed', rejected: 'rejected' }[r.status]}</span>}
              </div>
            ))}
            {m.itemCount > 0 && movable && !m.receipts.some((r) => r.status !== 'rejected') && (
              <div className="flex flex-wrap gap-2">
                {pool.stage !== 'open' && <ConfirmButton disabled={busy} label="Move to next week" confirmLabel="Move their whole order" onConfirm={() => void run(() => call('POST', `/pooling/pools/${pool.id}/members/${m.id}/move`, { action: 'roll' }), 'Moved to next week.')} />}
                {collecting && <button type="button" className={secondaryClass} onClick={() => setRecording(recording === m.id ? null : m.id)}>Record a payment they sent you</button>}
              </div>
            )}
            {recording === m.id && collecting && (
              <ReceiptForm suggestedAmount={Math.max(0.01, m.dueUsd - m.verifiedUsd)} submitLabel="It is in the bank account, save" onSubmit={async (r) => { await call('POST', `/pooling/pools/${pool.id}/members/${m.id}/receipts`, r); setRecording(null); await reload(); }} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Status({ member: m, pool }: { member: MemberView; pool: Detail }) {
  if (m.itemCount === 0) return <p>No items left</p>;
  if (!m.quote) return <p>{pool.stage === 'open' || pool.stage === 'closed' ? 'Estimate' : ''}</p>;
  if (m.paid) return <p className="font-semibold text-emerald-800">Paid{m.verifiedUsd - m.dueUsd > 0.005 && `, ${usd(m.verifiedUsd - m.dueUsd)} too much`}</p>;
  return <p className={m.overdue ? 'font-semibold text-red-800' : ''}>{m.verifiedUsd > 0 ? `${usd(m.dueUsd - m.verifiedUsd)} still to pay` : 'Not paid'}, last day {day(m.quote.dueAt)}</p>;
}

function Shipping({ pool, call, run, busy }: Part) {
  const [form, setForm] = useState({ supplierOrderRef: pool.supplierOrderRef, carrier: pool.carrier, trackingNumber: pool.trackingNumber });
  const toggle = (id: string, on: boolean) => void run(() => call('PATCH', `/pooling/pools/${pool.id}`, { clearing: on ? [...pool.clearing, id] : pool.clearing.filter((x) => x !== id) }));
  return (
    <section className={`${cardClass} space-y-4 text-sm`}>
      <h2 className="font-semibold">Buying, shipping and customs</h2>
      <form className="grid sm:grid-cols-3 gap-3 items-end" onSubmit={(e) => { e.preventDefault(); void run(() => call('PATCH', `/pooling/pools/${pool.id}`, form), 'Saved.'); }}>
        <Field label="Supplier's order number"><input value={form.supplierOrderRef} onChange={(e) => setForm({ ...form, supplierOrderRef: e.target.value })} className={inputClass} /></Field>
        <Field label="Carrier"><input value={form.carrier} onChange={(e) => setForm({ ...form, carrier: e.target.value })} className={inputClass} /></Field>
        <Field label="Tracking or waybill number"><input value={form.trackingNumber} onChange={(e) => setForm({ ...form, trackingNumber: e.target.value })} className={inputClass} /></Field>
        <div className="flex flex-wrap gap-2 sm:col-span-3"><button type="submit" disabled={busy} className={secondaryClass}>Save</button><OrderFile pool={pool} /></div>
      </form>
      <div>
        <h3 className="font-semibold">Customs checklist</h3>
        {pool.steps.map((s) => (
          <label key={s.id} className="flex items-center gap-3 min-h-11"><input type="checkbox" disabled={busy || pool.stage === 'completed'} checked={s.done} onChange={(e) => toggle(s.id, e.target.checked)} className="size-5 shrink-0 accent-emerald-700" /><span>{s.label}<span className="text-slate-600"> ({{ ordered: 'before buying', shipped: 'before it flies', completed: 'before delivery' }[s.before]})</span></span></label>
        ))}
      </div>
    </section>
  );
}

function Issues({ pool, call, run, busy }: Part) {
  const issues = pool.members.flatMap((m) => m.issues.map((i) => ({ ...i, lab: m.institution })));
  const [answers, setAnswers] = useState<Record<number, { resolution: string; refundUsd: string }>>({});
  if (issues.length === 0) return null;
  return (
    <section className={`${cardClass} space-y-4 text-sm`}>
      <h2 className="font-semibold">Problems and refunds</h2>
      {issues.map((i) => {
        const a = answers[i.id] ?? { resolution: '', refundUsd: i.refundUsd ? String(i.refundUsd) : '' };
        const set = (patch: Partial<typeof a>) => setAnswers({ ...answers, [i.id]: { ...a, ...patch } });
        return (
          <div key={i.id} className="space-y-2 border-t border-slate-100 pt-3">
            <p><strong>{i.lab}</strong>, {i.kind === 'refund' ? `refund ${usd(i.refundUsd)}` : i.kind}: {i.details}</p>
            {i.status === 'resolved' ? <p className="text-emerald-800">Settled: {i.resolution}</p> : (
              <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => call('POST', `/pooling/issues/${i.id}/resolve`, a), 'Settled.'); }}>
                <Field label="How it was settled" className="flex-1 min-w-56"><input required value={a.resolution} onChange={(e) => set({ resolution: e.target.value })} placeholder={i.kind === 'refund' ? 'Bank reference of the refund' : 'Replacement, refund or answer'} className={inputClass} /></Field>
                <Field label="Refund (USD)" className="w-32"><input type="number" min={0} step="0.01" value={a.refundUsd} onChange={(e) => set({ refundUsd: e.target.value })} className={inputClass} /></Field>
                <button type="submit" disabled={busy} className={primaryClass}>Settle</button>
              </form>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Cancel({ disabled, onCancel }: { disabled: boolean; onCancel: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <details className="text-sm">
      <summary className="min-h-11 flex items-center cursor-pointer underline underline-offset-4">Cancel this whole order</summary>
      <div className="flex flex-wrap items-end gap-2 pt-1">
        <Field label="Why? Every lab will see this." className="flex-1 min-w-64"><input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
        <ConfirmButton disabled={disabled || !reason.trim()} label="Cancel the order" confirmLabel="Cancel and list refunds" onConfirm={() => onCancel(reason)} />
      </div>
    </details>
  );
}
