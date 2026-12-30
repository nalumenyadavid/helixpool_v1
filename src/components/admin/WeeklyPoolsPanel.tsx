import React, { useCallback, useState } from 'react';
import type { BusinessConfig } from '../../lib/business';
import { closingTime, count, kg, usd } from '../../lib/poolFormatting';
import type { ShareBy } from '../../lib/poolingEngine';
import { STAGE_LABELS, type PoolStage } from '../../lib/poolLifecycle';
import { parseList } from '../../lib/parseList';
import { END_USE_LABELS, END_USES } from '../../lib/ugandaPermits';
import type { AdminCall } from '../AdminConsoleView';
import { emptyLine } from '../pooledpay/OrderView';
import { cardClass, Field, inputClass, Notice, primaryClass, secondaryClass, useAction } from '../ui';
import { useLoaded } from './StaffPanels';
import { WeeklyPoolDetail } from './WeeklyPoolDetail';

export interface AdminPoolRow {
  id: number; poolCode: string; supplierId: number; supplierName: string; stage: PoolStage; closesAt: string; labCount: number; itemCount: number;
  packageCount: number; goodsKg: number; goodsUsd: number; freightUsd: number; freightIsEstimate: boolean; needsReview: number;
  receiptsToCheck: number; openIssues: number; feesEarnedUsd: number; paidLabs: number; feeMonth: string; overdue: number; blockers: string[];
}
export interface AdminOverview {
  cycleDays: number; shareBy: ShareBy; config: BusinessConfig; missing: string[]; messaging: string[];
  suppliers: Array<{ id: number; name: string; approved: boolean; contactEmail: string; contactPhone: string }>;
  pools: AdminPoolRow[];
}

export function WeeklyPoolsPanel({ call, onOpen }: { call: AdminCall; onOpen: (tab: 'settings') => void }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const { data, reload, waiting } = useLoaded(useCallback(() => call<AdminOverview>('GET', '/pooling'), [call]));
  if (openId !== null) return <WeeklyPoolDetail poolId={openId} call={call} onBack={() => { setOpenId(null); void reload(); }} />;
  if (!data) return waiting;
  const busyPools = data.pools.filter((p) => !['open', 'completed', 'cancelled'].includes(p.stage));
  const filling = data.pools.filter((p) => p.stage === 'open' && p.itemCount > 0);
  const past = data.pools.filter((p) => ['completed', 'cancelled'].includes(p.stage) && (p.itemCount > 0 || p.openIssues > 0));
  const months = new Map<string, { fees: number; orders: number }>();
  for (const p of data.pools) {
    if (p.feesEarnedUsd <= 0) continue;
    const m = months.get(p.feeMonth) ?? { fees: 0, orders: 0 };
    months.set(p.feeMonth, { fees: m.fees + p.feesEarnedUsd, orders: m.orders + p.paidLabs });
  }
  const suggested = data.suppliers.filter((s) => !s.approved);

  return (
    <div className="space-y-6">
      {data.missing.length > 0 && <Notice kind="warn">You cannot send quotes yet: {count(data.missing.length, 'business detail')} missing. <button type="button" onClick={() => onOpen('settings')} className="min-h-11 px-1 font-semibold underline underline-offset-4">Fill them in</button></Notice>}
      <PoolList title="Needs your team" empty="Nothing is waiting. Closed orders appear here." pools={busyPools} onOpen={setOpenId} />
      <PoolList title="Filling this week" empty="No orders yet this week." pools={filling} onOpen={setOpenId} />
      <div className="grid lg:grid-cols-2 gap-5 items-start">
        <section className={`${cardClass} space-y-2 text-sm`}>
          <h2 className="font-semibold">HelixPool fees earned</h2>
          {months.size === 0 ? <p>None yet. A fee counts once a lab’s payment is confirmed. It is {usd(data.config.serviceFeeUsd)} per lab, per order.</p> : (
            <table className="w-full tabular-nums"><thead><tr className="text-left"><th className="py-1">Month</th><th className="text-right">Paid orders</th><th className="text-right">Fees</th></tr></thead>
              <tbody>{[...months].sort((a, b) => b[0].localeCompare(a[0])).map(([m, v]) => <tr key={m} className="border-t border-slate-100"><td className="py-1.5">{new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</td><td className="text-right">{v.orders}</td><td className="text-right">{usd(v.fees)}</td></tr>)}</tbody></table>
          )}
        </section>
        <SupplierTools suggested={suggested} all={data.suppliers} call={call} reload={reload} />
      </div>
      <PhoneOrder suppliers={data.suppliers} call={call} reload={reload} />
      <PoolList title="Finished" empty="" pools={past} onOpen={setOpenId} />
    </div>
  );
}

function PoolList({ title, empty, pools, onOpen }: { title: string; empty: string; pools: AdminPoolRow[]; onOpen: (id: number) => void }) {
  if (pools.length === 0 && !empty) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-bold">{title}</h2>
      {pools.length === 0 && <p className="text-sm text-slate-700">{empty}</p>}
      <ul className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
        {pools.map((p) => {
          const jobs = [
            p.receiptsToCheck > 0 && `${count(p.receiptsToCheck, 'receipt')} to check`, p.openIssues > 0 && `${count(p.openIssues, 'problem')} to settle`,
            p.overdue > 0 && `${count(p.overdue, 'lab')} past the last day to pay`, p.needsReview > 0 && `${count(p.needsReview, 'item')} to check`,
          ].filter(Boolean) as string[];
          return (
            <li key={p.id}>
              <button type="button" onClick={() => onOpen(p.id)} className={`${cardClass} w-full h-full text-left text-sm space-y-1.5 hover:border-slate-500`}>
                <span className="flex justify-between gap-2"><strong className="text-base">{p.supplierName}</strong><span className="text-slate-600">{p.poolCode}</span></span>
                <span className="block">{STAGE_LABELS[p.stage]}{p.stage === 'open' && `, closes ${closingTime(p.closesAt)}`}</span>
                <span className="block text-slate-700 tabular-nums">{count(p.itemCount, 'item')}, {count(p.labCount, 'lab')}, {kg(p.goodsKg)}, {usd(p.goodsUsd)} of goods</span>
                {jobs.map((j) => <span key={j} className="block font-medium text-amber-900">{j}</span>)}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SupplierTools({ suggested, all, call, reload }: { suggested: AdminOverview['suppliers']; all: AdminOverview['suppliers']; call: AdminCall; reload: () => Promise<void> }) {
  const { busy, run, messages } = useAction(reload);
  const [form, setForm] = useState({ name: '', country: '', sells: '', contactEmail: '' });
  const [target, setTarget] = useState<Record<number, string>>({});
  return (
    <section className={`${cardClass} space-y-3 text-sm`}>
      <h2 className="font-semibold">Suppliers</h2>
      {messages}
      {suggested.length > 0 && <p>Labs suggested these. Check that each is a real, authorised source before you approve it.</p>}
      <ul className="space-y-3">
        {suggested.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2">
            <strong className="mr-auto">{s.name}</strong>
            <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => call('PATCH', `/pooling/suppliers/${s.id}`, { approved: true }), `${s.name} is approved.`)}>Approve</button>
            <select aria-label={`${s.name} is the same as`} value={target[s.id] ?? ''} onChange={(e) => setTarget({ ...target, [s.id]: e.target.value })} className={`${inputClass} !w-44`}>
              <option value="">Same as...</option>{all.filter((x) => x.approved).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            {target[s.id] && <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => call('POST', '/pooling/suppliers/merge', { fromId: s.id, toId: Number(target[s.id]) }), 'Merged.')}>Merge</button>}
          </li>
        ))}
      </ul>
      <details>
        <summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Add a supplier</summary>
        <form className="grid sm:grid-cols-2 gap-3 pt-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await call('POST', '/pooling/suppliers', form); setForm({ name: '', country: '', sells: '', contactEmail: '' }); }, 'Added.'); }}>
          {([['name', 'Name'], ['country', 'Country'], ['sells', 'What it sells'], ['contactEmail', 'Contact email']] as const).map(([key, label]) => (
            <Field key={key} label={label}><input required={key === 'name'} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} /></Field>
          ))}
          <button type="submit" disabled={busy} className={primaryClass}>Add supplier</button>
        </form>
      </details>
    </section>
  );
}

function PhoneOrder({ suppliers, call, reload }: { suppliers: AdminOverview['suppliers']; call: AdminCall; reload: () => Promise<void> }) {
  const blank = { name: '', institution: '', phone: '', email: '', deliveryCity: 'Kampala', tin: '' };
  const [form, setForm] = useState(blank);
  const [supplierName, setSupplierName] = useState('');
  const [endUse, setEndUse] = useState('research');
  const [list, setList] = useState('');
  const { busy, run, messages } = useAction(reload);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const lines = parseList(list, suppliers.map((s) => s.name)).map((l) => emptyLine({
        productName: l.productName, sku: l.sku, quantity: String(l.quantity), unitPriceUsd: l.unitPriceUsd, supplierName: l.supplierName || supplierName, endUse,
      }));
      await call('POST', '/pooling/orders', { ...form, lines });
      setForm(blank);
      setList('');
    }, 'Added to this week’s orders.');
  };
  return (
    <details className={cardClass}>
      <summary className="min-h-11 flex items-center cursor-pointer font-semibold">Enter an order for a lab that phoned or wrote</summary>
      <form onSubmit={submit} className="space-y-3 pt-3">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {([['name', 'Name'], ['institution', 'Lab or institution'], ['phone', 'WhatsApp or phone'], ['email', 'Email'], ['deliveryCity', 'Delivery city'], ['tin', 'TIN']] as const).map(([key, label]) => (
            <Field key={key} label={label}><input required={['name', 'institution', 'deliveryCity'].includes(key)} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} /></Field>
          ))}
          <Field label="Supplier, unless the list says"><input list="staff-suppliers" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} className={inputClass} /></Field>
          <datalist id="staff-suppliers">{suppliers.filter((s) => s.approved).map((s) => <option key={s.id} value={s.name} />)}</datalist>
          <Field label="What it is for"><select value={endUse} onChange={(e) => setEndUse(e.target.value)} className={inputClass}>{END_USES.map((u) => <option key={u} value={u}>{END_USE_LABELS[u]}</option>)}</select></Field>
        </div>
        <Field label="Items, one per line"><textarea required rows={3} value={list} onChange={(e) => setList(e.target.value)} className={inputClass} /></Field>
        {messages}
        <button type="submit" disabled={busy} className={primaryClass}>Add order</button>
      </form>
    </details>
  );
}
