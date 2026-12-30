import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, Upload } from 'lucide-react';
import type { BasketEstimate } from '../../lib/basket';
import { parseList } from '../../lib/parseList';
import { nameFor, seqProblems, takeSequences } from '../../lib/sequence';
import { detailsOf } from '../../services/marketApi';
import { KindPicker, lifted, SequenceForm } from '../SequenceForm';
import { closingTime, count, matchesSearch, timeLeft, usd } from '../../lib/poolFormatting';
import { HAZARD_LABELS, HAZARDS, TEMPERATURE_LABELS, TEMPERATURES } from '../../lib/poolingEngine';
import { readFile } from '../../lib/receiptUpload';
import { END_USE_LABELS, END_USES } from '../../lib/ugandaPermits';
import { apiService, type AuthUserDto, type DraftLine, type PoolListing, type SupplierListing } from '../../services/apiService';
import { CostLines } from '../CostLines';
import { cardClass, Field, inputClass, Notice, primaryClass, quietClass, secondaryClass, useAction } from '../ui';

let nextKey = 0;
export const emptyLine = (patch: Partial<DraftLine> = {}): DraftLine => ({
  key: `${Date.now()}-${(nextKey += 1)}`, supplierName: '', productName: '', sku: '', quantity: '1', unitPriceUsd: '', unitWeightG: '',
  dims: { l: '', w: '', h: '' }, temperature: 'unknown', hazard: 'unknown', endUse: 'unknown', note: '', ...patch,
});

// The basket survives a refresh or a lost connection. It holds products only, no personal details.
// Sequences are taken out of it at sign-out.
export const SAVED = 'helixpool-basket';
function savedLines(): DraftLine[] {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '[]') as DraftLine[];
    return Array.isArray(saved) ? saved.filter((l) => typeof l?.productName === 'string').map((l) => emptyLine(l)) : [];
  } catch {
    return [];
  }
}

export function OrderView({ listing, incoming, user, onSignIn, onOrdered, onUser }: {
  /** Items sent over from a quote request. */
  incoming: DraftLine[]; listing: PoolListing; user: AuthUserDto | null; onSignIn: () => void; onOrdered: () => void; onUser: (user: AuthUserDto) => void;
}) {
  const { config } = listing;
  const [lines, setLines] = useState<DraftLine[]>(savedLines);
  const [estimate, setEstimate] = useState<BasketEstimate | null>(null);
  const [city, setCity] = useState('');
  const [limit, setLimit] = useState('');
  const { busy, run, messages } = useAction();
  const basket = useRef<HTMLDivElement>(null);
  const names = useMemo(() => listing.suppliers.map((s) => s.name), [listing]);

  useEffect(() => { try { localStorage.setItem(SAVED, JSON.stringify(lines)); } catch { /* still works, just not remembered */ } }, [lines]);
  useEffect(() => {
    if (!user) return;
    setCity((c) => c || user.deliveryCity);
    setLimit((l) => l || (user.maxFreightUsd === null ? '' : String(user.maxFreightUsd)));
  }, [user]);

  useEffect(() => { if (incoming.length) setLines((old) => [...old, ...incoming.filter((l) => !old.some((o) => o.key === l.key))]); }, [incoming]);

  const ready = lines.filter((l) => l.productName.trim());
  const question = JSON.stringify(ready.map(({ key: _key, note: _note, ...rest }) => { const seq = detailsOf({ ...rest, note: '' }); return { ...rest, seq: seq && { ...seq, seqs: [] } }; }));
  useEffect(() => {
    if (question === '[]') { setEstimate(null); return; }
    let current = true;
    const timer = setTimeout(() => {
      apiService.pools.estimate(JSON.parse(question) as DraftLine[], user?.withholdingExempt ?? false)
        .then((r) => current && setEstimate(r), () => current && setEstimate(null)); // a half-typed number: the price returns once it is valid
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [question, user?.withholdingExempt]);

  const add = (more: DraftLine[]) => {
    setLines((old) => [...old, ...more]);
    requestAnimationFrame(() => basket.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const change = (key: string, patch: Partial<DraftLine>) => setLines((old) => old.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const infoFor = (line: DraftLine) => estimate?.lines[ready.indexOf(line)];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) { onSignIn(); return; }
    void run(async () => {
      await apiService.pools.order({ lines: ready.map((l) => ({ ...l, seq: detailsOf(l) })), deliveryCity: city, maxFreightUsd: limit });
      setLines([]);
      const { user: fresh } = await apiService.auth.me();
      if (fresh) onUser(fresh);
      onOrdered();
    });
  };
  const open = lines.filter((l) => { const seq = detailsOf(l); return seq && seqProblems(seq).length > 0; }).length;
  const uses = new Set(lines.map((l) => l.endUse));

  return (
    <div className="space-y-6">
      <div className="space-y-2 max-w-3xl">
        <h1 className="font-display text-2xl sm:text-3xl font-bold">Weekly pool: order one item, share the shipping</h1>
        <p className="text-slate-700">
          Each supplier has one shared order that closes every {listing.cycleDays} days, however few items are in it. You pay your
          share of one transport charge, and a {usd(config.serviceFeeUsd)} HelixPool fee per supplier order.{' '}
          {config.buyingModel === 'distributor' ? 'We clear customs for you, and taxes are in the price.' : 'You clear customs under your own TIN, and we show you the taxes first.'}
        </p>
        <p className="text-slate-700">Adding items costs nothing. You get a final price to accept or decline before you pay.</p>
      </div>

      <AddItems listing={listing} names={names} signedIn={user !== null} onAdd={add} />

      <div ref={basket} className="scroll-mt-4">
        {lines.length > 0 && (
          <form onSubmit={submit} className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 className="font-display text-xl font-bold">Your basket, {count(lines.length, 'item')}</h2>
              <Field label="What are these for? Customs will ask." className="w-full sm:w-72">
                <select
                  required
                  value={uses.size === 1 ? lines[0].endUse : 'mixed'}
                  onChange={(e) => setLines((old) => old.map((l) => ({ ...l, endUse: e.target.value })))}
                  className={inputClass}
                >
                  {uses.size > 1 && <option value="mixed" disabled>Different for each item</option>}
                  {END_USES.map((u) => <option key={u} value={u}>{END_USE_LABELS[u]}</option>)}
                </select>
              </Field>
            </div>

            <ul className="space-y-3">
              {lines.map((line) => (
                <LineCard key={line.key} line={line} info={infoFor(line)} onChange={(patch) => change(line.key, patch)} onRemove={() => setLines((old) => old.filter((l) => l.key !== line.key))} />
              ))}
            </ul>
            <datalist id="suppliers">{names.map((n) => <option key={n} value={n} />)}</datalist>

            {estimate && estimate.groups.length > 0 && (
              <div className="space-y-3">
                <h2 className="font-display text-lg font-bold">What it would cost</h2>
                <div className="grid md:grid-cols-2 gap-4">
                  {estimate.groups.map((g) => (
                    <section key={g.supplierName} className={`${cardClass} space-y-3`}>
                      <div>
                        <h3 className="font-semibold">{g.supplierName}</h3>
                        <p className="text-sm text-slate-600">
                          {g.closesAt ? `Closes ${closingTime(g.closesAt)}, ${timeLeft(g.closesAt)}` : g.known ? 'Opens when you order' : 'New to us. We check the supplier before you pay anything.'}
                        </p>
                      </div>
                      {g.missingPrices > 0 && <p className="text-sm text-amber-900">{count(g.missingPrices, 'item')} without a price. We ask the supplier, and goods and taxes will rise.</p>}
                      <CostLines cost={g.now} high={g.alone} model={config.buyingModel} rate={config.ugxPerUsd} unpriced={g.missingPrices} />
                    </section>
                  ))}
                </div>
                <p className="text-sm text-slate-600">
                  {estimate.groups.some((g) => g.alone.totalUsd - g.now.totalUsd > 0.005) && 'The higher figure is if no other lab joins. '}Clearing and handling charges are added in your final quote.
                  {config.ugxPerUsd && config.ugxRateDate && ` Shillings at ${config.ugxPerUsd.toLocaleString('en-GB')} per dollar, ${config.ugxRateDate}.`}
                </p>
              </div>
            )}

            <div className={`${cardClass} space-y-4`}>
              <div className="grid sm:grid-cols-2 gap-4">
                <Field label="Delivery city"><input required value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" className={inputClass} /></Field>
                <Field label="Most you will pay for transport, per supplier (USD)" hint="Optional. If your share would be higher, your order waits for next week.">
                  <input type="number" min={1} step="any" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} className={inputClass} />
                </Field>
              </div>
              {messages}
              <button type="submit" disabled={busy || open > 0} className={`${primaryClass} w-full sm:w-auto`}>{busy ? 'Sending...' : user ? 'Add to this week’s order' : 'Sign in and add to this week’s order'}</button>
              {open > 0 && <p className="text-sm text-slate-700">Fill in the missing sequence details above first.</p>}
              <p className="text-sm text-slate-600">You can still change or remove items until the order closes.</p>
            </div>
          </form>
        )}
      </div>

      <Suppliers suppliers={listing.suppliers} onOrder={(name) => add([emptyLine({ supplierName: name })])} />
    </div>
  );
}

function AddItems({ listing, names, signedIn, onAdd }: { listing: PoolListing; names: string[]; signedIn: boolean; onAdd: (lines: DraftLine[]) => void }) {
  const [text, setText] = useState('');
  const { busy, run, messages, setError } = useAction();
  const fromText = (raw: string) => {
    const { rest, found } = takeSequences(raw);
    return [
      ...parseList(rest, names).map((l) => { const d = emptyLine({ productName: l.productName, sku: l.sku, quantity: String(l.quantity), unitPriceUsd: l.unitPriceUsd, supplierName: l.supplierName }); return { ...d, ...lifted(d) }; }),
      ...found.map((seq) => emptyLine({ productName: nameFor(seq.kind), seq })),
    ];
  };

  const readChosen = async (file: File) => {
    if (/\.(csv|txt)$/i.test(file.name)) {
      const found = fromText(await file.text());
      if (found.length === 0) throw new Error('We found no items in that file. Paste the list instead.');
      onAdd(found);
      return;
    }
    if (!signedIn) throw new Error('Sign in first to read a quotation or spreadsheet. Or paste the list here.');
    const { items } = await apiService.pools.readFile({ name: file.name, dataBase64: (await readFile(file)).contentBase64 });
    const found = items.map((i) => emptyLine({
      productName: String(i.description ?? ''), sku: String(i.supplier_sku ?? ''), quantity: String(i.quantity ?? 1),
      unitPriceUsd: i.unit_price_usd === null ? '' : String(i.unit_price_usd), supplierName: i.supplier === 'unknown' ? '' : String(i.supplier ?? ''),
      temperature: String(i.temperature_regime ?? 'unknown'),
    }));
    if (found.length === 0) throw new Error('We found no items in that file. Paste the list instead.');
    onAdd(found);
  };

  return (
    <section className={`${cardClass} space-y-3`}>
      <Field label="Paste items to import, one per line" hint={'For example: 2 x Taq polymerase 500 U (M0273S) $68 from NEB'}>
        <textarea rows={3} value={text} onChange={(e) => { setText(e.target.value); setError(''); }} className={inputClass} />
      </Field>
      {messages}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button" className={primaryClass}
          onClick={() => {
            const found = fromText(text);
            if (found.length === 0) { setError('Type or paste at least one item.'); return; }
            onAdd(found);
            setText('');
          }}
        >Add to basket</button>
        <button type="button" className={secondaryClass} onClick={() => onAdd([emptyLine()])}>Fill in one item</button>
        <label className={`${secondaryClass} cursor-pointer focus-within:ring-2 focus-within:ring-emerald-700`}>
          <Upload className="size-4" aria-hidden />
          {busy ? 'Reading...' : 'Upload a file'}
          <input
            type="file" disabled={busy} className="sr-only" accept={listing.canReadFiles ? '.csv,.txt,.pdf,.xlsx' : '.csv,.txt'}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void run(() => readChosen(file));
            }}
          />
        </label>
        <span className="text-sm text-slate-600">{listing.canReadFiles ? 'Quotation (PDF), Excel, CSV or text' : 'CSV or text'}</span>
      </div>
    </section>
  );
}

function LineCard({ line, info, onChange, onRemove }: {
  line: DraftLine; info?: BasketEstimate['lines'][number]; onChange: (patch: Partial<DraftLine>) => void; onRemove: () => void;
}) {
  const input = (key: 'sku' | 'quantity' | 'unitPriceUsd' | 'unitWeightG' | 'note', props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={line[key]} onChange={(e) => onChange({ [key]: e.target.value })} className={inputClass} {...props} />
  );
  const required = info?.permits.filter((p) => p.level === 'required') ?? [];
  const carry = info?.permits.filter((p) => p.level === 'carry') ?? [];
  const seq = detailsOf(line);
  const missing = seq ? seqProblems(seq) : [];
  const waiting = info?.packageLabel === 'Waiting for a storage check';
  return (
    <li className={`${cardClass} space-y-3`}>
      <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
        <Field label="Product, with pack size" className="col-span-2 sm:col-span-5"><input required value={line.productName} onChange={(e) => onChange({ productName: e.target.value })} onBlur={() => { const moved = lifted(line); if (moved) onChange(moved); }} className={inputClass} /></Field>
        <Field label="Supplier" className="col-span-2 sm:col-span-3">
          <input required list="suppliers" value={line.supplierName} onChange={(e) => onChange({ supplierName: e.target.value })} className={inputClass} />
        </Field>
        <Field label={seq ? 'How many sets' : 'Quantity'} className="sm:col-span-2">{input('quantity', { type: 'number', min: 1, step: 1, required: true, inputMode: 'numeric' })}</Field>
        <Field label={seq ? 'Price per set (USD)' : 'Price each (USD)'} className="sm:col-span-2">{input('unitPriceUsd', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', placeholder: 'If known' })}</Field>
      </div>

      {seq && <KindPicker value={seq} guessed={line.seq === undefined} onChange={(d) => onChange({ seq: d })} />}
      {seq && <SequenceForm pool value={seq} onChange={(d) => onChange({ seq: d })} />}
      {missing.length > 0 && <p className="text-sm text-amber-900">Still needed: {missing.join('; ')}.</p>}
      {info && !info.supplierOpen && <Notice kind="warn">We are not ordering from {info.supplierName} yet. Contact us and we will add your vote for it.</Notice>}
      {info && (
        <div className="text-sm text-slate-700 space-y-1">
          <p>{waiting ? 'We will check how this must be stored and shipped.' : `Travels in: ${info.packageLabel}. Our team checks this before you pay.`}{info.supplierId !== null && info.supplierName !== line.supplierName.trim() && ` Supplier: ${info.supplierName}.`}</p>
          {info.taxNote && <p>{info.taxNote}</p>}
          {required.map((p) => (
            <details key={p.id} className="rounded-lg bg-amber-50 border border-amber-300 px-3 text-amber-950">
              <summary className="min-h-11 flex items-center cursor-pointer font-semibold">{p.confirmed ? 'Permit needed' : 'Permit likely needed'}: {p.title}</summary>
              <div className="pb-3 space-y-1"><p>{p.why} {p.todo}</p><p><a href={p.website} target="_blank" rel="noreferrer" className="min-h-11 inline-flex items-center underline underline-offset-4">{p.authority}</a></p></div>
            </details>
          ))}
          {carry.map((p) => <p key={p.id}>Have ready: {p.title.toLowerCase()}. {p.todo}</p>)}
        </div>
      )}

      <div className="flex items-start justify-between gap-3">
        <details className="flex-1 text-sm">
          <summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Catalogue number, storage, sequences and more</summary>
          <div className="grid sm:grid-cols-2 gap-3 pt-2">
            <Field label="Catalogue number">{input('sku')}</Field>
            <Field label="What it is for">
              <select value={line.endUse} onChange={(e) => onChange({ endUse: e.target.value })} className={inputClass}>{END_USES.map((u) => <option key={u} value={u}>{END_USE_LABELS[u]}</option>)}</select>
            </Field>
            <Field label="Storage">
              <select value={line.temperature} onChange={(e) => onChange({ temperature: e.target.value })} className={inputClass}>{TEMPERATURES.map((t) => <option key={t} value={t}>{TEMPERATURE_LABELS[t]}</option>)}</select>
            </Field>
            <Field label="Hazard">
              <select value={line.hazard} onChange={(e) => onChange({ hazard: e.target.value })} className={inputClass}>{HAZARDS.map((h) => <option key={h} value={h}>{HAZARD_LABELS[h]}</option>)}</select>
            </Field>
            <Field label="Weight of one, packed (grams)" hint={info ? `If empty we use ${info.unitWeightG} g.` : undefined}>{input('unitWeightG', { type: 'number', min: 1, inputMode: 'numeric' })}</Field>
            <fieldset>
              <legend className="font-medium text-slate-800 mb-1">Box size in cm, if bulky</legend>
              <div className="flex gap-2">
                {([['l', 'Length'], ['w', 'Width'], ['h', 'Height']] as const).map(([side, label]) => (
                  <input key={side} type="number" min={0.1} step="any" inputMode="decimal" aria-label={label} placeholder={label} value={line.dims[side]} onChange={(e) => onChange({ dims: { ...line.dims, [side]: e.target.value } })} className={inputClass} />
                ))}
              </div>
            </fieldset>
            <Field label="Note for our team" className="sm:col-span-2">{input('note')}</Field>
            {!seq && <KindPicker value={null} guessed={false} onChange={(d) => onChange({ seq: d })} />}
          </div>
        </details>
        <button type="button" onClick={onRemove} aria-label={`Remove ${line.productName || 'this item'}`} className="size-11 inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-red-800 hover:bg-red-50"><Trash2 className="size-5" /></button>
      </div>
    </li>
  );
}

const SHORT_LIST = 8;
function Suppliers({ suppliers, onOrder }: { suppliers: SupplierListing[]; onOrder: (name: string) => void }) {
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const taking = suppliers.filter((s) => s.takingOrders);
  const found = taking
    .filter((s) => matchesSearch(query, s.name, s.country, s.category, s.sells))
    .sort((a, b) => (b.pool?.itemCount ?? 0) - (a.pool?.itemCount ?? 0) || a.name.localeCompare(b.name));
  const shown = all || query.trim() ? found : found.slice(0, SHORT_LIST);
  return (
    <section className="space-y-3" aria-labelledby="supplier-list">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="supplier-list" className="font-display text-xl font-bold">This week’s orders</h2>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search suppliers" placeholder="Search supplier or product type" className={`${inputClass} sm:max-w-xs`} />
      </div>
      {found.length === 0 && <p className="text-sm text-slate-700">No listed supplier matches. You can still type any supplier in your basket.</p>}
      <ul className="border-t border-slate-200">
        {shown.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-4 py-3 border-b border-slate-200">
            <div className="min-w-0">
              <h3 className="font-semibold">{s.name} <span className="font-normal text-slate-600">{s.country}</span></h3>
              <p className="text-sm text-slate-600">{s.sells}</p>
              {s.pool && <p className="text-sm text-slate-800">{s.pool.itemCount > 0 ? `${count(s.pool.itemCount, 'item')} from ${count(s.pool.labCount, 'lab')}. ` : 'No orders yet. '}Closes {closingTime(s.pool.closesAt)}.</p>}
            </div>
            <button type="button" aria-label={`Order from ${s.name}`} onClick={() => onOrder(s.name)} className={`${secondaryClass} shrink-0`}>Order</button>
          </li>
        ))}
      </ul>
      {shown.length < found.length && <button type="button" onClick={() => setAll(true)} className={quietClass}>Show all {found.length} suppliers</button>}
    </section>
  );
}
