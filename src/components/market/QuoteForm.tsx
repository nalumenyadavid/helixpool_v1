import React, { useState } from 'react';
import { addDays, CURRENCIES, money, today, totals, type Currency, type Quote, type RequestItem } from '../../lib/market';
import type { SellerView } from '../../lib/marketService';
import { SequenceView } from '../SequenceForm';
import { PromiseForm } from './Parts';
import { cardClass, Field, inputClass, Notice, primaryClass, useAction } from '../ui';

type Item = Pick<RequestItem, 'id' | 'productName' | 'brand' | 'sku' | 'packSize' | 'quantity' | 'alternativesOk' | 'note' | 'seq'> & { storage?: string; buyer?: string };
interface Line { price: string; cannot: boolean; differs: boolean; offered: string; sku: string }

/** One quote for one request. Used by the seller, and by a lab or staff copying a quote that came by email. */
export function QuoteForm({ items, quote, onSend, label, suggest, promise }: {
  items: Item[]; quote: Quote | null; onSend: (quote: Record<string, unknown>) => Promise<unknown>; label: string;
  /** The seller's own list prices and last terms, to check and change. */
  suggest?: SellerView['suggest']; promise?: SellerView['promise'];
}) {
  const terms = suggest?.terms;
  const [lines, setLines] = useState<Record<number, Line>>(() => Object.fromEntries(items.map((i) => {
    const old = quote?.lines[i.id];
    return [i.id, { price: old?.price?.toString() ?? suggest?.lines[i.id]?.price.toString() ?? '', cannot: old ? old.price === null : false, differs: old?.differs ?? false, offered: old?.offered ?? '', sku: old?.sku ?? '' }];
  })));
  const [form, setForm] = useState({
    currency: quote?.currency ?? suggest?.currency ?? ('USD' as Currency), delivery: (quote ?? terms)?.delivery?.toString() ?? '', tax: quote || terms ? ((quote ?? terms)!.taxPct ? 'add' : 'in') : '', taxPct: String((quote ?? terms)?.taxPct || 18),
    days: (quote ?? terms)?.days.toString() ?? '', validUntil: quote?.validUntil ?? (suggest ? addDays(today(), 30) : ''), coldChain: (quote ?? terms)?.coldChain ?? '', paymentTerms: (quote ?? terms)?.paymentTerms ?? '', note: quote?.note ?? '',
    shelfMonths: (quote ?? terms)?.shelfMonths ? String((quote ?? terms)!.shelfMonths) : '', promiseOk: false, promiseBy: promise?.by ?? '',
  });
  const { busy, run, messages } = useAction();
  const setLine = (id: number, patch: Partial<Line>) => setLines((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
  const set = (patch: Partial<typeof form>) => setForm((old) => ({ ...old, ...patch }));
  const text = (key: 'days' | 'delivery' | 'validUntil' | 'coldChain' | 'paymentTerms' | 'note' | 'shelfMonths', title: string, hint?: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={title} hint={hint}><input value={form[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} {...props} /></Field>
  );
  const draft = {
    currency: form.currency, delivery: Number(form.delivery) || 0, taxPct: form.tax === 'add' ? Number(form.taxPct) || 0 : 0,
    lines: Object.fromEntries(items.map((i) => [i.id, { price: lines[i.id].cannot || !lines[i.id].price ? null : Number(lines[i.id].price), offered: '', sku: '', differs: false }])),
  } as unknown as Quote;
  const sum = totals(draft, items);

  return (
    <form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      void run(() => onSend({ ...form, taxIncluded: form.tax === 'in', lines }));
    }}>
      {suggest && !quote && <Notice kind="info">We filled in {Object.keys(suggest.lines).length > 0 ? `${Object.keys(suggest.lines).length} of ${items.length} prices from your own price list` : 'nothing for the prices'}{terms ? `${Object.keys(suggest.lines).length > 0 ? ', and' : ', but'} your last delivery and payment terms` : ''}. Check every figure before you send.</Notice>}
      <ul className="space-y-3">
        {items.map((i) => {
          const l = lines[i.id];
          return (
            <li key={i.id} className={`${cardClass} space-y-3`}>
              <div className="text-sm">
                <h3 className="text-base font-semibold">{i.quantity} × {i.productName}</h3>
                <p className="text-slate-700">{[i.packSize, i.brand, i.sku && `cat. no. ${i.sku}`, i.storage].filter(Boolean).join(', ')}</p>
                {i.alternativesOk && !i.seq && <p className="text-slate-700">The lab accepts an equivalent.</p>}
                {i.note && <p className="text-slate-700">{i.note}</p>}
                {i.buyer && <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950">Controlled material. {i.buyer}</p>}
              </div>
              {i.seq && <SequenceView d={i.seq} name={`${i.productName}-${i.id}`} hiddenNote="The lab keeps the sequences private until it orders. If you cannot price without them, ask the lab to show them." />}
              <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                <Field label={i.seq && (i.seq.facts ?? i.seq.seqs).length > 1 ? `Price for all ${(i.seq.facts ?? i.seq.seqs).length} sequences (${form.currency})` : `Price for one (${form.currency})`} className="w-full sm:w-44"><input type="number" min={0} step="any" inputMode="decimal" required={!l.cannot} disabled={l.cannot} value={l.cannot ? '' : l.price} onChange={(e) => setLine(i.id, { price: e.target.value })} className={inputClass} /></Field>
                <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={l.cannot} onChange={(e) => setLine(i.id, { cannot: e.target.checked })} className="size-6 accent-emerald-700" />Cannot supply</label>
                {!l.cannot && <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={l.differs} onChange={(e) => setLine(i.id, { differs: e.target.checked })} className="size-6 accent-emerald-700" />Different brand, size or product</label>}
              </div>
              {l.differs && !l.cannot && (
                <div className="grid sm:grid-cols-3 gap-3">
                  <Field label="What you offer instead, with pack size" className="sm:col-span-2"><input required value={l.offered} onChange={(e) => setLine(i.id, { offered: e.target.value })} className={inputClass} /></Field>
                  <Field label="Catalogue number"><input value={l.sku} onChange={(e) => setLine(i.id, { sku: e.target.value })} className={inputClass} /></Field>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className={`${cardClass} grid sm:grid-cols-2 lg:grid-cols-3 gap-4`}>
        <Field label="Currency"><select value={form.currency} onChange={(e) => set({ currency: e.target.value as Currency })} className={inputClass}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
        {text('delivery', `Delivery to the lab (${form.currency})`, 'Enter 0 if it is included.', { type: 'number', min: 0, step: 'any', required: true, inputMode: 'decimal' })}
        <div className="flex gap-3">
          <Field label="VAT and other tax" className="flex-1">
            <select required value={form.tax} onChange={(e) => set({ tax: e.target.value })} className={inputClass}><option value="" disabled>Choose one</option><option value="in">In the prices</option><option value="add">To be added</option></select>
          </Field>
          {form.tax === 'add' && <Field label="Add %" className="w-20"><input type="number" min={0} max={100} step="any" required value={form.taxPct} onChange={(e) => set({ taxPct: e.target.value })} className={inputClass} /></Field>}
        </div>
        {text('days', 'Days from order to delivery', undefined, { type: 'number', min: 0, max: 365, step: 1, required: true, inputMode: 'numeric' })}
        {text('validUntil', 'Quote valid until', undefined, { type: 'date', required: true })}
        {text('paymentTerms', 'Payment terms', undefined, { placeholder: 'For example, 30 days after delivery' })}
        {text('coldChain', 'How cold items travel', undefined, { placeholder: 'For example, dry ice with a logger' })}
        {text('shelfMonths', 'Shelf life on arrival, at least (months)', undefined, { type: 'number', min: 0, max: 60, step: 1, inputMode: 'numeric' })}
        <Field label="Note" className="sm:col-span-2"><input value={form.note} onChange={(e) => set({ note: e.target.value })} className={inputClass} /></Field>
      </div>
      {sum.covered > 0 && form.tax && form.delivery !== '' && <Notice kind="info">The lab will see {money(sum.total, form.currency)} in total for {sum.covered} of {sum.asked} items, with delivery and tax.</Notice>}
      {promise && !promise.agreed && <section className={`${cardClass} space-y-3`}><h3 className="font-semibold">Your promise on faulty goods</h3><PromiseForm text={promise.text} ok={form.promiseOk} by={form.promiseBy} onChange={set} /></section>}
      {messages}
      <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Sending...' : label}</button>
    </form>
  );
}
