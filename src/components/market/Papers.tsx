import { useEffect, useRef, useState } from 'react';
import { noBases, summary } from '../../lib/sequence';
import { money, today, totals, type MarketOrder } from '../../lib/market';
import { day } from '../../lib/poolFormatting';
import type { LabRequest } from '../../lib/marketService';
import { PromiseText } from './Parts';
import { inputClass, primaryClass, secondaryClass } from '../ui';

export type Paper = { kind: 'comparison' } | { kind: 'order'; order: MarketOrder } | { kind: 'letter'; order: MarketOrder };

/** Papers for a finance or procurement office, printed or saved as PDF from the browser. */
export function PaperDialog({ paper, r, onClose }: { paper: Paper; r: LabRequest; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-label="Document to print" className="print-page m-auto w-full max-w-4xl max-h-[90vh] p-0 rounded-xl backdrop:bg-slate-900/60">
      <div className="p-5 sm:p-8 space-y-6 text-sm">
        <div className="flex flex-wrap justify-end gap-2 print:hidden">
          <button type="button" className={primaryClass} onClick={() => window.print()}>Print or save as PDF</button>
          <button type="button" className={secondaryClass} onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {paper.kind === 'comparison' && <Comparison r={r} />}
        {paper.kind === 'order' && <PurchaseOrder r={r} o={paper.order} />}
        {paper.kind === 'letter' && <Letter r={r} o={paper.order} />}
      </div>
    </dialog>
  );
}

const Sign = ({ who }: { who: string[] }) => <div className="grid sm:grid-cols-3 gap-6 pt-8">{who.map((w) => <p key={w} className="border-t border-slate-500 pt-1">{w}</p>)}</div>;
const itemName = (i: LabRequest['items'][number]) => [i.productName, i.packSize, i.brand, i.sku && `cat. no. ${i.sku}`, i.seq && noBases(summary(i.seq))].filter(Boolean).join(', ');

function Comparison({ r }: { r: LabRequest }) {
  const quotes = r.rows.map((row) => ({ row, i: r.invites.find((x) => x.id === row.inviteId)! }));
  const silent = r.invites.filter((i) => !i.quote);
  const cell = 'py-2 pr-3 align-top';
  const line = (label: string, value: (q: (typeof quotes)[number]) => string) => <tr className="border-b border-slate-200"><th scope="row" className={`${cell} font-medium`}>{label}</th><td />{quotes.map((q) => <td key={q.i.id} className={`${cell} text-right`}>{value(q)}</td>)}</tr>;
  return (
    <>
      <div><h2 className="font-display text-2xl font-bold">Quotation comparison {r.code}</h2><p>{r.contact.institution}, {r.city}. Requested {day(r.createdAt)}, printed {day(today())}.</p></div>
      <div className="overflow-x-auto"><table className="w-full text-left tabular-nums">
        <thead><tr className="border-b border-slate-400"><th className={cell}>Item</th><th className={cell}>Quantity</th>{quotes.map((q) => <th key={q.i.id} className={`${cell} text-right`}>{q.i.sellerName}</th>)}</tr></thead>
        <tbody>
          {r.items.map((item) => (
            <tr key={item.id} className="border-b border-slate-200">
              <td className={cell}>{itemName(item)}</td><td className={cell}>{item.quantity}</td>
              {quotes.map(({ i }) => { const l = i.quote!.lines[item.id]; return <td key={i.id} className={`${cell} text-right`}>{l?.price == null ? 'Not offered' : money(l.price * item.quantity, i.quote!.currency)}{l?.differs && <span className="block">Offers: {l.offered}</span>}</td>; })}
            </tr>
          ))}
          {line('Delivery', ({ i }) => money(i.quote!.delivery, i.quote!.currency))}
          {line('Tax added', ({ i }) => money(totals(i.quote!, r.items).tax, i.quote!.currency))}
          {line('Total', ({ row }) => money(row.total, row.currency))}
          {line('Items offered', ({ row }) => `${row.covered} of ${row.asked}`)}
          {line('Days to deliver', ({ i }) => String(i.quote!.days))}
          {line('Valid until', ({ i }) => day(i.quote!.validUntil))}
          {line('Payment terms', ({ i }) => i.quote!.paymentTerms || 'Not stated')}
          {line('Shelf life on arrival', ({ i }) => (i.quote!.shelfMonths ? `${i.quote!.shelfMonths} months or more` : 'Not stated'))}
          {line('Faulty goods', ({ i }) => (i.quote!.promise ? 'Replaced or refunded, in writing' : 'No written promise'))}
          {line('Typed in by', ({ i }) => ({ distributor: 'The seller', lab: 'The lab', staff: 'HelixPool staff' })[i.quote!.by])}
        </tbody>
      </table></div>
      {silent.length > 0 && <p>Also asked, no quote: {silent.map((i) => `${i.sellerName}${i.declineReason && ` (${i.declineReason})`}`).join(', ')}.</p>}
      <p>Chosen seller and reason: </p><p className="border-b border-slate-500 h-8" /><p className="border-b border-slate-500 h-8" />
      <Sign who={['Requested by, date', 'Checked by, date', 'Approved by, date']} />
    </>
  );
}

function PurchaseOrder({ r, o }: { r: LabRequest; o: MarketOrder }) {
  const { quote } = o;
  const t = totals(quote, r.items, o.itemIds);
  return (
    <>
      <div><h2 className="font-display text-2xl font-bold">Purchase order {o.poNumber || o.code}</h2><p>{o.poNumber && `HelixPool number ${o.code}. `}From quotation {r.code}, {day(o.createdAt)}.</p></div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div><h3 className="font-semibold">Buyer and delivery</h3><p>{r.contact.institution}</p><p>{r.contact.name}, {r.contact.phone}</p><p>{r.city}, {r.country}</p></div>
        <div><h3 className="font-semibold">Seller</h3><p>{o.sellerName}</p></div>
      </div>
      <table className="w-full text-left tabular-nums">
        <thead><tr className="border-b border-slate-400"><th className="py-2 pr-3">Item</th><th className="py-2 pr-3 text-right">Quantity</th><th className="py-2 pr-3 text-right">Price each</th><th className="py-2 text-right">Amount</th></tr></thead>
        <tbody>
          {r.items.filter((i) => o.itemIds.includes(i.id)).map((i) => {
            const l = quote.lines[i.id];
            return <tr key={i.id} className="border-b border-slate-200 align-top"><td className="py-2 pr-3">{l.differs ? l.offered : itemName(i)}</td><td className="py-2 pr-3 text-right">{i.quantity}</td><td className="py-2 pr-3 text-right">{money(l.price!, quote.currency)}</td><td className="py-2 text-right">{money(l.price! * i.quantity, quote.currency)}</td></tr>;
          })}
          {([['Delivery', t.delivery], ['Tax', t.tax], ['Total', t.total]] as const).map(([label, n]) => <tr key={label} className={label === 'Total' ? 'font-bold' : ''}><td className="py-1" colSpan={3}>{label}{label === 'Tax' && (quote.taxPct ? ` at ${quote.taxPct}%` : ', included in the prices')}</td><td className="py-1 text-right">{money(n, quote.currency)}</td></tr>)}
        </tbody>
      </table>
      <p>Delivery within {quote.days} days of acceptance. {quote.paymentTerms && `Payment: ${quote.paymentTerms}. `}{quote.coldChain && `Cold items: ${quote.coldChain}. `}The buyer pays the seller directly. Confirm any change of bank details by phone.</p>
      {quote.promise && <div><h3 className="font-semibold">The seller’s promise on faulty goods</h3><p>Accepted {quote.promise.how === 'paper' ? 'on paper' : 'online'} by {quote.promise.by}, {day(quote.promise.at)}.</p><PromiseText text={quote.promise.text} /></div>}
      <Sign who={['Ordered by, date', 'Approved by, date']} />
    </>
  );
}

/** A draft only. A person reads it, corrects it and signs it on the institution's letterhead. */
function Letter({ r, o }: { r: LabRequest; o: MarketOrder }) {
  const items = r.items.filter((i) => o.itemIds.includes(i.id));
  const uses = [...new Set(items.map((i) => i.endUse))];
  const use = { research: 'research only', teaching: 'teaching only', diagnostic: 'testing patients or animals', resale: 'resale', unknown: '(state the use)' };
  const [text, setText] = useState(() => [
    day(today()), `To whom it may concern`, `Statement of end use for order ${o.poNumber || o.code}`,
    `${r.contact.institution} in ${r.city}, ${r.country} is buying these items from ${o.sellerName}:`,
    items.map((i) => `- ${i.quantity} x ${o.quote.lines[i.id].differs ? o.quote.lines[i.id].offered : itemName(i)}`).join('\n'),
    `The items are for ${uses.map((u) => use[u]).join(' and ')}.${uses.every((u) => u === 'research' || u === 'teaching') ? ' They will not be used to diagnose or treat patients, and will not be resold.' : ''}`,
    `Permit or clearance numbers, if any: ____________________`,
    `Name: ${r.contact.name}\nPosition: ____________________\nSignature and stamp: ____________________`,
  ].join('\n\n'));
  return (
    <>
      <p className="print:hidden p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950">A draft from your request. Read and correct every line. You are responsible for what you sign. Print it on your letterhead.</p>
      <textarea aria-label="Letter text" rows={22} value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} print:hidden`} />
      <p className="hidden print:block whitespace-pre-wrap">{text}</p>
    </>
  );
}
