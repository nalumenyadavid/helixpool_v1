import React, { useCallback, useEffect, useState } from 'react';
import type { SupplierReply } from '../lib/supplierOrder';
import { count } from '../lib/poolFormatting';
import { apiService, type SupplierLinkView } from '../services/apiService';
import { PoolDetails } from './SequenceForm';
import { cardClass, Field, inputClass, Notice, primaryClass, useAction } from './ui';

/** What a supplier opens from our email: one order to confirm, no account, and no bank details asked. */
export function SupplierLinkPage({ token }: { token: string }) {
  const [view, setView] = useState<SupplierLinkView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => apiService.supplier.open(token).then(setView, (e: Error) => setError(e.message)), [token]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-4 font-display text-lg font-bold">HelixPool</header>
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {error && <Notice kind="error">{error}</Notice>}
        {!view && !error && <p>Loading the order...</p>}
        {view && <Order key={view.reply ? 'answered' : 'new'} view={view} token={token} reload={load} />}
      </main>
    </div>
  );
}

function Order({ view, token, reload }: { view: SupplierLinkView; token: string; reload: () => Promise<void> }) {
  const { order, reply, demand, canReply } = view;
  const [lines, setLines] = useState<Record<number, { unitPriceUsd: string; inStock: boolean; hsCode: string }>>(() => Object.fromEntries(order.lines.map((l) => {
    const old: SupplierReply['lines'][number] | undefined = reply?.lines[l.id];
    return [l.id, { unitPriceUsd: old?.unitPriceUsd?.toString() ?? '', inStock: old?.inStock ?? true, hsCode: old?.hsCode ?? '' }];
  })));
  const [form, setForm] = useState({ freightUsd: reply?.freightUsd.toString() ?? '', readyDate: reply?.readyDate ?? '', note: reply?.note ?? '' });
  const { busy, run, messages } = useAction();
  const set = (id: number, patch: Partial<(typeof lines)[number]>) => setLines((old) => ({ ...old, [id]: { ...old[id], ...patch } }));

  return (
    <>
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold">Order {order.orderNo} for {order.supplierName}</h1>
        <p className="text-slate-700">
          {order.singleBuyer
            ? 'One order, one buyer, one payment in advance, one invoice and one delivery address. Please confirm it below.'
            : 'One shipment for several labs. Each lab pays you in advance and needs its own invoice. Please confirm it below.'}
        </p>
      </div>
      <div className={`${cardClass} grid sm:grid-cols-3 gap-4 text-sm`}>
        <Party title="Buyer" lines={order.buyer ? [order.buyer.name, order.buyer.address, order.buyer.tin && `TIN ${order.buyer.tin}`] : ['Each lab, listed per item']} />
        <Party title="Deliver to" lines={[order.shipTo.name, order.shipTo.address]} />
        <Party title="Questions" lines={[order.contact.name, order.contact.company, order.contact.email, order.contact.phone]} />
      </div>
      {!canReply && <Notice kind="info">This order is confirmed. Email us if anything changes.</Notice>}
      {reply && canReply && <Notice kind="good">Thank you, we have your answer. You can still change it until we confirm the order.</Notice>}

      <form className="space-y-5" onSubmit={(e: React.FormEvent) => { e.preventDefault(); void run(async () => { await apiService.supplier.answer(token, { ...form, lines }); await reload(); window.scrollTo({ top: 0 }); }); }}>
        <fieldset disabled={!canReply} className="space-y-5">
          <ul className="space-y-3">
            {order.lines.map((l) => (
              <li key={l.id} className={`${cardClass} space-y-3`}>
                <div className="text-sm">
                  <h2 className="text-base font-semibold">{l.quantity} × {l.productName} {l.sku && <span className="font-normal text-slate-600">{l.sku}</span>}</h2>
                  <p>{l.box}. Storage: {l.storage}. Hazard: {l.hazard}. Label it {l.ref}.</p>
                  <p className="text-slate-600">End user: {l.endUser}. Use: {l.endUse}.{l.statement && ` Invoice wording: "${l.statement}"`}</p>
                  {l.details && <PoolDetails text={l.details} name={`${order.orderNo}-${l.ref}`} />}
                </div>
                <div className="grid sm:grid-cols-3 gap-3 items-end">
                  <Field label={l.details ? 'Price of one set (USD)' : 'Price each (USD)'}><input type="number" min={0} step="any" inputMode="decimal" required={lines[l.id].inStock} disabled={!lines[l.id].inStock} value={lines[l.id].unitPriceUsd} onChange={(e) => set(l.id, { unitPriceUsd: e.target.value })} className={inputClass} /></Field>
                  <Field label="Your customs (HS) code"><input value={lines[l.id].hsCode} placeholder={l.hsCode && `We suggest ${l.hsCode}`} onChange={(e) => set(l.id, { hsCode: e.target.value })} className={inputClass} /></Field>
                  <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={!lines[l.id].inStock} onChange={(e) => set(l.id, { inStock: !e.target.checked })} className="size-6 accent-emerald-700" />We cannot supply this</label>
                </div>
              </li>
            ))}
          </ul>
          <div className={`${cardClass} grid sm:grid-cols-2 gap-4`}>
            <Field label="Total transport charge (USD)" hint="One charge for the whole order, to the address above. Enter 0 if we collect."><input type="number" min={0} step="any" required inputMode="decimal" value={form.freightUsd} onChange={(e) => setForm({ ...form, freightUsd: e.target.value })} className={inputClass} /></Field>
            <Field label="Ready to ship on"><input type="date" required value={form.readyDate} onChange={(e) => setForm({ ...form, readyDate: e.target.value })} className={inputClass} /></Field>
            <Field label="Anything we should know" className="sm:col-span-2"><textarea rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputClass} /></Field>
          </div>
          {messages}
          {canReply && <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Sending...' : reply ? 'Send the change' : 'Send confirmation'}</button>}
        </fieldset>
      </form>
      <p className="text-sm text-slate-700">We never ask for or change bank details on this page. Please do not ship until we confirm that the import papers are in place.</p>
      {demand.length > 0 && (
        <section className={cardClass}>
          <h2 className="font-semibold mb-2">Ordered from you through HelixPool in the last 90 days</h2>
          <ul className="text-sm space-y-1">{demand.map((d) => <li key={d.productName}>{count(d.quantity, 'unit')} of {d.productName}</li>)}</ul>
        </section>
      )}
    </>
  );
}

function Party({ title, lines }: { title: string; lines: Array<string | null> }) {
  const shown = lines.filter(Boolean);
  return <div><h2 className="font-semibold">{title}</h2>{shown.length ? shown.map((l) => <p key={l} className="break-words">{l}</p>) : <p>We will confirm this by email.</p>}</div>;
}
