import React, { useCallback, useEffect, useState } from 'react';
import { csvSafeCell } from '../../lib/csv';
import { CONDITION_LABELS, COUNTRIES, CURRENCIES, money, ORDER_LABELS, today, totals, type Condition } from '../../lib/market';
import type { PortalView, SellerView, Terms } from '../../lib/marketService';
import { isCold, OUTCOME_LABELS, REMEDY_LABELS } from '../../lib/trust';
import { split } from '../../lib/parseList';
import { count, day } from '../../lib/poolFormatting';
import { Approvals } from './Approvals';
import { marketApi } from '../../services/marketApi';
import { cardClass, download, Field, inputClass, Notice, primaryClass, quietClass, secondaryClass, useAction } from '../ui';
import { FileButton, FileField, FileList, PromiseForm, PromiseText, Record as SellerRecord, type FilePick } from './Parts';
import { SequenceView } from '../SequenceForm';
import { QuoteForm } from './QuoteForm';

const check = 'size-6 shrink-0 accent-emerald-700';
const Page = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen bg-slate-50 text-slate-900">
    <header className="bg-white border-b border-slate-200 px-4 sm:px-6"><a href="#/" className="max-w-4xl mx-auto min-h-14 flex items-center font-display text-lg font-bold">HelixPool</a></header>
    <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">{children}</main>
  </div>
);
function useOpen<T>(open: () => Promise<T>) {
  const [view, setView] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => open().then(setView, (e: Error) => setError(e.message)), [open]);
  useEffect(() => { void load(); }, [load]);
  return { view, load, waiting: error ? <><Notice kind="error">{error}</Notice><AskForLink /></> : !view && <p>Loading...</p> };
}

/** What a seller opens from the email: one request to answer, then its orders. No account needed. */
export function QuoteLinkPage({ token }: { token: string }) {
  const { view, load, waiting } = useOpen(useCallback(() => marketApi.seller.open(token), [token]));
  return <Page>{waiting}{view && <Request view={view} token={token} reload={load} />}</Page>;
}

function Request({ view, token, reload }: { view: SellerView; token: string; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [referral, setReferral] = useState('');
  const { busy, run, messages } = useAction(reload);
  const showForm = view.canQuote && (!view.quote || editing) && !declining && !view.declineReason;
  return (
    <>
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold">{view.contact.institution} asks for a quote</h1>
        <p>Request {view.code} for {view.sellerName}. Delivery to {view.city}, {view.country}{view.neededBy && `, needed by ${day(view.neededBy)}`}. Please answer by {day(view.replyBy)}.</p>
        <p>Questions: {[view.contact.name, view.contact.phone, view.contact.email].filter(Boolean).join(', ')}</p>
        {view.note && <p>Note from the lab: {view.note}</p>}
      </div>
      {messages}
      {view.orders.map((o) => <SellerOrder key={`${o.id}${o.status}`} o={o} items={view.items} token={token} reload={reload} />)}
      {!view.canQuote && view.orders.length === 0 && <Notice kind="info">The lab has closed this request. Thank you.</Notice>}
      {view.canQuote && view.quote && !editing && (
        <Notice kind="good">The lab has your quote of {money(totals(view.quote, view.items).total, view.quote.currency)}, valid until {day(view.quote.validUntil)}. If they order, it appears on this page.{' '}
          <button type="button" className="min-h-11 px-1 font-semibold underline underline-offset-4" onClick={() => setEditing(true)}>Change it</button></Notice>
      )}
      {view.canQuote && view.declineReason && !declining && <Notice kind="info">You said you cannot quote: {view.declineReason} <button type="button" className="min-h-11 px-1 font-semibold underline underline-offset-4" onClick={() => { setDeclining(false); setEditing(true); }}>Quote after all</button></Notice>}
      {(showForm || (editing && view.canQuote)) && (
        <>
          <p className="text-sm text-slate-700">Other sellers never see your prices. The lab pays you directly, on your own invoice and terms. HelixPool takes no share.</p>
          <QuoteForm items={view.items} quote={view.quote} suggest={view.suggest} promise={view.promise} label={view.quote ? 'Send the change' : 'Send the quote'} onSend={async (q) => { await marketApi.seller.quote(token, q); setEditing(false); await run(async () => undefined, 'Sent. The lab was told.'); window.scrollTo({ top: 0 }); }} />
          {!view.quote && !editing && <button type="button" className={quietClass} onClick={() => setDeclining(true)}>We cannot quote for this</button>}
        </>
      )}
      {declining && (
        <form className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.seller.decline(token, reason, referral), 'Thank you. The lab was told.').then((ok) => ok && setDeclining(false)); }}>
          <Field label="Why can’t you quote?"><input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example, out of stock until March" className={inputClass} /></Field>
          <Field label={`Who can supply this in ${view.country}, if you know?`}><input value={referral} onChange={(e) => setReferral(e.target.value)} className={inputClass} /></Field>
          <div className="flex gap-2"><button type="submit" disabled={busy} className={primaryClass}>Tell the lab</button><button type="button" className={secondaryClass} onClick={() => setDeclining(false)}>Back</button></div>
        </form>
      )}
    </>
  );
}

type OrderView = SellerView['orders'][number];
function SellerOrder({ o, items, token, reload }: { o: OrderView; items: SellerView['items']; token: string; reload: () => Promise<void> }) {
  const [doing, setDoing] = useState('');
  const [f, setF] = useState({ promisedOn: '', reason: '', tracking: '', reply: '', coldMethod: o.quote.coldChain, packedC: '', plan: o.claim?.wants ?? '', planOn: '', batches: {} as Record<number, { lot: string; expires: string }>, record: null as FilePick });
  const { busy, run, messages } = useAction(reload);
  const set = (patch: Partial<typeof f>) => setF((old) => ({ ...old, ...patch }));
  const mine = items.filter((i) => o.itemIds.includes(i.id));
  const cold = mine.some(isCold);
  const batch = (id: number, patch: Partial<{ lot: string; expires: string }>) => setF((old) => ({ ...old, batches: { ...old.batches, [id]: { ...(old.batches[id] ?? { lot: '', expires: '' }), ...patch } } }));
  const t = totals(o.quote, mine);
  const actions: Array<[string, string]> = { placed: [['accept', 'Accept the order'], ['decline', 'We cannot supply it']], accepted: [['dispatch', 'Mark as dispatched'], ['delay', 'It will be late']], dispatched: [['delay', 'It will be late']] }[o.status as string] as Array<[string, string]> ?? [];
  if (o.status === 'delivered' && o.problem && !o.problemSettled) actions.push(['reply', o.problemReply ? 'Answer again' : 'Answer the lab']);
  return (
    <article className={`${cardClass} space-y-3 text-sm border-emerald-700`}>
      <div className="flex flex-wrap justify-between gap-2"><h2 className="text-base font-semibold">Order {o.code}{o.poNumber && `, their number ${o.poNumber}`}</h2><p className="text-base font-bold tabular-nums">{money(t.total, o.quote.currency)}</p></div>
      <ul className="space-y-2">{mine.map((i) => <li key={i.id}>{i.quantity} × {o.quote.lines[i.id].differs ? o.quote.lines[i.id].offered : i.productName} at {money(o.quote.lines[i.id].price!, o.quote.currency)}{i.seq && <SequenceView d={i.seq} name={`${o.code}-${i.id}`} />}</li>)}</ul>
      <p className="font-semibold">{o.status === 'placed' ? 'New. Please accept it' : ORDER_LABELS[o.status]}{o.promisedOn && `, promised for ${day(o.promisedOn)}`}</p>
      {o.problem && o.status === 'delivered' && <Notice kind={o.problemSettled ? 'info' : 'warn'}>{CONDITION_LABELS[o.condition as Condition]}. The lab says: {o.problem}{o.claim && <><br />They ask you to {REMEDY_LABELS[o.claim.wants].toLowerCase()}.{!o.problemSettled && ` ${o.problemReply ? '' : `Answer by ${day(o.claim.answerBy)}. `}Put it right by ${day(o.claim.fixBy)}.`}{o.claim.late && ' It was reported after the last day in your promise.'}</>}{o.problemReply && <><br />You answered: {o.claim?.plan && `${REMEDY_LABELS[o.claim.plan]} by ${day(o.claim.planOn)}. `}{o.problemReply}</>}{o.problemSettled && <><br />{o.claim?.outcome ? OUTCOME_LABELS[o.claim.outcome] : 'Settled'}.</>}</Notice>}
      <FileList files={o.files} open={(id) => marketApi.seller.file(token, id)} />
      {o.repeatOf > 0 && o.status === 'placed' && <p>The lab repeats an earlier order at the price you quoted, valid until {day(o.quote.validUntil)}.</p>}
      {messages}
      {!doing && <div className="flex flex-wrap gap-2">{actions.map(([id, label], n) => <button key={id} type="button" className={n ? secondaryClass : primaryClass} onClick={() => setDoing(id)}>{label}</button>)}</div>}
      {doing && (
        <form className="grid sm:grid-cols-2 gap-3 border-t border-slate-200 pt-3" onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.seller.order(token, o.id, { ...f, action: doing }), 'Saved. The lab was told.').then((ok) => ok && setDoing('')); }}>
          {['accept', 'delay'].includes(doing) && <Field label={doing === 'accept' ? 'You will deliver by' : 'New delivery day'} hint={doing === 'accept' ? 'Your on-time record uses this day.' : undefined}><input type="date" required min={today()} value={f.promisedOn} onChange={(e) => set({ promisedOn: e.target.value })} className={inputClass} /></Field>}
          {['decline', 'delay'].includes(doing) && <Field label="Reason"><input required value={f.reason} onChange={(e) => set({ reason: e.target.value })} className={inputClass} /></Field>}
          {doing === 'dispatch' && <><Field label="Courier or driver, and tracking" className="sm:col-span-2"><input value={f.tracking} onChange={(e) => set({ tracking: e.target.value })} className={inputClass} /></Field>
            {mine.map((i) => <fieldset key={i.id} className="sm:col-span-2 grid sm:grid-cols-2 gap-3"><legend className="font-semibold">{i.productName}</legend>
              <Field label={isCold(i) ? 'Batch number' : 'Batch number, if it has one'}><input required={isCold(i)} value={f.batches[i.id]?.lot ?? ''} onChange={(e) => batch(i.id, { lot: e.target.value })} className={inputClass} /></Field>
              <Field label="Expiry date on the label, if it has one"><input type="date" min={today()} value={f.batches[i.id]?.expires ?? ''} onChange={(e) => batch(i.id, { expires: e.target.value })} className={inputClass} /></Field></fieldset>)}
            {cold && <><Field label="How the cold items are packed"><input required value={f.coldMethod} onChange={(e) => set({ coldMethod: e.target.value })} placeholder="For example, foam box with 5 kg of dry ice" className={inputClass} /></Field><Field label="Temperature when packed (°C), if measured"><input type="number" step="any" min={-200} max={60} value={f.packedC} onChange={(e) => set({ packedC: e.target.value })} className={inputClass} /></Field></>}
            <FileField label={cold ? 'Photo of the box or temperature record, optional' : 'Delivery note or photo, optional'} hint="PDF or picture, up to 5 MB. The lab sees it." onPick={(record) => set({ record })} /></>}
          {doing === 'reply' && <><Field label="What will you do?"><select required value={f.plan} onChange={(e) => set({ plan: e.target.value as typeof f.plan })} className={inputClass}><option value="" disabled>Choose one</option>{Object.entries(REMEDY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="other">Something else, explained below</option></select></Field>{f.plan !== 'other' && <Field label="By which day?"><input type="date" required min={today()} value={f.planOn} onChange={(e) => set({ planOn: e.target.value })} className={inputClass} /></Field>}</>}
          {doing === 'reply' && <Field label="Your answer to the lab" className="sm:col-span-2"><textarea required rows={2} value={f.reply} onChange={(e) => set({ reply: e.target.value })} className={inputClass} /></Field>}
          <div className="flex gap-2 sm:col-span-2"><button type="submit" disabled={busy} className={primaryClass}>Save and tell the lab</button><button type="button" className={secondaryClass} onClick={() => setDoing('')}>Back</button></div>
        </form>
      )}
    </article>
  );
}

// ------------------------------------------------------------ the distributor's own page

export function PartnerPage({ token }: { token: string }) {
  const { view, load, waiting } = useOpen(useCallback(() => marketApi.partner.open(token), [token]));
  const [tab, setTab] = useState<'requests' | 'prices' | 'company'>('requests');
  return (
    <Page>
      {waiting}
      {view && (
        <>
          <div className="text-sm"><h1 className="font-display text-2xl font-bold">{view.partner.name}</h1><p className="text-slate-700">What labs see about you:</p><SellerRecord s={view.score} /></div>
          {view.partner.status !== 'approved' && <Notice kind="warn">{view.partner.status === 'paused' ? 'You are paused and get no new requests. Contact us to start again.' : 'We are checking your brands. You get requests once we approve you.'}</Notice>}
          {view.partner.status === 'approved' && <PlanLine plan={view.plan} />}
          {!view.promise.current && <PromiseNeeded view={view} token={token} reload={load} />}
          {view.brands.filter((b) => b.soon && !view.brands.some((x) => x.brand === b.brand && !x.checkedOn)).map((b) => <Notice key={b.id} kind="warn">{b.live ? `Your ${b.brand} authorisation ends on ${day(b.expiresOn)}.` : `Your ${b.brand} authorisation ended on ${day(b.expiresOn)}, so labs no longer see it.`} Add the new letter under Company and brands.</Notice>)}
          <div className="flex flex-wrap border-b border-slate-200" role="group" aria-label="Sections">
            {([['requests', 'Requests and orders'], ['prices', 'Price list'], ['company', 'Company and brands']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={`min-h-12 px-3 text-sm font-semibold border-b-2 ${tab === id ? 'border-emerald-700' : 'border-transparent text-slate-600'}`}>{label}</button>)}
          </div>
          {tab === 'requests' && <PartnerRequests view={view} />}
          {tab === 'prices' && <PriceList view={view} token={token} reload={load} />}
          {tab === 'company' && <Company view={view} token={token} reload={load} />}
        </>
      )}
    </Page>
  );
}

/** What they pay, and what it brought them. */
function PlanLine({ plan }: { plan: PortalView['plan'] }) {
  const sold = plan.won > 0 ? `You delivered ${count(plan.won, 'order')} from here${plan.soldUsd ? `, worth about ${money(plan.soldUsd, 'USD')}` : ''}. ` : '';
  if (plan.state === 'ended') return <Notice kind="warn">{sold}Your plan ended on {day(plan.until)}, so you get no new requests. Contact us to continue for ${plan.feeUsd} a month. Orders you already have go on.</Notice>;
  if (plan.state === 'notice') return <Notice kind="info">{sold}You use HelixPool free{plan.until ? ` until ${day(plan.until)}` : ' for 30 more days'}. After that, it is ${plan.feeUsd} a month if you want to continue.</Notice>;
  if (plan.state === 'paid') return <p className="text-sm text-slate-700">{sold}Your plan runs until {day(plan.until)}.</p>;
  return <p className="text-sm text-slate-700">{sold}{plan.feeUsd ? `HelixPool is free for you until you have delivered ${count(plan.won + plan.left, 'order')}.` : 'HelixPool is free for you.'}</p>;
}

function PromiseNeeded({ view, token, reload }: { view: PortalView; token: string; reload: () => Promise<void> }) {
  const [f, setF] = useState({ promiseOk: false, promiseBy: view.partner.contactName });
  const { busy, run, messages } = useAction(reload);
  return (
    <form className={`${cardClass} space-y-3 border-amber-500`} onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.partner.promise(token, f), 'Thank you. Labs now see it.'); }}>
      <div><h2 className="font-semibold">Your promise on faulty goods</h2><p className="text-sm text-slate-600">{view.promise.agreed ? 'Our wording has changed. Orders you already have keep the old words.' : 'Labs trust sellers that answer for faulty goods. You need this before you can quote.'}</p></div>
      <PromiseForm text={view.promise.text} ok={f.promiseOk} by={f.promiseBy} onChange={(patch) => setF({ ...f, ...patch })} />
      {messages}<button type="submit" disabled={busy} className={primaryClass}>Accept the promise</button>
    </form>
  );
}

function PartnerRequests({ view }: { view: PortalView }) {
  const word = (r: PortalView['requests'][number]) => {
    const o = r.orders[0];
    if (o) return o.status === 'placed' ? 'New order, please accept it' : o.problem && o.status === 'delivered' && !o.problemSettled ? 'The lab reported a problem' : ORDER_LABELS[o.status];
    if (r.status === 'quoted') return 'You quoted';
    if (r.status === 'declined') return 'You declined';
    return r.open ? `Please answer by ${day(r.replyBy)}` : 'Closed';
  };
  const orders = view.requests.flatMap((r) => r.orders.map((o) => ({ r, o })));
  const save = () => {
    const rows = [['Order', 'Lab order number', 'Lab', 'City', 'Contact', 'Phone', 'Items', 'Total', 'Currency', 'Status', 'Ordered', 'Promised', 'Delivered', 'Condition'],
      ...orders.map(({ r, o }) => [o.code, o.poNumber, r.contact.institution, r.city, r.contact.name, r.contact.phone, r.items.filter((i) => o.itemIds.includes(i.id)).map((i) => `${i.quantity} x ${i.productName} ${i.sku}`.trim()).join('; '),
        totals(o.quote, r.items, o.itemIds).total, o.quote.currency, ORDER_LABELS[o.status], o.createdAt.slice(0, 10), o.promisedOn, o.deliveredOn, o.condition])];
    download(`orders-${today()}.csv`, new Blob([`\uFEFF${rows.map((r) => r.map(csvSafeCell).join(',')).join('\r\n')}`], { type: 'text/csv' }));
  };
  if (view.requests.length === 0) return <p>No requests yet. We email you when a lab needs one of your brands.</p>;
  return (
    <div className="space-y-3">
      <ul className="border-t border-slate-200">
        {view.requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 border-b border-slate-200 text-sm">
            <div className="min-w-0"><p className="font-semibold">{r.contact.institution}, {r.city}</p><p className="text-slate-700">{r.code}: {r.items.map((i) => `${i.quantity} × ${i.productName}`).join(', ')}</p><p>{word(r)}</p></div>
            <a href={`#/quote/${r.token}`} className={secondaryClass}>Open</a>
          </li>
        ))}
      </ul>
      {orders.length > 0 && <button type="button" className={secondaryClass} onClick={save}>Download orders for your own system (CSV)</button>}
    </div>
  );
}

function PriceList({ view, token, reload }: { view: PortalView; token: string; reload: () => Promise<void> }) {
  const [text, setText] = useState('');
  const [currency, setCurrency] = useState<string>('USD');
  const { busy, run, messages } = useAction(reload);
  const [saved, setSaved] = useState('');
  return (
    <form className={`${cardClass} space-y-4`} onSubmit={(e) => { e.preventDefault(); setSaved(''); void run(async () => { const r = await marketApi.partner.prices(token, text.split(/\r?\n/).filter((l) => l.trim()).map(split), currency); setText(''); setSaved(`Saved ${count(r.saved, 'product')}.${r.skipped ? ` Left out ${count(r.skipped, 'row')} without a product or price.` : ''}`); }); }}>
      <p>{view.priceCount ? `${count(view.priceCount, 'product')} on your list, from ${day(view.pricesFrom)}. A new list replaces it.` : 'Labs can find your products by name or catalogue number once your list is here.'} Prices are a guide. Your quote decides.</p>
      <Field label="Copy the rows from your spreadsheet, with the column names" hint="It needs Product and Price. Brand, Catalogue number, Pack size and Storage help labs find you."><textarea required rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Product\tBrand\tCatalogue number\tPack size\tPrice'} className={inputClass} /></Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Or choose a CSV file"><input type="file" accept=".csv,.txt" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then(setText); }} className="min-h-11 text-sm" /></Field>
        <Field label="Currency"><select value={currency} onChange={(e) => setCurrency(e.target.value)} className={inputClass}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
      </div>
      {messages}{saved && <Notice kind="good">{saved}</Notice>}
      <button type="submit" disabled={busy} className={primaryClass}>Save the price list</button>
    </form>
  );
}

function Details({ f, set, name }: { f: DetailsForm; set: (patch: Partial<DetailsForm>) => void; name?: boolean }) {
  const text = (key: 'name' | 'contactName' | 'email' | 'phone' | 'city' | 'website' | 'about', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <Field label={label}><input value={f[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} {...props} /></Field>;
  return (
    <>
      <div className="grid sm:grid-cols-2 gap-4">
        {name && text('name', 'Registered company name', { required: true, autoComplete: 'organization' })}
        {text('contactName', 'Contact person', { required: true, autoComplete: 'name' })}
        {text('email', 'Email for requests and orders', { required: true, type: 'email', autoComplete: 'email' })}
        {text('phone', 'WhatsApp or phone', { required: true, type: 'tel', autoComplete: 'tel' })}
        {text('city', 'City', { required: true })}
        {text('website', 'Website', { type: 'url', placeholder: 'https://' })}
        {text('about', 'What you sell, in one line')}
      </div>
      <fieldset><legend className="text-sm font-medium">Where you deliver</legend><div className="flex flex-wrap gap-x-6">{COUNTRIES.map((c) => <label key={c} className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={f.countries.includes(c)} onChange={(e) => set({ countries: e.target.checked ? [...f.countries, c] : f.countries.filter((x) => x !== c) })} className={check} />{c}</label>)}</div></fieldset>
      <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={f.generalSupplies} onChange={(e) => set({ generalSupplies: e.target.checked })} className={check} />We also sell general lab supplies, such as gloves, tubes and tips</label>
    </>
  );
}
interface DetailsForm { name: string; contactName: string; email: string; phone: string; city: string; website: string; about: string; countries: string[]; generalSupplies: boolean }

function Company({ view, token, reload }: { view: PortalView; token: string; reload: () => Promise<void> }) {
  const [f, setF] = useState<DetailsForm>(view.partner);
  const none = { brand: '', proof: '', expiresOn: '', letter: null as FilePick };
  const [b, setB] = useState(none);
  const [n, setN] = useState(0); // a new key empties the file box
  const { busy, run, messages } = useAction(reload);
  return (
    <div className="space-y-5">
      {messages}
      <section className={`${cardClass} space-y-3 text-sm`}>
        <h2 className="text-base font-semibold">Brands you may sell</h2>
        <ul>{view.brands.map((x) => <li key={x.id} className="py-1 break-words"><strong>{x.brand}</strong>: {x.checkedOn ? `checked ${day(x.checkedOn)}` : 'we are checking the proof'}{x.expiresOn && `, ${x.expiresOn < today() ? 'ended' : 'valid until'} ${day(x.expiresOn)}`}. {x.proof} {x.fileId > 0 && <FileButton label="Open the letter" open={() => marketApi.partner.file(token, x.fileId)} />}</li>)}</ul>
        <form className="grid sm:grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.partner.brand(token, b), 'Thank you. We check it before labs see it.').then((ok) => { if (ok) { setB(none); setN(n + 1); } }); }}>
          <p className="sm:col-span-2">Add a brand, or renew one. A letter that still counts stays in use until we check the new one.</p>
          <Field label="Brand"><input required value={b.brand} onChange={(e) => setB({ ...b, brand: e.target.value })} className={inputClass} /></Field>
          <Field label="Proof" hint="A link to the maker’s distributor page, or the date and signer of your letter."><input required value={b.proof} onChange={(e) => setB({ ...b, proof: e.target.value })} className={inputClass} /></Field>
          <Field label="Authorised until" hint="Leave it empty if the letter has no end date."><input type="date" min={today()} value={b.expiresOn} onChange={(e) => setB({ ...b, expiresOn: e.target.value })} className={inputClass} /></Field>
          <FileField key={n} label="The letter or certificate, optional" hint="PDF or picture, up to 5 MB. Signed-in labs can open it." onPick={(letter) => setB((old) => ({ ...old, letter }))} />
          <div><button type="submit" disabled={busy} className={secondaryClass}>Send it for checking</button></div>
        </form>
      </section>
      <Approvals
        view={view.approvals} side="seller"
        onApply={(body) => marketApi.partner.apply(token, body)}
        onFile={(id) => marketApi.partner.file(token, id)}
        onDone={reload}
      />
      {view.promise.agreed && view.promise.current && <section className={`${cardClass} space-y-3 text-sm`}><h2 className="text-base font-semibold">Your promise on faulty goods</h2><p>Accepted by {view.promise.agreed.by}, {day(view.promise.agreed.at)}.</p><PromiseText text={view.promise.agreed.text} /></section>}
      <form className={`${cardClass} space-y-4`} onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.partner.save(token, { ...f }), 'Saved.'); }}>
        <h2 className="font-semibold">Company details</h2>
        <Details f={f} set={(patch) => setF({ ...f, ...patch })} />
        <button type="submit" disabled={busy} className={primaryClass}>Save</button>
      </form>
    </div>
  );
}

function AskForLink() {
  const [email, setEmail] = useState('');
  const { busy, run, messages } = useAction();
  return (
    <form className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.partner.link(email), 'If we know that address, your private link is on its way.'); }}>
      <h2 className="font-semibold">Already with us? Get your private link again</h2>
      {messages}
      <div className="flex flex-wrap items-end gap-2"><Field label="Email we send requests to" className="flex-1 min-w-56"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} /></Field><button type="submit" disabled={busy} className={secondaryClass}>Email me the link</button></div>
    </form>
  );
}

export function JoinPage() {
  const [f, setF] = useState<DetailsForm>({ name: '', contactName: '', email: '', phone: '', city: '', website: '', about: '', countries: ['Uganda'], generalSupplies: false });
  const [brands, setBrands] = useState([{ brand: '', proof: '', expiresOn: '' }]);
  const [promise, setPromise] = useState({ promiseOk: false, promiseBy: '' });
  const [terms, setTerms] = useState<Terms | null>(null);
  useEffect(() => { void marketApi.terms().then(setTerms, () => undefined); }, []);
  const [agree, setAgree] = useState(false);
  const [sent, setSent] = useState(false);
  const { busy, run, messages } = useAction();
  if (sent) return <Page><h1 className="font-display text-2xl font-bold">Thank you, {f.name}</h1><p>We emailed your private page to {f.email}. Add your authorisation letters and price list there. We check the proof for each brand, then call you.</p></Page>;
  return (
    <Page>
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-bold">Get requests from labs that are ready to buy</h1>
        <p>Labs send one clear list with brand, catalogue number, pack size and use. You answer from a link in the email, in about two minutes. Labs pay you directly, and we take no share of the sale.</p>
      </div>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void run(() => marketApi.partner.join({ ...f, ...promise, brands, agree })).then((ok) => ok && setSent(true)); }}>
        <section className={`${cardClass} space-y-4`}><h2 className="font-semibold">Your company</h2><Details name f={f} set={(patch) => setF({ ...f, ...patch })} /></section>
        <section className={`${cardClass} space-y-4`}>
          <div><h2 className="font-semibold">Brands you are authorised to sell</h2><p className="text-sm text-slate-600">For each one, a link to the maker’s distributor page, or the date and signer of your letter. Labs see the proof.</p></div>
          {brands.map((b, n) => (
            <div key={n} className="grid sm:grid-cols-3 gap-3">
              <Field label="Brand"><input required={!f.generalSupplies} value={b.brand} onChange={(e) => setBrands(brands.map((x, i) => (i === n ? { ...x, brand: e.target.value } : x)))} className={inputClass} /></Field>
              <Field label="Proof"><input required={b.brand !== ''} value={b.proof} onChange={(e) => setBrands(brands.map((x, i) => (i === n ? { ...x, proof: e.target.value } : x)))} className={inputClass} /></Field>
              <Field label="Authorised until, if it ends"><input type="date" min={today()} value={b.expiresOn} onChange={(e) => setBrands(brands.map((x, i) => (i === n ? { ...x, expiresOn: e.target.value } : x)))} className={inputClass} /></Field>
            </div>
          ))}
          <button type="button" className={secondaryClass} onClick={() => setBrands([...brands, { brand: '', proof: '', expiresOn: '' }])}>Add another brand</button>
        </section>
        <section className={`${cardClass} space-y-3 text-sm`}>
          <h2 className="text-base font-semibold">Terms for distributors</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>Sell only genuine goods that you may sell in that country, with the permits they need.</li>
            <li>Keep the price and terms you quote until the day you name.</li>
            <li>Use a lab’s contact details only for its requests and orders.</li>
            <li>We publish how fast you answer, how often you deliver on time and cold, and how you settle problems. You cannot pay to change it or to be listed higher.</li>
            <li>{terms?.partnerFeeUsd ? `Joining is free, and so are your first ${terms.freeOrders} delivered orders. After that, the plan is $${terms.partnerFeeUsd} a month if you want to continue. We tell you 30 days before.` : `Joining is free. If we start a monthly plan, it begins only after you have delivered ${terms?.freeOrders ?? 3} orders won here, and we tell you 30 days before.`} It is a flat fee, never a share of sales.</li>
            <li>Supply material that can harm people, animals or crops, such as living and genetic material, controlled chemicals or radioactive material, only once we have seen your own licence for it. You send it from your portal, under Approvals, and we only put such a request to sellers who hold one. You still check every buyer as your own rules require.</li>
            <li>We may pause a company whose proof ends or that leaves problems unsettled.</li>
          </ul>
          <label className="flex items-center gap-3 min-h-11"><input type="checkbox" required checked={agree} onChange={(e) => setAgree(e.target.checked)} className={check} />We accept these terms, and I may agree to them for the company</label>
        </section>
        {terms && <section className={`${cardClass} space-y-3`}><div><h2 className="font-semibold">Your promise on faulty goods</h2><p className="text-sm text-slate-600">Labs see that you accepted it, and it is saved with every order.</p></div><PromiseForm text={terms.promise} ok={promise.promiseOk} by={promise.promiseBy} onChange={(patch) => setPromise({ ...promise, ...patch })} /></section>}
        {messages}
        <button type="submit" disabled={busy || !terms} className={primaryClass}>{busy ? 'Sending...' : 'Ask to join'}</button>
      </form>
      <AskForLink />
    </Page>
  );
}
