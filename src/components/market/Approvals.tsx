import { useState } from 'react';
import type { ApprovalKind } from '../../lib/controlled';
import type { ApprovalsView } from '../../lib/marketService';
import { day } from '../../lib/poolFormatting';
import { cardClass, Field, inputClass, Notice, primaryClass, quietClass, secondaryClass, useAction } from '../ui';
import { FileButton, FileField, type FileContent, type FilePick } from './Parts';

type Mine = ApprovalsView['approvals'][number];
const WORDS: Record<Mine['status'], string> = { pending: 'Waiting for our check', approved: 'Approved', declined: 'Not accepted' };

/**
 * Papers an institution or a seller holds for material that can harm people: living and genetic material,
 * controlled chemicals, radioactive material, and testing patients. Our team looks at every one by hand.
 */
export function Approvals({ view, side, onApply, onFile, onDone }: {
  view: ApprovalsView;
  side: 'lab' | 'seller';
  onApply: (body: Record<string, unknown>) => Promise<unknown>;
  onFile: (id: number) => Promise<FileContent>;
  onDone: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState<ApprovalKind | ''>('');
  const apply = useAction(onDone);
  const verb = side === 'lab' ? 'order' : 'supply';
  return (
    <section className={`${cardClass} space-y-4`}>
      <div>
        <h2 className="font-semibold">Approvals for controlled material</h2>
        <p className="text-sm text-slate-700">
          Some reagents and genetic materials can harm people, animals or crops. Only institutions whose own papers we have seen may {verb} them here.
          Everything else needs none of this. We keep your papers private and never pass the file on.
        </p>
      </div>
      {apply.messages}
      <ul className="space-y-3">
        {view.kinds.map((k) => {
          const mine = view.approvals.filter((a) => a.kind === k.kind);
          const live = mine.find((a) => a.live);
          const waiting = mine.find((a) => a.status === 'pending');
          const last = mine[0];
          return (
            <li key={k.kind} className="border border-slate-200 rounded-lg p-3 space-y-2 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{k.title}</p>
                  <p className="text-slate-600">{k.holder} Issued by the {k.authority}.</p>
                </div>
                <p className={live ? 'text-emerald-800 font-medium' : waiting ? 'text-slate-700' : 'text-slate-600'}>
                  {live ? `Approved${live.expiresOn ? ` until ${day(live.expiresOn)}` : ''}` : waiting ? WORDS.pending : last ? WORDS[last.status] : 'Not applied for'}
                </p>
              </div>
              {live?.soon && <Notice kind="warn">This ends on {day(live.expiresOn)}. Send the renewal now, so your orders do not stop.</Notice>}
              {last?.status === 'declined' && last.note && <Notice kind="warn">{last.note}</Notice>}
              {mine.length > 0 && (
                <ul className="text-slate-600 space-y-1">
                  {mine.map((a) => (
                    <li key={a.id} className="flex flex-wrap gap-x-3">
                      <span>{a.reference}, {a.authority}{a.expiresOn && `, ends ${day(a.expiresOn)}`} ({WORDS[a.status]})</span>
                      {a.fileId > 0 && <FileButton label="Open the file" open={() => onFile(a.fileId)} />}
                    </li>
                  ))}
                </ul>
              )}
              {open === k.kind
                ? (
                  <ApplyForm
                    kind={k} busy={apply.busy}
                    onCancel={() => setOpen('')}
                    onSend={(body) => void apply.run(async () => { await onApply(body); setOpen(''); }, 'Thank you. Our team will look at it, usually within two working days.')}
                  />
                )
                : <button type="button" className={live ? quietClass : secondaryClass} onClick={() => setOpen(k.kind)}>{live ? 'Send a renewal' : mine.length ? 'Send it again' : 'Apply'}</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ApplyForm({ kind, busy, onCancel, onSend }: {
  kind: ApprovalsView['kinds'][number]; busy: boolean; onCancel: () => void; onSend: (body: Record<string, unknown>) => void;
}) {
  const [form, setForm] = useState({ person: '', role: '', authority: kind.authority, reference: '', expiresOn: '' });
  const [letter, setLetter] = useState<FilePick>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const field = (key: keyof typeof form, label: string, hint?: string) => (
    <Field label={label} hint={hint}><input required={key !== 'expiresOn'} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} /></Field>
  );
  return (
    <form
      className="space-y-3 border-t border-slate-200 pt-3"
      onSubmit={(e) => { e.preventDefault(); onSend({ kind: kind.kind, ...form, letter }); }}
    >
      <p className="text-slate-700">{kind.asks}</p>
      <div className="grid sm:grid-cols-2 gap-3">
        {field('person', 'Person responsible', 'The biosafety officer, laboratory manager or head.')}
        {field('role', 'Their position')}
        {field('authority', 'Who issued it')}
        {field('reference', 'Number or reference')}
        <Field label="Ends on" hint="Leave it empty if it has no end date.">
          <input type="date" value={form.expiresOn} onChange={(e) => set({ expiresOn: e.target.value })} className={inputClass} />
        </Field>
        <FileField label="The approval itself" hint="A PDF or a photo, up to 5 MB." onPick={setLetter} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !letter} className={primaryClass}>Send it to us</button>
        <button type="button" className={quietClass} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
