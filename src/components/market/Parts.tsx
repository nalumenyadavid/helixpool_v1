import { useState } from 'react';
import { scoreText, type Score } from '../../lib/market';
import type { StoredFile } from '../../lib/trust';
import { readFile } from '../../lib/receiptUpload';
import { download, Field, inputClass } from '../ui';

export interface FileContent { fileName: string; mimeType: string; contentBase64: string }
export type FilePick = FileContent | null;

/** One optional file, read when it is chosen so a file that is too large is refused at once. */
export function FileField({ label, hint, onPick }: { label: string; hint?: string; onPick: (file: FilePick) => void }) {
  const [error, setError] = useState('');
  return (
    <Field label={label} hint={error ? <span className="text-red-800">{error}</span> : hint}>
      <input type="file" accept=".pdf,image/png,image/jpeg,image/webp" className="w-full min-h-11 text-sm" onChange={(e) => {
        const file = e.target.files?.[0];
        setError('');
        onPick(null);
        if (file) void readFile(file).then(onPick, (err: Error) => { setError(err.message); e.target.value = ''; });
      }} />
    </Field>
  );
}

const save = (f: FileContent) => download(f.fileName, new Blob([Uint8Array.from(atob(f.contentBase64), (c) => c.charCodeAt(0))], { type: f.mimeType }));
export function FileButton({ label, open }: { label: string; open: () => Promise<FileContent> }) {
  const [error, setError] = useState('');
  return <><button type="button" className="min-h-11 underline underline-offset-4 text-left" onClick={() => { setError(''); void open().then(save, (e: Error) => setError(e.message)); }}>{label}</button>{error && <span className="text-red-800"> {error}</span>}</>;
}
export const FileList = ({ files, open }: { files: StoredFile[]; open: (id: number) => Promise<FileContent> }) =>
  files.length > 0 && <p className="flex flex-wrap gap-x-4">{files.map((f) => <FileButton key={f.id} label={`${f.label} (from the ${f.by})`} open={() => open(f.id)} />)}</p>;

export const PromiseText = ({ text }: { text: string }) => <ul className="list-disc pl-5 space-y-1">{text.split('\n').filter((l) => l.trim()).map((l) => <li key={l}>{l}</li>)}</ul>;
export function PromiseDetails({ text, title = 'Read the promise on faulty goods' }: { text: string; title?: string }) {
  return <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">{title}</summary><div className="pb-2"><PromiseText text={text} /></div></details>;
}
/** The words, a tick and a name. Used when joining, on the seller's page and with a first quote. */
export function PromiseForm({ text, ok, by, onChange }: { text: string; ok: boolean; by: string; onChange: (patch: { promiseOk?: boolean; promiseBy?: string }) => void }) {
  return (
    <div className="space-y-3 text-sm">
      <PromiseText text={text} />
      <Field label="Your name" className="max-w-sm"><input required value={by} onChange={(e) => onChange({ promiseBy: e.target.value })} autoComplete="name" className={inputClass} /></Field>
      <label className="flex items-start gap-3 min-h-11"><input type="checkbox" required checked={ok} onChange={(e) => onChange({ promiseOk: e.target.checked })} className="size-6 shrink-0 accent-emerald-700" /><span className="pt-0.5">We accept this promise for every order through HelixPool, and I may agree to it for the company</span></label>
    </div>
  );
}

/** The seller's record in figures. Says when there is too little to judge. */
export function Record({ s }: { s: Score }) {
  const rows: Array<[string, string]> = [
    ['Answers requests', s.answeredPct === null ? '' : `${s.answeredPct}%`], ['Within 48 working hours', s.fastPct === null ? '' : `${s.fastPct}%`],
    ['Delivers on the promised day', s.onTimePct === null ? '' : `${s.onTimePct}% of ${s.delivered} orders`], ['Cold items arrived cold', s.cold ? `${s.coldOk} of ${s.cold}` : ''],
    ['Problems put right', s.problems ? `${s.settled} of ${s.problems}` : s.delivered ? `None reported in ${s.delivered} ${s.delivered === 1 ? 'order' : 'orders'}` : ''],
  ];
  const known = rows.filter(([, v]) => v);
  if (known.length === 0) return <p className="text-slate-600">{scoreText(s)}.</p>;
  return <details><summary className="min-h-11 flex items-center cursor-pointer text-slate-700 underline underline-offset-4">{scoreText(s)}</summary><dl className="grid grid-cols-[1fr_auto] max-w-sm gap-x-6 tabular-nums">{known.map(([k, v]) => <div key={k} className="contents"><dt className="py-1 border-b border-slate-100">{k}</dt><dd className="py-1 border-b border-slate-100 text-right font-medium">{v}</dd></div>)}</dl></details>;
}

/**
 * A gentle, blinking nudge to join a pool that is already open, instead of paying for a shipment alone.
 * It stops blinking for anyone who asked their device for less movement.
 */
export function PoolNudge({ title, lines, action, onAct, busy = false }: {
  title: string; lines: string[]; action: string; onAct: () => void; busy?: boolean;
}) {
  return (
    <div className="rounded-lg border-2 border-emerald-500 bg-emerald-50 p-4 space-y-2 text-sm text-emerald-950">
      <h3 className="text-base font-semibold">{title}</h3>
      {lines.map((l) => <p key={l}>{l}</p>)}
      <button
        type="button" disabled={busy} onClick={onAct}
        className="min-h-12 px-4 rounded-lg bg-emerald-700 text-white font-semibold animate-pulse motion-reduce:animate-none hover:animate-none focus:animate-none"
      >{action}</button>
    </div>
  );
}
