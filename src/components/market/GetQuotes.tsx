import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Trash2, Upload } from 'lucide-react';
import { addDays, COUNTRIES, requestText, today, type RequestItem } from '../../lib/market';
import type { MarketPlan, PriceHit } from '../../lib/marketService';
import { APPROVALS, type ApprovalKind } from '../../lib/controlled';
import { parseList } from '../../lib/parseList';
import { blankDetails, detectKind, nameFor, seqProblems, takeSequences, type SeqKind } from '../../lib/sequence';
import { KindPicker, lifted, SequenceForm } from '../SequenceForm';
import { closingTime, count, day } from '../../lib/poolFormatting';
import { TEMPERATURE_LABELS, TEMPERATURES } from '../../lib/poolingEngine';
import { readFile } from '../../lib/receiptUpload';
import { END_USE_LABELS, END_USES } from '../../lib/ugandaPermits';
import { apiService, type AuthUserDto, type DraftLine, type PoolListing } from '../../services/apiService';
import { detailsOf, marketApi, newDraft, type QuoteDraft } from '../../services/marketApi';
import { emptyLine } from '../pooledpay/OrderView';
import { addWorkingDays } from '../../lib/trust';
import { FileButton, PoolNudge, PromiseDetails, Record } from './Parts';
import { supplierKey } from '../../lib/supplierMatching';
import { cardClass, Field, inputClass, Notice, primaryClass, secondaryClass, useAction } from '../ui';

const check = 'size-6 shrink-0 accent-emerald-700';

export function GetQuotes({ listing, list, setList, user, onSignIn, onSent, onPool, onAccount }: {
  listing: PoolListing | null; list: QuoteDraft[]; setList: React.Dispatch<React.SetStateAction<QuoteDraft[]>>; user: AuthUserDto | null;
  onSignIn: () => void; onSent: (message: string) => void; onPool: (lines: DraftLine[]) => void; onAccount: () => void;
}) {
  // Approvals this institution holds, so a controlled item says at once whether it may be ordered.
  const [held, setHeld] = useState<string[]>([]);
  useEffect(() => { if (user) void marketApi.approvals().then((a) => setHeld(a.live), () => undefined); else setHeld([]); }, [user]);
  const [f, setF] = useState({ endUse: 'unknown', country: 'Uganda', city: '', neededBy: '', replyBy: addWorkingDays(today(), 2), note: '', publicBuyer: false, allowMore: true, reviewed: false });
  const set = (patch: Partial<typeof f>) => setF((old) => ({ ...old, ...patch, reviewed: patch.reviewed ?? false }));
  const [plan, setPlan] = useState<{ for: string; data: MarketPlan } | null>(null);
  const [off, setOff] = useState<string[]>([]); // sellers the lab unticked
  const { busy, run, messages } = useAction();
  const below = useRef<HTMLDivElement>(null);
  const names = useMemo(() => (listing?.suppliers ?? []).map((s) => s.name), [listing]);
  useEffect(() => { if (user) setF((old) => ({ ...old, city: old.city || user.deliveryCity })); }, [user]);

  const ready = list.filter((l) => l.productName.trim());
  const items = ready.map(({ key: _key, ...l }) => ({ ...l, seq: detailsOf(l), endUse: f.endUse }));
  // Finding sellers needs the kind of item, never the sequences, so those stay here until the lab sends.
  const asked = items.map((i) => (i.seq ? { ...i, note: '', seq: { ...i.seq, seqs: [], fields: { ...i.seq.fields, notes: '', target: '' } } } : i));
  const question = JSON.stringify([asked, f.country]);
  useEffect(() => {
    if (items.length === 0) { setPlan(null); return; }
    let current = true;
    const timer = setTimeout(() => {
      marketApi.plan(asked, f.country).then((data) => current && setPlan({ for: question, data }), () => undefined); // a half-typed number: it returns once valid
    }, 400);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `question` holds everything the request uses
  }, [question]);

  const add = (more: QuoteDraft[]) => {
    setList((old) => [...old.filter((l) => l.productName || l.brand || l.sku), ...more]);
    requestAnimationFrame(() => below.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const change = (key: string, patch: Partial<QuoteDraft>) => { setList((old) => old.map((l) => (l.key === key ? { ...l, ...patch } : l))); set({}); };
  const data = plan?.data;
  const sellers = data?.options.filter((o) => !off.includes(`d${o.distributorId}`)) ?? [];
  const makers = data?.makers.filter((m) => !off.includes(`m${m.name}`)) ?? [];
  const chosen = sellers.length + makers.length;
  const open = items.filter((i, n) => (i.seq ? seqProblems(i.seq) : data?.items[n]?.gaps ?? []).length).length;
  const toggle = (id: string) => { setOff((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id])); set({}); };
  const first = sellers[0] ?? makers[0];
  // Pools already open for a maker in this list. Joining one shares the shipment instead of paying for it alone.
  const openPools = (listing?.suppliers ?? []).filter((su) => su.pool && ready.some((l) => l.brand && supplierKey(l.brand) === supplierKey(su.name)));
  // Items this institution may not order yet. The server checks the same thing again.
  const shortOf = (data?.items ?? []).map((shown, n) => (shown.control.kinds.some((k) => !held.includes(k)) ? items[n]?.productName ?? '' : '')).filter(Boolean);

  const preview = first && requestText({
    code: '(number)', contact: { name: user?.fullName ?? '(your name)', institution: user?.businessName ?? '(your institution)', email: user?.email ?? '(your email)', phone: user?.phone ?? '' },
    items: items.map((i, n) => ({ ...i, id: n + 1 })) as unknown as RequestItem[], city: f.city || '(city)', country: f.country, replyBy: f.replyBy, neededBy: f.neededBy, note: f.note,
  }, first.name, first.itemIds, !('distributorId' in first), '(private link)');

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) { onSignIn(); return; }
    void run(async () => {
      const r = await marketApi.send({ ...f, items, distributorIds: sellers.map((s) => s.distributorId), makers: makers.map((m) => m.name) });
      setList([]);
      setOff([]);
      set({ note: '', neededBy: '' });
      onSent(r.held
        ? `${r.code} is saved. One item is controlled, so our team reads it before it goes to any seller. We usually answer within one working day.`
        : r.waitingForContact ? `${r.code} is saved. It goes out as soon as you confirm your email or phone.` : `${r.code} is on its way. Quotes appear here, and we message you when each one arrives.`);
    });
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2 max-w-3xl">
        <h1 className="font-display text-2xl sm:text-3xl font-bold">My list</h1>
        <p className="text-slate-700">Pick items in the marketplace, or paste a list here. Authorised distributors quote for it, and you compare the whole cost side by side.</p>
      </div>

      <AddItems listing={listing} names={names} signedIn={user !== null} country={f.country} onAdd={add} />

      <div ref={below} className="scroll-mt-4">
        {list.length > 0 && (
          <form onSubmit={send} className="space-y-6">
            <section className="space-y-3" aria-labelledby="list-title">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 id="list-title" className="font-display text-xl font-bold">Your list, {count(list.length, 'item')}</h2>
                  {open > 0 && <p className="text-sm text-amber-900">{count(open, 'item')} still {open === 1 ? 'needs' : 'need'} a detail before a seller can quote.</p>}
                </div>
                <Field label="What are these for? Sellers and customs ask." className="w-full sm:w-72">
                  <select required value={f.endUse === 'unknown' ? '' : f.endUse} onChange={(e) => set({ endUse: e.target.value })} className={inputClass}>
                    <option value="" disabled>Choose one</option>{END_USES.filter((u) => u !== 'unknown').map((u) => <option key={u} value={u}>{END_USE_LABELS[u]}</option>)}
                  </select>
                </Field>
              </div>
              <ul className="space-y-3">
                {list.map((l) => <ItemCard key={l.key} line={l} info={data?.items[ready.indexOf(l)]} held={held} onAccount={onAccount} onChange={(patch) => change(l.key, patch)} onRemove={() => { setList((old) => old.filter((x) => x.key !== l.key)); set({}); }} />)}
              </ul>
              <datalist id="brands">{names.map((n) => <option key={n} value={n} />)}</datalist>
              <button type="button" className={secondaryClass} onClick={() => setList((old) => [...old, newDraft()])}>Add another item</button>
            </section>

            <section className={`${cardClass} space-y-4`} aria-labelledby="where-title">
              <h2 id="where-title" className="font-semibold">Delivery</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Field label="Country"><select value={f.country} onChange={(e) => set({ country: e.target.value })} className={inputClass}>{COUNTRIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
                <Field label="City"><input required value={f.city} onChange={(e) => set({ city: e.target.value })} autoComplete="address-level2" className={inputClass} /></Field>
                <Field label="Needed by, if urgent"><input type="date" min={today()} value={f.neededBy} onChange={(e) => set({ neededBy: e.target.value })} className={inputClass} /></Field>
                <Field label="Sellers answer by" hint="Two working days is usual. We remind them twice."><input type="date" required min={today()} max={addDays(today(), 30)} value={f.replyBy} onChange={(e) => set({ replyBy: e.target.value })} className={inputClass} /></Field>
              </div>
              <Field label="Note to sellers, optional"><input value={f.note} onChange={(e) => set({ note: e.target.value })} className={inputClass} /></Field>
              <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={f.publicBuyer} onChange={(e) => set({ publicBuyer: e.target.checked })} className={check} />We are a public institution and buy through a procurement office</label>
              {f.publicBuyer && <Notice kind="info">Use these quotes for your budget and requisition. Your procurement office runs the purchase{f.country === 'Uganda' && ', in Uganda on the government’s electronic procurement system where your institution uses it'}. You can print a comparison sheet for them.</Notice>}
            </section>

            {data && (
              <section className="space-y-3" aria-labelledby="sellers-title">
                <div>
                  <h2 id="sellers-title" className="font-display text-xl font-bold">Who we will ask</h2>
                  <p className="text-sm text-slate-600">Sellers with the most of your items come first, then the better record. Nobody can pay for a higher place.</p>
                </div>
                {data.options.length + data.makers.length === 0 && <Notice kind="warn">We have no checked seller for this list yet. Leave the box below ticked, and our team will look for one.</Notice>}
                <ul className="space-y-2">
                  {data.options.map((o) => (
                    <li key={o.distributorId} className={`${cardClass} flex gap-3 text-sm`}>
                      <input type="checkbox" aria-label={`Ask ${o.name}`} checked={!off.includes(`d${o.distributorId}`)} onChange={() => toggle(`d${o.distributorId}`)} className={check} />
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-base font-semibold">{o.name} <span className="font-normal text-slate-600">{o.city}</span></p>
                        <p>Can quote {o.itemIds.length === items.length ? 'your whole list' : `${o.itemIds.length} of ${items.length} items`}.</p>
                        <Record s={o.score} />
                        {o.brands.map((b) => <p key={b.brand} className="text-slate-600 break-words">Authorised for {b.brand}, checked {day(b.checkedOn)}{b.expiresOn && `, valid until ${day(b.expiresOn)}`}. <Proof text={b.proof} />{b.fileId > 0 && user && <> <FileButton label="Open the letter" open={() => marketApi.file(b.fileId)} /></>}</p>)}
                        {o.promise ? <PromiseDetails text={o.promise.text} title="Replaces or refunds faulty goods. Read the promise" /> : <p className="text-slate-600">Has not signed our promise on faulty goods yet. It must do so to send a quote.</p>}
                        {o.general && <p className="text-slate-600">Also sells general lab supplies, for items without a set brand.</p>}
                      </div>
                    </li>
                  ))}
                  {data.makers.map((m) => (
                    <li key={m.name} className={`${cardClass} flex gap-3 text-sm`}>
                      <input type="checkbox" aria-label={`Ask ${m.name}`} checked={!off.includes(`m${m.name}`)} onChange={() => toggle(`m${m.name}`)} className={check} />
                      <div>
                        <p className="text-base font-semibold">{m.name} <span className="font-normal text-slate-600">the maker</span></p>
                        <p>We know no checked distributor in {f.country} for {count(m.itemIds.length, 'item')}. We ask the maker who sells there, or for a direct quote.</p>
                        {!m.hasEmail && <p className="text-slate-600">We have no address for them, so we give you a message to send yourself.</p>}
                      </div>
                    </li>
                  ))}
                </ul>
                <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={f.allowMore} onChange={(e) => set({ allowMore: e.target.checked })} className={check} />If fewer than two quotes come in 48 working hours, ask up to three more checked sellers</label>
              </section>
            )}

            <section className={`${cardClass} space-y-3`}>
              {preview && (
                <details open={f.reviewed || undefined}>
                  <summary className="min-h-11 flex items-center cursor-pointer font-semibold underline underline-offset-4">Read the message {chosen > 1 ? `(${first.name}; the others get their own items)` : ''}</summary>
                  <div className="text-sm bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"><p className="font-semibold break-words">{preview.subject}</p><p className="whitespace-pre-wrap break-words">{preview.body}</p></div>
                </details>
              )}
              <label className="flex items-start gap-3 text-sm min-h-11"><input type="checkbox" required checked={f.reviewed} onChange={(e) => setF((old) => ({ ...old, reviewed: e.target.checked }))} className={check} /><span className="pt-0.5">I checked the items and the message. Send it in my name, with my email and phone.</span></label>
              {messages}
              {shortOf.length > 0 && (
                <Notice kind="warn">
                  We can only send these to approved institutions: {shortOf.join(', ')}. Send us your papers under Approvals on your account page, or take those items out of this list.
                  {' '}<button type="button" className="min-h-11 underline underline-offset-4 font-semibold" onClick={onAccount}>Open your account page</button>
                </Notice>
              )}
              <button type="submit" disabled={busy || open > 0 || shortOf.length > 0 || plan?.for !== question} className={`${primaryClass} w-full sm:w-auto`}>
                {busy ? 'Sending...' : !user ? 'Sign in and send' : chosen ? `Send to ${count(chosen, 'seller')}` : 'Send to our team'}
              </button>
              {open > 0 && <p className="text-sm text-slate-700">Fill in the missing details above first.</p>}
            </section>
            {f.country === 'Uganda' && openPools.length > 0 && (
              <PoolNudge
                title={`A pool is already open for ${openPools.map((su) => su.name).join(' and ')}`}
                lines={[
                  `${openPools.map((su) => `${su.name}: ${count(su.pool!.labCount, 'lab')} already in, ${count(su.pool!.itemCount, 'item')}, closes ${closingTime(su.pool!.closesAt)}`).join('. ')}.`,
                  'Everyone in a pool shares one shipment and one transport charge, so a single order on its own costs you more. You still get your own invoice and your own goods.',
                ]}
                action="Join the open pool with my list"
                onAct={() => { onPool(ready.map((l) => emptyLine({ supplierName: l.brand, productName: [l.productName, l.packSize].filter(Boolean).join(', '), sku: l.sku, quantity: l.quantity, unitPriceUsd: l.knownPriceUsd, temperature: l.temperature, endUse: f.endUse, note: l.note, seq: detailsOf(l) }))); setList([]); }}
              />
            )}
            {f.country === 'Uganda' && (
              <section className={`${cardClass} flex flex-wrap items-center justify-between gap-3 text-sm`}>
                <div className="max-w-xl"><h2 className="text-base font-semibold">Or import it in the weekly pool</h2><p className="text-slate-700">Labs that order from the same maker share one shipment. It is slower than local stock. You need to name a maker for each item.</p></div>
                <button type="button" disabled={ready.length === 0} className={secondaryClass} onClick={() => { onPool(ready.map((l) => emptyLine({ supplierName: l.brand, productName: [l.productName, l.packSize].filter(Boolean).join(', '), sku: l.sku, quantity: l.quantity, unitPriceUsd: l.knownPriceUsd, temperature: l.temperature, endUse: f.endUse, note: l.note, seq: detailsOf(l) }))); setList([]); }}>Move my list to the weekly pool</button>
              </section>
            )}
          </form>
        )}
      </div>

      {list.length === 0 && (
        <section className="grid sm:grid-cols-3 gap-x-8 gap-y-4 text-sm border-t border-slate-200 pt-6">
          <div><h2 className="font-semibold">We check who may sell it</h2><p className="text-slate-700">We show the proof that a distributor is authorised for each brand, and the day we checked it.</p></div>
          <div><h2 className="font-semibold">You compare the whole cost</h2><p className="text-slate-700">Goods, delivery, tax and days to deliver, for the same items.</p></div>
          <div><h2 className="font-semibold">Faulty goods are put right</h2><p className="text-slate-700">Sellers promise in writing to replace or refund goods that arrive wrong, damaged, expired or too warm.</p></div>
        </section>
      )}
      <p className="text-sm text-slate-600">Do you sell lab supplies in East Africa? <a href="#/join" className="min-h-11 inline-flex items-center underline underline-offset-4">Join as a distributor</a></p>
    </div>
  );
}

export function Proof({ text }: { text: string }) {
  const url = text.match(/https?:\/\/\S+/)?.[0];
  return url ? <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-4">See the proof</a> : <>Proof: {text}</>;
}

function AddItems({ listing, names, signedIn, country, onAdd }: { listing: PoolListing | null; names: string[]; signedIn: boolean; country: string; onAdd: (items: QuoteDraft[]) => void }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PriceHit[] | null>(null);
  const { busy, run, messages, setError } = useAction();
  const fromText = (raw: string) => {
    // Ten primers in a list become one item with ten sequences.
    const { rest, found } = takeSequences(raw);
    return [
      ...parseList(rest, names).map((l) => { const d = newDraft({ productName: l.productName, sku: l.sku, quantity: String(l.quantity), knownPriceUsd: l.unitPriceUsd, brand: l.supplierName }); return { ...d, ...lifted(d) }; }),
      ...found.map((seq) => newDraft({ productName: nameFor(seq.kind), seq })),
    ];
  };
  const take = (found: QuoteDraft[]) => {
    if (found.length === 0) throw new Error('We found no items. Type one item per line instead.');
    onAdd(found);
  };
  const readChosen = async (file: File) => {
    if (/\.(csv|txt)$/i.test(file.name)) { take(fromText(await file.text())); return; }
    if (!signedIn) throw new Error('Sign in first to read a PDF or spreadsheet. Or paste the list here.');
    const { items } = await apiService.pools.readFile({ name: file.name, dataBase64: (await readFile(file)).contentBase64 });
    take(items.map((i) => { const d = newDraft({
      productName: String(i.description ?? ''), sku: String(i.supplier_sku ?? ''), quantity: String(i.quantity ?? 1), knownPriceUsd: i.unit_price_usd == null ? '' : String(i.unit_price_usd),
      brand: i.supplier === 'unknown' ? '' : String(i.supplier ?? ''), temperature: String(i.temperature_regime ?? 'unknown'), seq: readKind(i),
    }); return { ...d, ...lifted(d) }; }));
  };
  const search = () => void run(async () => setHits((await marketApi.search(query, country)).results));

  return (
    <section className={`${cardClass} space-y-4`}>
      <div className="space-y-3">
        <Field label="Paste your list, one item per line" hint="For example: 2 x Taq polymerase 500 U (M0273S) from NEB. Primers, probes and genes: paste the names and sequences here too.">
          <textarea rows={3} value={text} onChange={(e) => { setText(e.target.value); setError(''); }} className={inputClass} />
        </Field>
        {messages}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryClass} onClick={() => void run(async () => { take(fromText(text)); setText(''); })}>Add to list</button>
          <button type="button" className={secondaryClass} onClick={() => onAdd([newDraft()])}>Fill in one item</button>
          <label className={`${secondaryClass} cursor-pointer focus-within:ring-2 focus-within:ring-emerald-700`}>
            <Upload className="size-4" aria-hidden />{busy ? 'Reading...' : 'Upload a file'}
            <input type="file" disabled={busy} className="sr-only" accept={listing?.canReadFiles ? '.csv,.txt,.pdf,.xlsx' : '.csv,.txt'} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(() => readChosen(file)); }} />
          </label>
          <span className="text-sm text-slate-600">{listing?.canReadFiles ? 'Old quote (PDF), Excel, CSV or text' : 'CSV or text'}</span>
        </div>
      </div>
      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div className="flex items-end gap-2">
          <Field label="Or search our distributors’ price lists" className="flex-1 max-w-md">
            <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setHits(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} placeholder="Product, brand or catalogue number" className={inputClass} />
          </Field>
          <button type="button" disabled={busy || query.trim().length < 3} onClick={search} className={secondaryClass}><Search className="size-4" aria-hidden />Search</button>
        </div>
        {hits?.length === 0 && <p className="text-sm text-slate-700">Nothing in the price lists we hold. Type the item above, and sellers will quote for it.</p>}
        {hits && hits.length > 0 && (
          <ul className="border-t border-slate-200">
            {hits.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-3 py-2 border-b border-slate-200 text-sm">
                <div className="min-w-0"><p className="font-semibold">{h.productName}{h.packSize && `, ${h.packSize}`}</p><p className="text-slate-600">{[h.brand, h.sku, `${h.price} list price`, h.from, h.listedOn && day(h.listedOn)].filter(Boolean).join(', ')}</p></div>
                <button type="button" aria-label={`Add ${h.productName}`} className={`${secondaryClass} shrink-0`} onClick={() => onAdd([newDraft({ productName: h.productName, brand: h.brand, sku: h.sku, packSize: h.packSize, knownPriceUsd: h.priceUsd === null ? '' : String(h.priceUsd) })])}>Add</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** The AI that reads files also says when an item is an oligo or a gene. The name decides when it says more. */
function readKind(i: Record<string, unknown>) {
  const kind = detectKind(String(i.description ?? '')) ?? ({ standard_oligo: 'primer', modified_oligo: 'primer', gene_fragment: 'gene' } as Record<string, SeqKind>)[String(i.product_category)];
  return kind ? blankDetails(kind) : undefined;
}

function ItemCard({ line, info, held, onAccount, onChange, onRemove }: {
  line: QuoteDraft; info?: MarketPlan['items'][number]; held: string[]; onAccount: () => void; onChange: (patch: Partial<QuoteDraft>) => void; onRemove: () => void;
}) {
  const seq = detailsOf(line);
  const missing = seq ? seqProblems(seq) : info?.gaps ?? [];
  const text = (key: 'productName' | 'brand' | 'sku' | 'packSize' | 'quantity' | 'note', label: string, className: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, lacks = false) => (
    <Field label={label} className={className}><input value={line[key]} onChange={(e) => onChange({ [key]: e.target.value })} className={`${inputClass} ${lacks ? 'border-amber-500! bg-amber-50!' : ''}`} {...props} /></Field>
  );
  const noMaker = missing.some((m) => m.startsWith('brand'));
  return (
    <li className={`${cardClass} space-y-3`}>
      <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
        {text('productName', 'Product', 'col-span-2 sm:col-span-4', { required: true, onBlur: () => { const moved = lifted(line); if (moved) onChange(moved); } })}
        {text('brand', seq ? 'Maker, if you prefer one' : 'Brand', 'col-span-2 sm:col-span-3', { list: 'brands' }, noMaker)}
        {text('sku', 'Catalogue number', 'sm:col-span-2', {}, noMaker)}
        {!seq && text('packSize', 'Pack size', 'sm:col-span-2', {}, missing.includes('pack size'))}
        {text('quantity', seq ? 'How many sets' : 'Quantity', seq ? 'sm:col-span-3' : 'sm:col-span-1', { type: 'number', min: 1, step: 1, required: true, inputMode: 'numeric' })}
      </div>
      {seq && <KindPicker value={seq} guessed={line.seq === undefined} onChange={(d) => onChange({ seq: d })} />}
      {seq && <SequenceForm value={seq} onChange={(d) => onChange({ seq: d })} />}
      {seq && missing.length > 0 && <p className="text-sm text-amber-900">Still needed: {missing.join('; ')}.</p>}
      {!seq && missing.length > 0 && <p className="text-sm text-amber-900">Add the {missing.join(' and the ')}, so sellers can quote without calling you.{noMaker && ' Or tick that any brand is fine.'}</p>}
      {!seq && <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={line.alternativesOk} onChange={(e) => onChange({ alternativesOk: e.target.checked })} className={check} />An equivalent from another brand is fine</label>}
      {info && (
        <div className="text-sm text-slate-700 space-y-1">
          {info.storage && <p>Storage: {info.storage}.{info.storageGuessed && ' We worked this out from the name. Correct it below if it is wrong.'}</p>}
          {info.listed.map((p) => <p key={`${p.from}${p.price}`}>{p.from} lists {p.productName}{p.packSize && `, ${p.packSize}`} at {p.price} ({day(p.listedOn)}).</p>)}
          {info.control.kinds.length > 0 && (
            <div className={`rounded-lg border px-3 py-2 ${info.control.kinds.every((k) => held.includes(k)) ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
              <p className="font-semibold">Only approved institutions may order this.</p>
              <p>{info.control.why.length ? `We ask because ${info.control.why.join(', and ')}.` : ''} Needed: {info.control.kinds.map((k) => APPROVALS[k as ApprovalKind].title.toLowerCase()).join(', ')}.</p>
              {info.control.kinds.every((k) => held.includes(k))
                ? <p>Your institution’s papers are recorded with us, so this item can go out.</p>
                : <p>Send us your institution’s papers once, under Approvals on your account page. <button type="button" className="min-h-11 underline underline-offset-4 font-semibold" onClick={onAccount}>Open your account page</button></p>}
              {info.control.review && <p>Our team also reads this item itself before it goes to any seller.</p>}
            </div>
          )}
          {info.permits.filter((p) => p.level === 'required').map((p) => (
            <details key={p.id} className="rounded-lg bg-amber-50 border border-amber-300 px-3 text-amber-950">
              <summary className="min-h-11 flex items-center cursor-pointer font-semibold">{p.confirmed ? 'Permit needed' : 'Permit likely needed'} if imported: {p.title}</summary>
              <div className="pb-3 space-y-1"><p>{p.why} {p.todo} Ask the seller whether they already hold it.</p><p><a href={p.website} target="_blank" rel="noreferrer" className="min-h-11 inline-flex items-center underline underline-offset-4">{p.authority}</a></p></div>
            </details>
          ))}
        </div>
      )}
      <div className="flex items-start justify-between gap-3">
        <details className="flex-1 text-sm">
          <summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">{seq ? 'Storage and note' : 'Storage, note and sequences'}</summary>
          <div className="grid sm:grid-cols-2 gap-3 pt-2">
            <Field label="Storage"><select value={line.temperature} onChange={(e) => onChange({ temperature: e.target.value })} className={inputClass}>{TEMPERATURES.map((t) => <option key={t} value={t}>{TEMPERATURE_LABELS[t]}</option>)}</select></Field>
            {text('note', 'Note, such as a grade', '')}
            {!seq && <KindPicker value={null} guessed={false} onChange={(d) => onChange({ seq: d })} />}
          </div>
        </details>
        <button type="button" onClick={onRemove} aria-label={`Remove ${line.productName || 'this item'}`} className="size-11 inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-red-800 hover:bg-red-50"><Trash2 className="size-5" /></button>
      </div>
    </li>
  );
}
