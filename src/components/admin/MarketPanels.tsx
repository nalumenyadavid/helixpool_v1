import React, { useCallback, useState } from 'react';
import { COUNTRIES, ORDER_LABELS, scoreText, today, type DistributorStatus } from '../../lib/market';
import type { MarketPlan, StaffOverview, StaffShelf } from '../../lib/marketService';
import { TEMPERATURE_LABELS, TEMPERATURES } from '../../lib/poolingEngine';
import { count, day } from '../../lib/poolFormatting';
import { OUTCOME_LABELS, REMEDY_LABELS } from '../../lib/trust';
import { FileButton, FileField, FileList, PromiseText, type FileContent, type FilePick } from '../market/Parts';
import type { AdminCall } from '../AdminConsoleView';
import { QuoteForm } from '../market/QuoteForm';
import { cardClass, ConfirmButton, Field, inputClass, Notice, primaryClass, quietClass, secondaryClass, useAction } from '../ui';
import { useLoaded } from './StaffPanels';

type Request = StaffOverview['requests'][number];
type Firm = StaffOverview['distributors'][number];
type Run = ReturnType<typeof useAction>['run'];
const check = 'size-6 shrink-0 accent-emerald-700';
const useOverview = (call: AdminCall) => {
  const loaded = useLoaded(useCallback(() => call<StaffOverview>('GET', '/market'), [call]));
  return { ...loaded, ...useAction(loaded.reload) };
};

/** Nothing dangerous has gone out yet. Staff read the item, then release it or stop it. */
function HeldRequest({ r, call, busy, run }: { r: Request; call: AdminCall; busy: boolean; run: Run }) {
  const [why, setWhy] = useState('');
  return (
    <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 space-y-2">
      <p><strong>Held:</strong> {r.heldReason}</p>
      <p className="text-slate-700">Read the items and the lab’s approvals before you send it. {r.contact.institution}.</p>
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => call('POST', `/market/requests/${r.id}/clear`, { action: 'send' }), 'Sent to the sellers.')}>I checked it. Send it</button>
        <Field label="Why we cannot send it" className="grow max-w-md"><input value={why} onChange={(e) => setWhy(e.target.value)} className={inputClass} /></Field>
        <ConfirmButton label="Stop this request" confirmLabel="Stop it and tell the lab" disabled={busy || why.trim() === ''} className={quietClass} onConfirm={() => void run(() => call('POST', `/market/requests/${r.id}/clear`, { action: 'stop', note: why }), 'The lab has been told.')} />
      </div>
    </div>
  );
}

/** Papers labs and sellers hold for controlled material. Staff look at the file itself, then record it. */
export function ApprovalsPanel({ call }: { call: AdminCall }) {
  const { data, waiting, busy, run, messages } = useOverview(call);
  const [ends, setEnds] = useState<Record<number, string>>({});
  const [why, setWhy] = useState<Record<number, string>>({});
  if (!data) return waiting;
  const waitingOnes = data.approvals.filter((a) => a.status === 'pending');
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold">Approvals for controlled material</h1>
        <p className="text-sm text-slate-700">{waitingOnes.length ? `${count(waitingOnes.length, 'approval')} ${waitingOnes.length === 1 ? 'is' : 'are'} waiting for you.` : 'Nothing is waiting.'} Only institutions and sellers with a live approval can order or supply living and genetic material, controlled chemicals, radioactive material, or diagnostic items. Open the file and check the number with the authority before you approve it.</p>
      </div>
      {messages}
      <ul className="space-y-3">
        {data.approvals.map((a) => (
          <li key={a.id} className={`${cardClass} space-y-2 text-sm`}>
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">{a.who} ({a.holder === 'lab' ? 'lab' : 'seller'})</h2>
                <p>{a.title}. {a.reference}, {a.authority}.</p>
                <p className="text-slate-600">{a.person}, {a.role}. Sent {day(a.createdAt)}{a.expiresOn && `. Ends ${day(a.expiresOn)}`}{a.checkedOn && `. Checked ${day(a.checkedOn)}`}.</p>
              </div>
              <p className={a.live ? 'text-emerald-800 font-medium' : ''}>{a.live ? 'Live' : a.status === 'pending' ? 'Waiting' : a.status === 'declined' ? 'Not accepted' : 'Ended'}</p>
            </div>
            {a.note && <p className="text-slate-700">{a.note}</p>}
            {a.fileId > 0 && <FileButton label="Open the approval" open={() => call<FileContent>('GET', `/market/files/${a.fileId}`)} />}
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Ends on" className="w-44"><input type="date" value={ends[a.id] ?? a.expiresOn} onChange={(e) => setEnds({ ...ends, [a.id]: e.target.value })} className={inputClass} /></Field>
              <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => call('POST', `/market/approvals/${a.id}`, { action: 'approved', expiresOn: ends[a.id] ?? a.expiresOn, note: why[a.id] ?? a.note }), `${a.who} is approved.`)}>I checked it. Approve</button>
              <Field label="Note to them" className="grow max-w-md"><input value={why[a.id] ?? ''} onChange={(e) => setWhy({ ...why, [a.id]: e.target.value })} className={inputClass} /></Field>
              <button type="button" disabled={busy || (why[a.id] ?? '').trim() === ''} className={quietClass} onClick={() => void run(() => call('POST', `/market/approvals/${a.id}`, { action: 'declined', note: why[a.id] }), 'Noted.')}>Do not accept</button>
              <ConfirmButton label="Remove" confirmLabel="Remove it" disabled={busy} className={quietClass} onConfirm={() => void run(() => call('POST', `/market/approvals/${a.id}`, { action: 'removed' }))} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RequestsPanel({ call }: { call: AdminCall }) {
  const { data, waiting, busy, run, messages } = useOverview(call);
  const [all, setAll] = useState(false);
  if (!data) return waiting;
  const todo = data.requests.filter((r) => r.todo.length);
  const shown = all ? data.requests : todo;
  return (
    <div className="space-y-4">
      <div><h1 className="font-display text-xl font-bold">Quote requests</h1><p className="text-sm text-slate-700">{todo.length ? `${count(todo.length, 'request')} ${todo.length === 1 ? 'needs' : 'need'} you.` : 'Nothing needs you now.'} The rest runs by itself: sending, reminders after one and two working days, asking more sellers when fewer than two quotes came, and telling the lab.</p></div>
      {messages}
      <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className={check} />Show finished and waiting requests too ({data.requests.length} in all)</label>
      <ul className="space-y-3">{shown.map((r) => <RequestCard key={r.id} r={r} call={call} busy={busy} run={run} />)}</ul>
    </div>
  );
}

function RequestCard({ r, call, busy, run }: { r: Request; call: AdminCall; busy: boolean; run: Run }) {
  const [options, setOptions] = useState<MarketPlan['options'] | null>(null);
  const [typing, setTyping] = useState<number | null>(null);
  return (
    <li className={`${cardClass} space-y-3 text-sm`}>
      <div className="flex flex-wrap justify-between gap-2">
        <div><h2 className="text-base font-semibold">{r.code}, {r.contact.institution}, {r.city}</h2><p>{r.items.map((i) => `${i.quantity} × ${i.productName}${i.brand && ` (${i.brand})`}`).join(', ')}</p><p className="text-slate-600">{r.contact.name}, {r.contact.phone}, {r.contact.email}. Answers due {day(r.replyBy)}.</p></div>
        {r.status === 'closed' && <p>Closed</p>}
      </div>
      {r.todo.length > 0 && <Notice kind="warn">{r.todo.join('. ')}.{!r.verified && ' Use the Labs tab.'}{r.missing.length > 0 && ` No seller for: ${r.missing.join(', ')}.`}</Notice>}
      {r.status === 'open' && r.heldReason && <HeldRequest r={r} call={call} busy={busy} run={run} />}
      <ul className="space-y-2">
        {r.invites.map((i) => (
          <li key={i.id} className="border border-slate-200 rounded-lg p-3 space-y-2">
            <p><strong>{i.sellerName}</strong>{!i.distributorId && ', the maker'}: {i.status === 'quoted' ? `quoted ${i.total}` : i.status === 'declined' ? `declined, ${i.declineReason}${i.referral && `. Suggests ${i.referral}`}` : i.status === 'queued' ? 'not sent' : `${i.status === 'viewed' ? 'opened' : 'sent'} by ${i.channel}`}. {[i.phone, i.email].filter(Boolean).join(', ')}</p>
            {i.message && r.status === 'open' && (
              <>
                <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">{i.sentAt ? 'Reminder to send by hand' : 'Message to send by hand'}</summary><p className="whitespace-pre-wrap break-words bg-slate-50 border border-slate-200 rounded-lg p-3">{i.message.body}</p></details>
                <div className="flex flex-wrap gap-2">
                  {i.phone && <a target="_blank" rel="noreferrer" className={secondaryClass} href={`https://wa.me/${i.phone.replace(/\D/g, '')}?text=${encodeURIComponent(i.message.body)}`}>Open in WhatsApp</a>}
                  {i.email && <a className={secondaryClass} href={`mailto:${encodeURIComponent(i.email)}?subject=${encodeURIComponent(i.message.subject)}&body=${encodeURIComponent(i.message.body)}`}>Open in email</a>}
                  <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => call('POST', `/market/invites/${i.id}`, { action: 'sent' }), 'Noted.')}>I sent it</button>
                  <button type="button" className={quietClass} onClick={() => setTyping(typing === i.id ? null : i.id)}>{typing === i.id ? 'Cancel' : 'Type in their quote'}</button>
                  <ConfirmButton label="Replace the link" confirmLabel="Stop the old link" disabled={busy} className={quietClass} onConfirm={() => void run(() => call('POST', `/market/invites/${i.id}`, { action: 'new_link' }), 'The old link no longer works. Send the message again.')} />
                </div>
                {typing === i.id && <QuoteForm items={r.items.filter((x) => i.itemIds.includes(x.id))} quote={null} label="Save their quote" onSend={async (quote) => { await call('POST', `/market/invites/${i.id}/quote`, { quote }); setTyping(null); await run(async () => undefined, 'Saved, and the lab was told.'); }} />}
              </>
            )}
          </li>
        ))}
      </ul>
      {r.orders.map((o) => <div key={o.id}><p><strong>{o.code}</strong> from {o.sellerName}: {ORDER_LABELS[o.status]}{o.promisedOn && `, promised ${day(o.promisedOn)}`}.{o.problem && o.status === 'delivered' && ` Problem: ${o.problem}. ${o.problemSettled ? 'Settled.' : o.problemReply ? `Seller: ${o.problemReply}` : 'No answer from the seller yet.'}`}</p>
        {o.claim && <p>The lab wants: {REMEDY_LABELS[o.claim.wants].toLowerCase()}. {o.promised ? 'Promised' : 'No written promise. Asked for'} an answer by {day(o.claim.answerBy)} and a remedy by {day(o.claim.fixBy)}.{o.claim.plan && ` The seller will ${REMEDY_LABELS[o.claim.plan].toLowerCase()} by ${day(o.claim.planOn)}.`}{o.claim.outcome && ` ${OUTCOME_LABELS[o.claim.outcome]} on ${day(o.claim.settledOn)}.`}</p>}
        <FileList files={o.files} open={(id) => call<FileContent>('GET', `/market/files/${id}`)} /></div>)}
      {r.status === 'open' && (r.allowMore ? (
        options === null
          ? <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => setOptions((await call<MarketPlan>('POST', `/market/requests/${r.id}/plan`)).options.filter((o) => !r.invites.some((i) => i.distributorId === o.distributorId))))}>Find more sellers</button>
          : options.length === 0 ? <p>No other approved distributor covers this list. Add one under Distributors.</p>
            : <div className="flex flex-wrap gap-2">{options.map((o) => <button key={o.distributorId} type="button" disabled={busy} className={secondaryClass} onClick={() => void run(async () => { await call('POST', `/market/requests/${r.id}/ask`, { distributorIds: [o.distributorId] }); setOptions(null); }, `${o.name} was added.`)}>Ask {o.name} for {count(o.itemIds.length, 'item')}</button>)}</div>
      ) : <p className="text-slate-600">The lab did not allow us to ask other sellers.</p>)}
    </li>
  );
}

const STATUS: Record<DistributorStatus, string> = { to_contact: 'Not contacted', pending: 'Wants to join', approved: 'Live', paused: 'Paused' };
const EMPTY = { name: '', city: '', countries: ['Uganda'], contactName: '', email: '', phone: '', website: '', about: '', generalSupplies: false, notes: '', agreedOn: '', planFeeUsd: 0, planUntil: '', promiseBy: '' };

export function DistributorsPanel({ call }: { call: AdminCall }) {
  const { data, waiting, busy, run, messages } = useOverview(call);
  const [adding, setAdding] = useState(false);
  if (!data) return waiting;
  const order: DistributorStatus[] = ['pending', 'to_contact', 'approved', 'paused'];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-display text-xl font-bold">Distributors</h1><p className="text-sm text-slate-700">A distributor gets requests once they agreed, accepted the promise on faulty goods, one brand is checked, and you approve them. They can also sign up themselves at <a className="underline underline-offset-4" href="#/join">the join page</a>.</p></div>
        <button type="button" className={primaryClass} onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : 'Add a distributor'}</button>
      </div>
      {messages}
      {adding && <div className={cardClass}><FirmForm start={EMPTY} busy={busy} onSave={(f) => void run(async () => { await call('POST', '/market/distributors', f); setAdding(false); }, 'Added. Contact them, then record their agreement.')} /></div>}
      <ul className="space-y-3">{[...data.distributors].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status)).map((d) => <FirmCard key={d.id} d={d} call={call} busy={busy} run={run} />)}</ul>
    </div>
  );
}

function FirmForm({ start, full, signed, busy, onSave }: { start: typeof EMPTY; full?: boolean; signed?: boolean; busy: boolean; onSave: (f: typeof EMPTY) => void }) {
  const [f, setF] = useState(start);
  const text = (key: 'name' | 'city' | 'contactName' | 'email' | 'phone' | 'website' | 'about' | 'notes' | 'agreedOn' | 'planUntil' | 'promiseBy', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => <Field label={label} hint={hint}><input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} className={inputClass} {...props} /></Field>;
  return (
    <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {text('name', 'Company', { required: true })}{text('contactName', 'Contact person')}{text('email', 'Email', { type: 'email' })}{text('phone', 'WhatsApp or phone', { type: 'tel' })}{text('city', 'City')}{text('website', 'Website', { type: 'url', placeholder: 'https://' })}
        {text('about', 'What they sell')}{text('notes', 'Private notes')}
        {full && <>{text('agreedOn', 'They agreed to our terms on', { type: 'date', max: today() })}<Field label="Monthly plan (USD)"><input type="number" min={0} max={5000} step="any" value={f.planFeeUsd} onChange={(e) => setF({ ...f, planFeeUsd: Number(e.target.value) })} className={inputClass} /></Field>{text('planUntil', 'Plan or free time ends', { type: 'date' }, 'Leave it empty. It fills in after the free orders.')}{signed ? null : text('promiseBy', 'Signed the promise on paper, by', {}, 'Only if they signed it on that day. Keep the paper.')}</>}
      </div>
      <div className="flex flex-wrap gap-x-6">
        {COUNTRIES.map((c) => <label key={c} className="flex items-center gap-3 min-h-11"><input type="checkbox" checked={f.countries.includes(c)} onChange={(e) => setF({ ...f, countries: e.target.checked ? [...f.countries, c] : f.countries.filter((x) => x !== c) })} className={check} />{c}</label>)}
        <label className="flex items-center gap-3 min-h-11"><input type="checkbox" checked={f.generalSupplies} onChange={(e) => setF({ ...f, generalSupplies: e.target.checked })} className={check} />Sells general lab supplies</label>
      </div>
      <button type="submit" disabled={busy} className={primaryClass}>Save</button>
    </form>
  );
}

function planWords(p: Firm['plan']) {
  const sold = p.won ? `${count(p.won, 'order')} won${p.soldUsd ? `, about $${p.soldUsd.toLocaleString('en-GB')}` : ''}. ` : '';
  return sold + { free: p.feeUsd ? `Free for ${count(p.left, 'more order')}.` : '', notice: p.until ? `Free until ${day(p.until)}, then $${p.feeUsd} a month.` : 'Enough orders won. Their 30 days of notice start now.', paid: `Paid until ${day(p.until)}.`, ended: `Plan ended ${day(p.until)}.` }[p.state];
}

function FirmCard({ d, call, busy, run }: { d: Firm; call: AdminCall; busy: boolean; run: Run }) {
  const [b, setB] = useState({ brand: '', proof: '', expiresOn: '', letter: null as FilePick });
  const [ends, setEnds] = useState<Record<number, string>>({});
  const [n, setN] = useState(0);
  const [link, setLink] = useState('');
  const getLink = (renew: boolean) => void run(async () => setLink((await call<{ url: string }>('POST', `/market/distributors/${d.id}/link`, { renew })).url), renew ? 'The old link no longer works.' : '');
  const todo = [!d.agreedOn && 'record the day they agreed', !d.email && !d.phone && 'add an email or phone', !d.promise && 'get their promise on faulty goods', !d.generalSupplies && !d.brands.some((x) => x.live) && 'check the proof for one brand'].filter(Boolean);
  return (
    <li className={`${cardClass} space-y-3 text-sm`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{d.name} <span className="font-normal text-slate-600">{STATUS[d.status]}</span></h2>
          <p>{[d.contactName, d.phone, d.email, d.city, d.countries.join(' and ')].filter(Boolean).join(', ')}</p>
          {d.status === 'approved' && <p>{scoreText(d.score)}. {planWords(d.plan)}</p>}
          {d.promise ? <details><summary className="min-h-11 flex items-center cursor-pointer underline underline-offset-4">Promise on faulty goods accepted {d.promise.how === 'paper' ? 'on paper ' : ''}by {d.promise.by}, {day(d.promise.at)}{!d.promiseCurrent && ' (older wording)'}</summary><PromiseText text={d.promise.text} /></details> : d.status !== 'to_contact' && <p className="text-amber-900">Has not accepted the promise on faulty goods. Send them their private link.</p>}
          {d.notes && <p className="text-slate-600">{d.notes}</p>}
        </div>
        {d.status === 'approved'
          ? <ConfirmButton label="Pause" confirmLabel="Stop new requests" disabled={busy} onConfirm={() => void run(() => call('POST', `/market/distributors/${d.id}/status`, { status: 'paused' }), 'Paused.')} />
          : <button type="button" disabled={busy || todo.length > 0} className={primaryClass} onClick={() => void run(() => call('POST', `/market/distributors/${d.id}/status`, { status: 'approved' }), `${d.name} now gets requests.`)}>Approve</button>}
      </div>
      {d.status !== 'approved' && todo.length > 0 && <p className="text-amber-900">Before you approve: {todo.join(', ')}.</p>}
      {d.status === 'approved' && !d.live && <Notice kind="warn">They get no requests, because {d.plan.state === 'ended' ? 'their plan has ended' : 'contact details or their agreement are missing'}.</Notice>}
      {d.plan.feeUsd > 0 && ['notice', 'ended', 'paid'].includes(d.plan.state) && <ConfirmButton label={`Record a payment of $${d.plan.feeUsd}`} confirmLabel="I see it in the bank. Add 30 days" tone="go" disabled={busy} onConfirm={() => void run(() => call('POST', `/market/distributors/${d.id}/plan`), 'Plan extended by 30 days.')} />}
      <ul className="space-y-1">
        {d.brands.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-x-3 border-b border-slate-100 pb-1">
            <span className="flex-1 min-w-48 break-words"><strong>{x.brand}</strong>. {x.proof} {x.checkedOn && <span className={x.live ? 'text-emerald-800' : 'text-red-800'}>Checked {day(x.checkedOn)}.</span>}{x.expiresOn && <span className={x.soon ? 'font-medium text-amber-900' : ''}> {x.live || !x.checkedOn ? 'Valid until' : 'Ended'} {day(x.expiresOn)}.</span>} {x.fileId > 0 && <FileButton label="Open the letter" open={() => call<FileContent>('GET', `/market/files/${x.fileId}`)} />}</span>
            {!x.checkedOn && <Field label="Ends on, if the proof says so"><input type="date" min={today()} value={ends[x.id] ?? x.expiresOn} onChange={(e) => setEnds({ ...ends, [x.id]: e.target.value })} className={inputClass} /></Field>}
            {!x.checkedOn && <button type="button" disabled={busy} className={secondaryClass} onClick={() => void run(() => call('POST', `/market/brands/${x.id}`, { checked: true, expiresOn: ends[x.id] ?? x.expiresOn }), `${x.brand} is checked.`)}>I checked the proof</button>}
            <ConfirmButton label="Remove" confirmLabel={`Remove ${x.brand}`} disabled={busy} className={quietClass} onConfirm={() => void run(() => call('POST', `/market/brands/${x.id}`, { remove: true }))} />
          </li>
        ))}
      </ul>
      <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Add a brand</summary>
        <form className="flex flex-wrap items-end gap-3 pt-1" onSubmit={(e) => { e.preventDefault(); void run(() => call('POST', `/market/distributors/${d.id}/brands`, b), 'Added. Check the proof next.').then((ok) => { if (ok) { setB({ brand: '', proof: '', expiresOn: '', letter: null }); setN(n + 1); } }); }}>
          <Field label="Brand"><input required value={b.brand} onChange={(e) => setB({ ...b, brand: e.target.value })} className={inputClass} /></Field>
          <Field label="Proof: link, or letter date and signer" className="flex-1 min-w-56"><input required value={b.proof} onChange={(e) => setB({ ...b, proof: e.target.value })} className={inputClass} /></Field>
          <Field label="Ends on"><input type="date" min={today()} value={b.expiresOn} onChange={(e) => setB({ ...b, expiresOn: e.target.value })} className={inputClass} /></Field>
          <FileField key={n} label="Letter, optional" onPick={(letter) => setB((old) => ({ ...old, letter }))} />
          <button type="submit" disabled={busy} className={secondaryClass}>Add</button>
        </form>
      </details>
      <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">Edit details and agreement</summary><div className="pt-1"><FirmForm full signed={Boolean(d.promise)} start={{ ...EMPTY, ...d }} busy={busy} onSave={(f) => void run(() => call('PATCH', `/market/distributors/${d.id}`, f), 'Saved.')} /></div></details>
      {d.status !== 'to_contact' && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy} className={secondaryClass} onClick={() => getLink(false)}>Show their private link</button>
          <ConfirmButton label="Replace it" confirmLabel="Stop the old link" disabled={busy} className={quietClass} onConfirm={() => getLink(true)} />
          {link && <input readOnly aria-label="Private link" value={link} onFocus={(e) => e.target.select()} className={`${inputClass} font-mono`} />}
        </div>
      )}
    </li>
  );
}

export function ResultsPanel({ call }: { call: AdminCall }) {
  const { data, waiting } = useOverview(call);
  if (!data) return waiting;
  return (
    <div className="space-y-4 max-w-3xl">
      <div><h1 className="font-display text-xl font-bold">Results</h1><p className="text-sm text-slate-700">Go on when most lines reach the first number after about 30 requests. Stop and rethink if they stay at the second.</p></div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm tabular-nums">
        <thead><tr className="border-b border-slate-400"><th className="py-2 pr-4">Measure</th><th className="py-2 pr-4">Now</th><th className="py-2 pr-4">Go on</th><th className="py-2 pr-4">Stop</th><th className="py-2">So far</th></tr></thead>
        <tbody>{data.results.map((r) => {
          const good = r.value !== null && (r.lowIsGood ? r.value <= r.go : r.value >= r.go);
          const bad = r.value !== null && (r.lowIsGood ? r.value >= r.stop : r.value < r.stop);
          const show = (n: number) => `${n}${r.unit === '%' ? '%' : ` ${r.unit}`}`;
          return <tr key={r.label} className="border-b border-slate-200"><th scope="row" className="py-3 pr-4 font-medium">{r.label}</th><td className={`py-3 pr-4 font-bold ${good ? 'text-emerald-800' : bad ? 'text-red-800' : ''}`}>{r.value === null ? 'Too early' : show(r.value)}</td><td className="py-3 pr-4">{show(r.go)} {r.lowIsGood ? 'or less' : 'or more'}</td><td className="py-3 pr-4">{r.lowIsGood ? `${show(r.stop)} or more` : `under ${show(r.stop)}`}</td><td className="py-3 text-slate-600">{r.detail}</td></tr>;
        })}</tbody>
      </table></div>
    </div>
  );
}

export function ShelfPanel({ call }: { call: AdminCall }) {
  const { data, reload, waiting } = useLoaded(useCallback(() => call<StaffShelf>('GET', '/market/shelf'), [call]));
  const { busy, run, messages } = useAction(reload);
  const blank = { name: '', group: '', packs: '', makers: '', use: '', temperature: 'unknown' };
  const [f, setF] = useState(blank);
  const [query, setQuery] = useState('');
  if (!data) return waiting;
  const shown = data.items.filter((i) => `${i.name} ${i.group}`.toLowerCase().includes(query.toLowerCase()));
  const text = (key: 'name' | 'packs' | 'makers' | 'use', label: string, hint?: string, required = false) => <Field label={label} hint={hint}><input required={required} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} className={inputClass} /></Field>;
  return (
    <div className="space-y-4">
      <div><h1 className="font-display text-xl font-bold">Marketplace items</h1><p className="text-sm text-slate-700">{data.items.length} items on the shelf. Prices come from distributors’ own lists, so you never type them here.</p></div>
      {messages}
      <form className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); void run(() => call('POST', '/market/shelf', f), `${f.name} is in the marketplace.`).then((ok) => ok && setF(blank)); }}>
        <h2 className="font-semibold">Add an item</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {text('name', 'Item, without a brand', undefined, true)}
          <Field label="Category"><select required value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} className={inputClass}><option value="" disabled>Choose one</option>{data.groups.map((g) => <option key={g}>{g}</option>)}</select></Field>
          {text('packs', 'Pack sizes', 'Separate them with commas, such as 100 g, 500 g', true)}
          {text('makers', 'Common makers', 'Separate them with commas')}
          {text('use', 'What it is for')}
          <Field label="Usual storage"><select value={f.temperature} onChange={(e) => setF({ ...f, temperature: e.target.value })} className={inputClass}>{TEMPERATURES.map((t) => <option key={t} value={t}>{TEMPERATURE_LABELS[t]}</option>)}</select></Field>
        </div>
        <button type="submit" disabled={busy} className={primaryClass}>Add to the marketplace</button>
      </form>
      <input type="search" aria-label="Search items" placeholder="Search items" value={query} onChange={(e) => setQuery(e.target.value)} className={`${inputClass} sm:max-w-xs`} />
      <ul className="border-t border-slate-200 text-sm">{shown.map((i) => (
        <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 py-1"><span><strong>{i.name}</strong> <span className="text-slate-600">{i.group}, {i.packs.join(', ')}</span></span>
          <button type="button" aria-label={`${i.addedId ? 'Remove' : 'Hide'} ${i.name}`} disabled={busy} className={quietClass} onClick={() => void run(() => call('POST', '/market/shelf/hide', { id: i.id }), `${i.name} is no longer shown.`)}>{i.addedId ? 'Remove' : 'Hide'}</button></li>
      ))}</ul>
      {data.hidden.length > 0 && <section className={`${cardClass} text-sm`}><h2 className="font-semibold">Hidden items</h2><ul>{data.hidden.map((h) => <li key={h.id} className="flex items-center justify-between gap-3">{h.name}<button type="button" disabled={busy} aria-label={`Show ${h.name} again`} className={quietClass} onClick={() => void run(() => call('POST', `/market/shelf/${h.id}/show`), `${h.name} is back.`)}>Show again</button></li>)}</ul></section>}
    </div>
  );
}
