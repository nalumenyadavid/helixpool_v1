import { useEffect, useRef } from 'react';
import type { PublicConfig } from '../../lib/business';
import { day, usd } from '../../lib/poolFormatting';
import type { MemberPoolView } from '../../lib/poolView';
import { CostLines } from '../CostLines';
import { primaryClass, secondaryClass } from '../ui';

/** A page a finance office can print or save as PDF from the browser. */
export function ProForma({ pool, config, onClose }: { pool: MemberPoolView; config: PublicConfig | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const { me } = pool;
  const { quote } = me;
  const seller = pool.model === 'distributor' && config
    ? [quote?.seller || config.importer.name, config.importer.address, config.importer.tin && `TIN ${config.importer.tin}`, config.importer.phone, config.importer.email]
    : [quote?.seller || pool.supplierName];
  const party = (title: string, lines: Array<string | false | undefined>) => (
    <div><h3 className="font-semibold">{title}</h3>{lines.filter(Boolean).map((l) => <p key={String(l)}>{l}</p>)}</div>
  );
  return (
    <dialog ref={dialog} onClose={onClose} aria-label="Pro-forma invoice" className="print-page m-auto w-full max-w-3xl max-h-[90vh] p-0 rounded-xl backdrop:bg-slate-900/60">
      <div className="p-5 sm:p-8 space-y-6 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold">{quote ? 'Pro-forma invoice' : 'Estimate, not a quote'}</h2>
            <p>{quote ? `${quote.number}, issued ${day(quote.issuedAt)}, valid until ${day(quote.dueAt)}` : `${pool.poolCode}, ${day(new Date().toISOString())}. Prices may change.`}</p>
          </div>
          <div className="flex gap-2 print:hidden">
            <button type="button" className={primaryClass} onClick={() => window.print()}>Print or save as PDF</button>
            <button type="button" className={secondaryClass} onClick={() => dialog.current?.close()}>Close</button>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          {party('Seller', seller)}
          {party('Buyer', [me.institution, me.name, me.deliveryCity, me.tin && `TIN ${me.tin}`, me.email])}
        </div>
        <table className="w-full text-left tabular-nums">
          <thead><tr className="border-b border-slate-400"><th className="py-2 pr-3">Item</th><th className="py-2 pr-3">Customs code</th><th className="py-2 pr-3 text-right">Quantity</th><th className="py-2 pr-3 text-right">Price each</th><th className="py-2 text-right">Amount</th></tr></thead>
          <tbody>
            {pool.items.map((i) => (
              <tr key={i.id} className="border-b border-slate-200 align-top">
                <td className="py-2 pr-3">{i.productName}{i.sku && <span className="block text-slate-600">{pool.supplierName} {i.sku}</span>}</td>
                <td className="py-2 pr-3">{i.hsCode}</td>
                <td className="py-2 pr-3 text-right">{i.quantity}</td>
                <td className="py-2 pr-3 text-right">{i.unitPriceUsd === null ? 'Not set' : usd(i.unitPriceUsd)}</td>
                <td className="py-2 text-right">{i.unitPriceUsd === null ? '' : usd(i.unitPriceUsd * i.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="sm:ml-auto sm:w-96"><CostLines cost={me.cost} model={pool.model} rate={quote ? quote.ugxPerUsd : config?.ugxPerUsd ?? null} taxesConfirmed={quote !== null && pool.model === 'distributor'} freightEstimate={!quote} unpriced={pool.items.filter((i) => i.unitPriceUsd === null).length} /></div>
        {quote && pool.stage === 'payment_due' && (
          <div className="grid sm:grid-cols-2 gap-4">
            {party('Pay to', [])}
            <p className="whitespace-pre-wrap sm:col-span-2">{quote.payTo}{'\n'}Reference: {quote.number}{quote.feePayTo && `\n\nHelixPool fee: ${quote.feePayTo}\nReference: ${quote.number}-FEE`}</p>
          </div>
        )}
        <p className="text-slate-600">This is not a tax invoice. {pool.model === 'distributor' ? 'The seller issues the tax invoice with your delivery.' : 'Import taxes are paid to URA under your own TIN.'}{config?.company.phone && ` To check these payment details, call HelixPool on ${config.company.phone}.`}</p>
      </div>
    </dialog>
  );
}
