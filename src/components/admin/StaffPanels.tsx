import { useCallback, useEffect, useState } from 'react';
import type { StaffDto } from '../../server/staff';
import { closingTime, day } from '../../lib/poolFormatting';
import type { AdminCall } from '../AdminConsoleView';
import { cardClass, ConfirmButton, Field, inputClass, Notice, primaryClass, secondaryClass, useAction } from '../ui';
import type { AdminOverview } from './WeeklyPoolsPanel';

/** Load once, reload after every action. */
export function useLoaded<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setData(await load()); setError(''); } catch (err) { setError(err instanceof Error ? err.message : 'Could not load this page.'); }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, reload, waiting: data === null ? <p className="text-slate-700">{error || 'Loading...'}</p> : null };
}

interface Lab { id: number; name: string; institution: string; email: string; phone: string; city: string; tin: string; verified: boolean; joined: string }
export function LabsPanel({ call }: { call: AdminCall }) {
  const { data, reload, waiting } = useLoaded(useCallback(() => call<{ labs: Lab[] }>('GET', '/labs'), [call]));
  const { busy, run, messages } = useAction(reload);
  const [code, setCode] = useState<{ lab: string; code: string } | null>(null);
  const [query, setQuery] = useState('');
  if (!data) return waiting;
  const shown = data.labs.filter((l) => `${l.name} ${l.institution} ${l.email} ${l.phone}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-display text-xl font-bold">Labs</h1><p className="text-sm text-slate-700">Call the number on the account before you confirm a lab or read out a reset code.</p></div>
        <input type="search" aria-label="Search labs" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className={`${inputClass} sm:max-w-xs`} />
      </div>
      {messages}
      {code && <Notice kind="info">Reset code for {code.lab}: <strong className="font-mono">{code.code}</strong>. It works for 30 minutes. They choose "Forgotten password", type their email, then this code.</Notice>}
      {shown.length === 0 && <p>No labs yet.</p>}
      <ul className="space-y-2">
        {shown.map((l) => (
          <li key={l.id} className={`${cardClass} flex flex-wrap items-center justify-between gap-3 text-sm`}>
            <div><p className="font-semibold">{l.institution}</p><p>{[l.name, l.phone, l.email, l.city, l.tin && `TIN ${l.tin}`].filter(Boolean).join(' · ')}</p><p className="text-slate-600">Joined {day(l.joined)}. {l.verified ? 'Contact confirmed.' : 'Contact not confirmed.'}</p></div>
            <div className="flex flex-wrap gap-2">
              {!l.verified && <ConfirmButton disabled={busy} label="Confirm contact" confirmLabel="I called them" onConfirm={() => void run(() => call('POST', `/labs/${l.id}/confirm`), 'Contact confirmed.')} className={primaryClass} />}
              <ConfirmButton disabled={busy} label="Reset code" confirmLabel="I called them" onConfirm={() => void run(async () => setCode({ lab: l.institution, code: (await call<{ code: string }>('POST', `/labs/${l.id}/reset-code`)).code }))} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Account { id: number; payee: string; details: string; status: 'pending' | 'approved'; createdByName: string; approvedByName: string; createdAt: string; mine: boolean }
export function PaymentDetailsPanel({ call }: { call: AdminCall }) {
  const { data, reload, waiting } = useLoaded(useCallback(async () => ({
    ...(await call<{ alone: boolean; accounts: Account[] }>('GET', '/payment-details')),
    overview: await call<AdminOverview>('GET', '/pooling'),
  }), [call]));
  const { busy, run, messages } = useAction(reload);
  const [payee, setPayee] = useState('');
  const [details, setDetails] = useState('');
  const [password, setPassword] = useState('');
  if (!data) return waiting;
  const { config, suppliers } = data.overview;
  const labs = config.buyingModel === 'labs_import';
  const nameOf = (p: string) => (p === 'importer' ? `The importer${config.importer.name && `, ${config.importer.name}`}` : p === 'helixpool' ? 'HelixPool, for its fee' : suppliers.find((s) => `supplier:${s.id}` === p)?.name ?? p);
  const chosen = payee || (labs ? 'helixpool' : 'importer');
  return (
    <div className="space-y-4 max-w-3xl">
      <div><h1 className="font-display text-xl font-bold">Bank details labs pay into</h1><p className="text-sm text-slate-700">One person enters them, another checks them against the bank’s own paper and approves. Quotes already sent never change.</p></div>
      {messages}
      {data.accounts.length === 0 && <Notice kind="warn">None yet. You need {labs ? 'the supplier’s and HelixPool’s' : 'the importer’s'} details before you can send a quote.</Notice>}
      <ul className="space-y-3">
        {data.accounts.map((a) => (
          <li key={a.id} className={`${cardClass} space-y-2 text-sm`}>
            <p className="font-semibold">{nameOf(a.payee)}: {a.status === 'approved' ? 'in use' : 'waiting for approval'}</p>
            <p className="whitespace-pre-wrap break-words">{a.details}</p>
            <p className="text-slate-600">Entered by {a.createdByName}, {closingTime(a.createdAt)}{a.approvedByName && `. Approved by ${a.approvedByName}`}</p>
            {a.status === 'pending' && (a.mine && !data.alone ? <p>Someone else on the team must approve this.</p> : (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Your password"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} /></Field>
                <button type="button" disabled={busy || !password} className={primaryClass} onClick={() => void run(async () => { await call('POST', `/payment-details/${a.id}/approve`, { password }); setPassword(''); }, 'Approved. New quotes will use these details.')}>I checked them, approve</button>
              </div>
            ))}
            {a.status === 'pending' && <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => call('POST', `/payment-details/${a.id}/discard`), 'Discarded.')}>Discard</button>}
          </li>
        ))}
      </ul>
      <form className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); void run(async () => { await call('POST', '/payment-details', { payee: chosen, details }); setDetails(''); }, 'Saved. It is used once approved.'); }}>
        <h2 className="font-semibold">Add or replace</h2>
        <Field label="Who is paid">
          <select value={chosen} onChange={(e) => setPayee(e.target.value)} className={inputClass}>
            <option value="importer">{nameOf('importer')}</option><option value="helixpool">{nameOf('helixpool')}</option>
            {labs && suppliers.filter((s) => s.approved).map((s) => <option key={s.id} value={`supplier:${s.id}`}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Bank, branch, account name, account number, SWIFT code"><textarea required rows={4} value={details} onChange={(e) => setDetails(e.target.value)} className={inputClass} /></Field>
        <button type="submit" disabled={busy} className={primaryClass}>Save for approval</button>
      </form>
    </div>
  );
}

interface LogRow { id: number; staffName: string; action: string; detail: string; createdAt: string }
export function TeamPanel({ call, me, onMe }: { call: AdminCall; me: StaffDto; onMe: (staff: StaffDto) => void }) {
  const { data, reload, waiting } = useLoaded(useCallback(() => call<{ staff: StaffDto[]; log: LogRow[] }>('GET', '/team'), [call]));
  const { busy, run, messages } = useAction(reload);
  const [form, setForm] = useState({ name: '', email: '' });
  const [temporary, setTemporary] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  if (!data) return waiting;
  const owner = me.role === 'owner';
  const change = (id: number, action: string, done: string) => run(async () => setTemporary((await call<{ temporaryPassword: string }>('POST', `/team/${id}/${action}`)).temporaryPassword), done);
  return (
    <div className="space-y-5 max-w-3xl">
      <h1 className="font-display text-xl font-bold">Team</h1>
      {messages}
      {temporary && <Notice kind="info">Temporary password: <strong className="font-mono">{temporary}</strong>. Give it in person or by phone. They choose their own when they first sign in.</Notice>}
      {!me.secondStep && (
        <section className={`${cardClass} space-y-3 text-sm`}>
          <h2 className="font-semibold">Protect your own sign-in</h2>
          <p>Add a second step with an authenticator app, so a stolen password is not enough.</p>
          {!secret ? <button type="button" className={primaryClass} disabled={busy} onClick={() => void run(async () => setSecret((await call<{ secret: string }>('POST', '/second-step/start')).secret))}>Turn on the second step</button> : (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await call('POST', '/second-step/confirm', { code }); onMe({ ...me, secondStep: true }); }, 'The second step is on.'); }}>
              <p>In your authenticator app choose "Enter a setup key" and type: <strong className="font-mono break-all">{secret}</strong></p>
              <div className="flex flex-wrap items-end gap-2"><Field label="Code it shows"><input required inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} className={inputClass} /></Field><button type="submit" disabled={busy} className={primaryClass}>Confirm</button></div>
            </form>
          )}
        </section>
      )}
      <ul className="space-y-2">
        {data.staff.map((s) => (
          <li key={s.id} className={`${cardClass} flex flex-wrap items-center justify-between gap-3 text-sm`}>
            <div><p className="font-semibold">{s.name}{s.role === 'owner' && ', owner'}{!s.active && ', switched off'}</p><p>{s.email}</p><p className="text-slate-600">{s.secondStep ? 'Second step on' : 'Password only'}</p></div>
            {owner && s.id !== me.id && (
              <div className="flex flex-wrap gap-2">
                <ConfirmButton disabled={busy} label="Reset sign-in" confirmLabel="Reset it" onConfirm={() => void change(s.id, 'reset', 'Reset.')} />
                <ConfirmButton disabled={busy} label={s.active ? 'Switch off' : 'Switch on'} confirmLabel={s.active ? 'Switch off' : 'Switch on'} onConfirm={() => void change(s.id, s.active ? 'off' : 'on', 'Saved.')} />
                {s.role !== 'owner' && <ConfirmButton disabled={busy} label="Make owner" confirmLabel="Make owner" onConfirm={() => void change(s.id, 'owner', 'Saved.')} />}
              </div>
            )}
          </li>
        ))}
      </ul>
      {owner && (
        <form className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); void run(async () => { setTemporary((await call<{ temporaryPassword: string }>('POST', '/team', form)).temporaryPassword); setForm({ name: '', email: '' }); }, 'Added.'); }}>
          <h2 className="font-semibold">Add a person</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Name"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} /></Field>
            <Field label="Email"><input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} /></Field>
          </div>
          <button type="submit" disabled={busy} className={primaryClass}>Add</button>
        </form>
      )}
      <section className={`${cardClass} text-sm`}>
        <h2 className="font-semibold mb-2">Who changed what</h2>
        {data.log.length === 0 ? <p>Nothing yet.</p> : (
          <ol className="max-h-96 overflow-y-auto divide-y divide-slate-100" tabIndex={0} aria-label="Staff log">
            {data.log.map((r) => <li key={r.id} className="py-2"><span className="text-slate-600">{closingTime(r.createdAt)}</span> <strong>{r.staffName}</strong> <span className="font-mono break-all">{r.action} {r.detail !== '{}' && r.detail}</span></li>)}
          </ol>
        )}
      </section>
    </div>
  );
}
