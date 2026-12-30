import React, { useCallback, useState } from 'react';

const button = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';
export const primaryClass = `${button} text-white bg-emerald-700 hover:bg-emerald-800`;
export const secondaryClass = `${button} text-slate-900 bg-white border border-slate-300 hover:bg-slate-100`;
export const quietClass = `${button} px-2 text-slate-700 underline underline-offset-4 hover:text-slate-950`;
export const inputClass =
  'w-full min-h-11 px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700 disabled:bg-slate-100 disabled:text-slate-500';
export const cardClass = 'bg-white border border-slate-200 rounded-xl p-4 sm:p-5';

export function Field({ label, hint, className = '', children }: { label: string; hint?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block text-sm ${className}`}>
      <span className="block font-medium text-slate-800 mb-1">{label}</span>
      {children}
      {hint && <span className="block mt-1 text-slate-600">{hint}</span>}
    </label>
  );
}

export function Notice({ kind, children }: { kind: 'error' | 'good' | 'warn' | 'info'; children: React.ReactNode }) {
  const look = {
    error: 'bg-red-50 border-red-200 text-red-900', good: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    warn: 'bg-amber-50 border-amber-300 text-amber-950', info: 'bg-slate-100 border-slate-200 text-slate-800',
  }[kind];
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`p-3 rounded-lg border text-sm ${look}`}>{children}</div>;
}

/** Runs one action at a time and keeps its error or success message. */
export function useAction(after?: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const run = useCallback(async (action: () => Promise<unknown>, success = '') => {
    setBusy(true);
    setError('');
    setDone('');
    let ok = true;
    try {
      await action();
      setDone(success);
    } catch (err) {
      ok = false;
      setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
    }
    await after?.().catch(() => undefined);
    setBusy(false);
    return ok;
  }, [after]);
  const messages = (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {done && <Notice kind="good">{done}</Notice>}
    </>
  );
  return { busy, run, messages, setError };
}

/** Asks once more before something that is hard to take back. */
export function ConfirmButton({ label, confirmLabel, disabled, onConfirm, className = secondaryClass, tone = 'stop' }: {
  label: string; confirmLabel: string; disabled?: boolean; onConfirm: () => void; className?: string; tone?: 'stop' | 'go';
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" disabled={disabled} onClick={() => setAsking(true)} className={className}>{label}</button>;
  return (
    <span className="inline-flex flex-wrap gap-2">
      <button type="button" autoFocus disabled={disabled} onClick={() => { setAsking(false); onConfirm(); }} className={tone === 'go' ? primaryClass : `${button} text-white bg-red-700 hover:bg-red-800`}>{confirmLabel}</button>
      <button type="button" onClick={() => setAsking(false)} className={secondaryClass}>{tone === 'go' ? 'Not now' : 'Keep it'}</button>
    </span>
  );
}

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
