import { useCallback, useEffect, useState } from 'react';
import { Minus, Plus, Search } from 'lucide-react';
import { searchShelf } from '../../lib/catalogue';
import { COUNTRIES } from '../../lib/market';
import type { PriceHit, Shelf } from '../../lib/marketService';
import { count, day } from '../../lib/poolFormatting';
import { HAZARD_LABELS, TEMPERATURE_LABELS } from '../../lib/poolingEngine';
import { marketApi, newDraft, type QuoteDraft } from '../../services/marketApi';
import { cardClass, inputClass, Notice, primaryClass, quietClass, secondaryClass } from '../ui';

type Item = Shelf['items'][number];
type SetList = React.Dispatch<React.SetStateAction<QuoteDraft[]>>;
const same = (a: Partial<QuoteDraft>, b: Partial<QuoteDraft>) => a.productName === b.productName && a.packSize === b.packSize && a.brand === b.brand && a.sku === b.sku;
const addTo = (setList: SetList, patch: Partial<QuoteDraft>, by = 1) => setList((old) => {
  const at = old.findIndex((l) => same(l, newDraft(patch)));
  if (at < 0) return by > 0 ? [...old.filter((l) => l.productName || l.brand || l.sku), newDraft(patch)] : old;
  const quantity = (Number(old[at].quantity) || 0) + by;
  return quantity > 0 ? old.map((l, i) => (i === at ? { ...l, quantity: String(quantity) } : l)) : old.filter((_, i) => i !== at);
});
const START = 4;

export function Marketplace({ list, setList, onList }: { list: QuoteDraft[]; setList: SetList; onList: () => void }) {
  const [country, setCountry] = useState('Uganda');
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [hits, setHits] = useState<PriceHit[]>([]);
  const load = useCallback(() => marketApi.shelf(country).then((s) => { setShelf(s); setError(''); }, (e: Error) => setError(e.message)), [country]);
  useEffect(() => { void load(); }, [load]);

  const q = query.trim();
  useEffect(() => {
    setHits([]);
    if (q.length < 3) return;
    let current = true;
    const timer = setTimeout(() => { marketApi.search(q, country).then((r) => current && setHits(r.results), () => undefined); }, 350);
    return () => { current = false; clearTimeout(timer); };
  }, [q, country]);

  const pick = (g: string) => { setGroup(g); setQuery(''); window.scrollTo({ top: 0 }); };
  const all = shelf?.items ?? [];
  const found = q ? searchShelf(all, q) as Item[] : [];
  const listed = new Set(found.flatMap((i) => i.offers.map((o) => o.id)));
  const extra = hits.filter((h) => !listed.has(h.id));
  const groups = (shelf?.groups ?? []).filter((g) => !group || g === group);
  const filled = list.filter((l) => l.productName.trim()).length;
  const card = (i: Item) => <Card key={i.id} item={i} list={list} setList={setList} />;

  return (
    <div className="space-y-6">
      <div className="space-y-2 max-w-3xl">
        <h1 className="font-display text-2xl sm:text-3xl font-bold">Routine reagents and chemicals for your lab</h1>
        <p className="text-slate-700">Pick what you need. Authorised distributors quote for it, you compare, and you pay the seller directly. It is free for labs.</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <label className="relative flex-1 min-w-60">
          <span className="sr-only">Search the marketplace</span>
          <Search className="absolute left-3 top-3 size-5 text-slate-500" aria-hidden />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, such as Taq, agarose or ethanol" className={`${inputClass} pl-10!`} />
        </label>
        <select aria-label="Category" value={group} onChange={(e) => pick(e.target.value)} className={`${inputClass} sm:w-auto! lg:hidden`}><option value="">All categories</option>{shelf?.groups.map((g) => <option key={g}>{g}</option>)}</select>
        <select aria-label="Deliver to" value={country} onChange={(e) => setCountry(e.target.value)} className={`${inputClass} sm:w-auto!`}>{COUNTRIES.map((c) => <option key={c} value={c}>Deliver to {c}</option>)}</select>
      </div>
      {error && <Notice kind="error">{error} <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => void load()}>Try again</button></Notice>}
      {!shelf && !error && <p>Loading...</p>}
      {shelf?.sellers === 0 && <Notice kind="info">No distributor in {country} has joined yet, so there are no prices to show. You can still send a list, and our team will look for sellers.</Notice>}

      {shelf && (
        <div className="lg:grid lg:grid-cols-[13rem_1fr] lg:gap-8">
          <nav aria-label="Categories" className="max-lg:hidden">
            <ul className="sticky top-4">
              {['', ...shelf.groups].map((g) => <li key={g}><button type="button" aria-current={!q && g === group ? 'true' : undefined} onClick={() => pick(g)} className={`w-full min-h-11 text-left text-sm px-3 rounded-lg ${!q && g === group ? 'bg-emerald-100 text-emerald-950 font-semibold' : 'text-slate-700 hover:bg-slate-100'}`}>{g || 'All categories'}</button></li>)}
            </ul>
          </nav>
          <div className="space-y-8 min-w-0">
            {q ? (
              <>
                <section className="space-y-3">
                  <h2 className="font-display text-xl font-bold">{found.length ? count(found.length, 'item') : 'Nothing on the shelf'} for “{q}”</h2>
                  <ul className="grid sm:grid-cols-2 gap-3">{found.map(card)}</ul>
                </section>
                {extra.length > 0 && (
                  <section className="space-y-2">
                    <h2 className="font-display text-xl font-bold">In distributors’ price lists</h2>
                    <ul className="border-t border-slate-200">{extra.map((h) => <Offer key={h.id} o={h} onAdd={() => addTo(setList, fromOffer(h))} />)}</ul>
                  </section>
                )}
                <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3`}>
                  <p className="text-sm">Not what you need? Ask for “{q}” by name.</p>
                  <button type="button" className={secondaryClass} onClick={() => { addTo(setList, { productName: q }); onList(); }}>Add it to my list</button>
                </div>
              </>
            ) : groups.map((g) => {
              const items = all.filter((i) => i.group === g);
              const shown = group ? items : [...items].sort((a, b) => Number(b.offers.length > 0) - Number(a.offers.length > 0)).slice(0, START);
              return (
                <section key={g} className="space-y-3">
                  <div className="flex items-end justify-between gap-3"><h2 className="font-display text-xl font-bold">{g}</h2>{shown.length < items.length && <button type="button" aria-label={`See all ${items.length} in ${g}`} className={quietClass} onClick={() => pick(g)}>See all {items.length}</button>}</div>
                  <ul className="grid sm:grid-cols-2 gap-3">{shown.map(card)}</ul>
                </section>
              );
            })}
            <p className="text-sm text-slate-600">Storage is the usual one for each item. Follow the seller’s datasheet. Buying for resale or patient testing, and some chemicals, need a permit. We tell you which in your list.</p>
          </div>
        </div>
      )}

      {filled > 0 && (
        <div className="sticky bottom-3 z-10 flex items-center justify-between gap-3 bg-slate-900 text-white rounded-xl pl-4 pr-2 py-2 shadow-lg">
          <p role="status" className="text-sm font-semibold">{count(filled, 'item')} in your list</p>
          <button type="button" className={primaryClass} onClick={onList}>Get quotes</button>
        </div>
      )}
    </div>
  );
}

const fromOffer = (o: Omit<PriceHit, 'temperature'>, catalogueId?: string): Partial<QuoteDraft> => ({ productName: o.productName, brand: o.brand, sku: o.sku, packSize: o.packSize, knownPriceUsd: o.priceUsd === null ? '' : String(o.priceUsd), catalogueId, alternativesOk: !o.brand && !o.sku });

function Offer({ o, onAdd }: { o: Omit<PriceHit, 'temperature'>; onAdd: () => void }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2 border-b border-slate-200 text-sm">
      <div className="min-w-0"><p className="font-semibold">{o.price} <span className="font-normal">{o.productName}{o.packSize && `, ${o.packSize}`}</span></p><p className="text-slate-600">{[o.brand, o.sku, o.from, o.listedOn && day(o.listedOn)].filter(Boolean).join(', ')}</p></div>
      <button type="button" aria-label={`Add ${o.productName} from the list of ${o.from}`} className={`${secondaryClass} shrink-0`} onClick={onAdd}>Add</button>
    </li>
  );
}

function Card({ item, list, setList }: { item: Item; list: QuoteDraft[]; setList: SetList }) {
  const [packSize, setPack] = useState(item.packs[0]);
  const [brand, setBrand] = useState('');
  const patch: Partial<QuoteDraft> = { productName: item.name, packSize, brand, sku: '', temperature: item.temperature, alternativesOk: !brand, catalogueId: item.id };
  const inList = Number(list.find((l) => same(l, { ...patch, sku: '' }))?.quantity) || 0;
  const step = 'size-11 inline-flex items-center justify-center rounded-lg border border-emerald-700 text-emerald-800 hover:bg-emerald-50';
  return (
    <li className={`${cardClass} flex flex-col gap-3 text-sm`}>
      <div className="flex-1">
        <h3 className="text-base font-semibold">{item.name}</h3>
        <p className="text-slate-700">{item.use}</p>
        <p className="text-slate-600">{TEMPERATURE_LABELS[item.temperature]}{item.hazard !== 'none' && <span className="font-semibold text-amber-900">. {HAZARD_LABELS[item.hazard]}</span>}</p>
      </div>
      {item.offers.length > 0 ? (
        <details><summary className="min-h-11 flex items-center cursor-pointer font-semibold text-emerald-900 underline underline-offset-4">{item.offers.length === 1 ? `List price ${item.offers[0].price}` : `${item.offers.length} list prices`}</summary>
          <ul className="border-t border-slate-200">{item.offers.map((o) => <Offer key={o.id} o={o} onAdd={() => addTo(setList, fromOffer(o, item.id))} />)}</ul>
        </details>
      ) : <p className="text-slate-600">Price by quote</p>}
      <div className="flex gap-2">
        <select aria-label={`Pack size of ${item.name}`} value={packSize} onChange={(e) => setPack(e.target.value)} className={`${inputClass} min-w-0`}>{item.packs.map((p) => <option key={p}>{p}</option>)}</select>
        {item.makers.length > 0 && <select aria-label={`Maker of ${item.name}`} value={brand} onChange={(e) => setBrand(e.target.value)} className={`${inputClass} min-w-0`}><option value="">Any maker</option>{item.makers.map((m) => <option key={m}>{m}</option>)}</select>}
      </div>
      {inList === 0 ? <button type="button" aria-label={`Add ${item.name} to my list`} className={secondaryClass} onClick={() => addTo(setList, patch)}>Add to my list</button> : (
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label={`One less ${item.name}`} className={step} onClick={() => addTo(setList, patch, -1)}><Minus className="size-5" /></button>
          <span role="status" className="font-semibold text-emerald-900">{inList} in your list</span>
          <button type="button" aria-label={`One more ${item.name}`} className={step} onClick={() => addTo(setList, patch)}><Plus className="size-5" /></button>
        </div>
      )}
    </li>
  );
}
