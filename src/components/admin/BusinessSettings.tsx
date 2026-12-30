import { useCallback, useEffect, useState } from 'react';
import { BUYING_MODEL_LABELS, MAX_FEE_USD, MIN_FEE_USD, type BusinessConfig, type BuyingModel } from '../../lib/business';
import { MAX_CYCLE_DAYS, MIN_CYCLE_DAYS } from '../../lib/poolLifecycle';
import type { StaffOverview } from '../../lib/marketService';
import type { AdminCall } from '../AdminConsoleView';
import { cardClass, Field, inputClass, Notice, primaryClass, useAction } from '../ui';
import { useLoaded } from './StaffPanels';
import type { AdminOverview } from './WeeklyPoolsPanel';

type Group = 'company' | 'importer' | 'forwarder' | 'clearingAgent';
const WORDS: Record<string, string> = {
  name: 'Registered name', address: 'Address', tin: 'TIN', phone: 'Phone', email: 'Email', contactName: 'Contact person labs can call',
  dataProtectionNo: 'Personal Data Protection Office registration', licenceNo: 'URA licence number', licenceExpires: 'Licence ends',
};

export function BusinessSettings({ call }: { call: AdminCall }) {
  const { data, reload, waiting } = useLoaded(useCallback(() => call<AdminOverview>('GET', '/pooling'), [call]));
  const firms = useLoaded(useCallback(() => call<StaffOverview>('GET', '/market'), [call])).data?.distributors.filter((d) => d.status === 'approved') ?? [];
  const { busy, run, messages } = useAction(reload);
  const [c, setC] = useState<BusinessConfig | null>(null);
  const [week, setWeek] = useState({ cycleDays: 7, shareBy: 'packed' });
  useEffect(() => { if (data) { setC(data.config); setWeek({ cycleDays: data.cycleDays, shareBy: data.shareBy }); } }, [data]);
  if (!data || !c) return waiting;

  const set = (patch: Partial<BusinessConfig>) => setC({ ...c, ...patch });
  const texts = (group: Group, title: string, note: string) => (
    <fieldset className={`${cardClass} space-y-3`}>
      <legend className="sr-only">{title}</legend>
      <div><h2 className="font-semibold">{title}</h2><p className="text-sm text-slate-600">{note}</p></div>
      <div className="grid sm:grid-cols-2 gap-3">
        {Object.entries(c[group]).filter(([, v]) => typeof v === 'string').map(([key, value]) => (
          <Field key={key} label={WORDS[key] ?? key}><input type={key === 'licenceExpires' ? 'date' : 'text'} value={value as string} onChange={(e) => set({ [group]: { ...c[group], [key]: e.target.value } })} className={inputClass} /></Field>
        ))}
        {group === 'importer' && firms.length > 0 && (
          <Field label="Fill in from a distributor"><select value="" onChange={(e) => { const d = firms.find((x) => String(x.id) === e.target.value); if (d) set({ importer: { ...c.importer, name: d.name, address: d.city, phone: d.phone, email: d.email, tin: '' } }); }} className={inputClass}><option value="">Choose one</option>{firms.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        )}
        {group === 'importer' && (
          <label className="flex items-center gap-3 text-sm min-h-11 self-end"><input type="checkbox" checked={c.importer.vatRegistered} onChange={(e) => set({ importer: { ...c.importer, vatRegistered: e.target.checked } })} className="size-6 accent-emerald-700" />Registered for VAT</label>
        )}
      </div>
    </fieldset>
  );
  const number = (key: 'serviceFeeUsd' | 'paymentDays' | 'transitDays' | 'clearingDays' | 'importerMarginPct' | 'partnerFeeUsd' | 'freeOrders', label: string, hint?: string, props = {}) => (
    <Field label={label} hint={hint}><input type="number" step="any" required value={c[key]} onChange={(e) => set({ [key]: e.target.value } as never)} className={inputClass} {...props} /></Field>
  );
  const labs = c.buyingModel === 'labs_import';

  return (
    <form className="space-y-5 max-w-4xl" onSubmit={(e) => { e.preventDefault(); void run(() => call('PATCH', '/pooling/settings', { ...week, config: c }), 'Saved. Quotes already sent do not change.'); }}>
      <h1 className="font-display text-xl font-bold">Business settings</h1>
      {data.missing.length > 0
        ? <Notice kind="warn"><p className="font-semibold">Before you can send a quote:</p><ul className="list-disc pl-5">{data.missing.map((m) => <li key={m}>{m}</li>)}</ul></Notice>
        : <Notice kind="good">Everything needed to send quotes is filled in.</Notice>}
      <Notice kind={data.messaging.length ? 'info' : 'warn'}>{data.messaging.length ? `Messages go out by ${data.messaging.join(', ')}.` : 'No messages are sent yet. Connect WhatsApp, SMS or email in the app secrets. Until then, contact labs yourself.'}</Notice>

      <fieldset className={`${cardClass} space-y-2`}>
        <legend className="sr-only">Quotes from distributors</legend>
        <h2 className="font-semibold">Quotes from distributors</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          {number('partnerFeeUsd', 'Monthly fee for distributors (USD)', '0 keeps it free for everyone. Ask distributors what they would pay first.', { min: 0, max: 5000 })}
          {number('freeOrders', 'Free orders first', 'Delivered, with no open problem. Then they get 30 days of notice before the fee.', { min: 1, max: 100, step: 1 })}
        </div>
        <p className="text-sm text-slate-600">Labs never pay for quotes. A distributor that does not pay stops getting new requests, and its orders go on.</p>
      </fieldset>

      <fieldset className={`${cardClass} space-y-3`}>
        <legend className="sr-only">Promise on faulty goods</legend>
        <div><h2 className="font-semibold">Promise on faulty goods</h2><p className="text-sm text-slate-600">Every distributor accepts this before it can quote. This is a draft. Have your lawyer check the words and the days before you go live. If you change it, distributors must accept it again, and old orders keep the old words.</p></div>
        <div className="grid sm:grid-cols-3 gap-3">{([['reportDays', 'Working days for a lab to report', 30], ['answerDays', 'Working days for the seller to answer', 30], ['fixDays', 'Days to replace or refund', 90]] as const).map(([key, label, max]) => (
          <Field key={key} label={label}><input type="number" required min={1} max={max} step={1} value={c.promise[key]} onChange={(e) => set({ promise: { ...c.promise, [key]: e.target.value as unknown as number } })} className={inputClass} /></Field>))}</div>
        <Field label="Wording, one point per line" hint="{report}, {answer} and {fix} become the days above."><textarea required rows={9} value={c.promise.wording} onChange={(e) => set({ promise: { ...c.promise, wording: e.target.value } })} className={inputClass} /></Field>
      </fieldset>

      <fieldset className={`${cardClass} space-y-4`}>
        <legend className="sr-only">How the weekly pool trades</legend>
        <h2 className="font-semibold">How the weekly pool trades</h2>
        <div className="space-y-1">
          {(Object.keys(BUYING_MODEL_LABELS) as BuyingModel[]).map((m) => (
            <label key={m} className="flex items-center gap-3 min-h-11 text-sm"><input type="radio" name="model" checked={c.buyingModel === m} onChange={() => set({ buyingModel: m })} className="size-5 accent-emerald-700" />{BUYING_MODEL_LABELS[m]}</label>
          ))}
          <p className="text-sm text-slate-600">{labs ? 'Suppliers see one shipment but several payers, and each lab needs its own TIN, waybill and customs entry.' : 'The supplier sees one buyer and one payment. The importer can be a partner, or HelixPool itself if you enter its own details below.'}</p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {number('serviceFeeUsd', 'HelixPool fee per lab, per order (USD)', `Between $${MIN_FEE_USD} and $${MAX_FEE_USD}. Labs see it as its own line.`, { min: MIN_FEE_USD, max: MAX_FEE_USD })}
          {!labs && number('importerMarginPct', "Importer's margin on goods (%)", 'Labs see this too.', { min: 0, max: 100 })}
          {number('paymentDays', 'Days labs have to pay', undefined, { min: 1, max: 30, step: 1 })}
          {number('transitDays', 'Usual days in transit', undefined, { min: 1, max: 90, step: 1 })}
          {number('clearingDays', 'Usual days in customs', undefined, { min: 0, max: 90, step: 1 })}
          <Field label="Days each order stays open"><input type="number" min={MIN_CYCLE_DAYS} max={MAX_CYCLE_DAYS} step={1} required value={week.cycleDays} onChange={(e) => setWeek({ ...week, cycleDays: Number(e.target.value) })} className={inputClass} /></Field>
          <Field label="Transport is shared by"><select value={week.shareBy} onChange={(e) => setWeek({ ...week, shareBy: e.target.value })} className={inputClass}><option value="packed">Item weight, its box and coolant</option><option value="item">Item weight only</option></select></Field>
          <Field label="Shillings per dollar" hint="Leave empty to hide shillings."><input type="number" step="any" min={1000} max={10000} value={c.ugxPerUsd ?? ''} onChange={(e) => set({ ugxPerUsd: (e.target.value || null) as never, ugxRateDate: new Date().toISOString().slice(0, 10) })} className={inputClass} /></Field>
        </div>
      </fieldset>

      {texts('company', 'HelixPool', 'Shown to labs and suppliers.')}
      {!labs && texts('importer', 'The importer', 'Named as buyer on the supplier’s invoice, the air waybill and the customs entry.')}
      {texts('forwarder', 'Where suppliers deliver', 'One address for every order, usually your forwarder in Europe.')}
      {!labs && texts('clearingAgent', 'Clearing agent', 'Check the licence on URA’s list. Every licence ends on 31 December.')}

      <fieldset className={`${cardClass} space-y-3`}>
        <legend className="sr-only">Tax rates</legend>
        <div><h2 className="font-semibold">Tax rates used for estimates</h2><p className="text-sm text-slate-600">Checked with URA and the 2026/27 tax card. Check again after every June budget.</p></div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {([['vatPct', 'VAT %'], ['withholdingPct', 'Withholding tax %'], ['declarationPct', 'Import declaration levy %'], ['infrastructurePct', 'Infrastructure levy %'], ['insurancePct', 'Insurance %']] as const).map(([key, label]) => (
            <Field key={key} label={label}><input type="number" step="any" min={0} max={100} required value={c.tax[key]} onChange={(e) => set({ tax: { ...c.tax, [key]: e.target.value as never } })} className={inputClass} /></Field>
          ))}
          <Field label="Last checked"><input type="date" value={c.tax.checkedOn} onChange={(e) => set({ tax: { ...c.tax, checkedOn: e.target.value } })} className={inputClass} /></Field>
        </div>
      </fieldset>

      <fieldset className={`${cardClass} space-y-3`}>
        <legend className="sr-only">Suppliers taking orders</legend>
        <div><h2 className="font-semibold">Suppliers taking orders</h2><p className="text-sm text-slate-600">Tick none to take orders for every supplier. Starting with one or two that have agreed in writing is safer.</p></div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 max-h-72 overflow-y-auto">
          {data.suppliers.filter((s) => s.approved).map((s) => (
            <label key={s.id} className="flex items-center gap-3 min-h-11 text-sm">
              <input type="checkbox" checked={c.launchSupplierIds.includes(s.id)} onChange={(e) => set({ launchSupplierIds: e.target.checked ? [...c.launchSupplierIds, s.id] : c.launchSupplierIds.filter((id) => id !== s.id) })} className="size-5 accent-emerald-700" />{s.name}
            </label>
          ))}
        </div>
      </fieldset>
      {messages}
      <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving...' : 'Save settings'}</button>
    </form>
  );
}
