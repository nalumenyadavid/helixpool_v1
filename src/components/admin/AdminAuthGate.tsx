import React, { useEffect, useState } from 'react';
import { api } from '../../services/apiService';
import type { StaffDto } from '../../server/staff';
import { Field, inputClass, Notice, primaryClass, useAction } from '../ui';

type Mode = 'login' | 'setup' | 'password';

/** Sign in, create the first account, or replace a temporary password. */
export function AdminAuthGate({ staff, onSignedIn }: { staff: StaffDto | null; onSignedIn: (staff: StaffDto) => void }) {
  const [status, setStatus] = useState<{ needsSetup: boolean; setupCodeReady: boolean } | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '', code: '', setupCode: '', current: '' });
  const { busy, run, messages, setError } = useAction();
  useEffect(() => { api<{ needsSetup: boolean; setupCodeReady: boolean }>('GET', '/admin/status').then(setStatus, (e: Error) => setError(e.message)); }, [setError]);

  const mode: Mode = staff?.mustChangePassword ? 'password' : status?.needsSetup ? 'setup' : 'login';
  const input = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={label} hint={hint}><input required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} {...props} /></Field>
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await api<{ staff?: StaffDto; needsCode?: boolean }>('POST', `/admin/${mode}`, form);
      if (res.needsCode) setNeedsCode(true);
      else if (res.staff) onSignedIn(res.staff);
    });
  };
  const newPassword = input('password', mode === 'login' ? 'Password' : 'New password', { type: 'password', autoComplete: mode === 'login' ? 'current-password' : 'new-password', minLength: mode === 'login' ? undefined : 12 }, mode === 'login' ? undefined : 'At least 12 characters.');

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h1 className="font-display text-xl font-bold">{{ login: 'HelixPool staff', setup: 'Create the first staff account', password: 'Choose your own password' }[mode]}</h1>
        {mode === 'setup' && status && !status.setupCodeReady ? (
          <Notice kind="warn">Add a secret named <strong>ADMIN_PASSCODE</strong> with at least 12 characters in the app settings, then restart the app and come back here.</Notice>
        ) : (
          <>
            {mode === 'setup' && input('setupCode', 'Setup code', { type: 'password', autoComplete: 'off' }, 'The ADMIN_PASSCODE secret from the app settings. It works once.')}
            {mode === 'setup' && input('name', 'Your name', { autoComplete: 'name' })}
            {mode === 'password' ? input('current', 'Temporary password', { type: 'password', autoComplete: 'current-password' }) : input('email', 'Email', { type: 'email', autoComplete: 'username' })}
            {newPassword}
            {needsCode && input('code', 'Code from your authenticator app', { inputMode: 'numeric', autoComplete: 'one-time-code', autoFocus: true })}
            {messages}
            <button type="submit" disabled={busy || (!status && !staff)} className={`${primaryClass} w-full`}>{busy ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Save'}</button>
            {mode === 'login' && <p className="text-sm text-slate-600">Forgotten your password? Ask the owner to reset it.</p>}
          </>
        )}
      </form>
    </div>
  );
}
