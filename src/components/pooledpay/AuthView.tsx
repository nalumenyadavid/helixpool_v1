import React, { useState } from 'react';
import { apiService, type AuthUserDto } from '../../services/apiService';
import { Field, inputClass, primaryClass, quietClass, useAction } from '../ui';

type Mode = 'login' | 'register' | 'forgot' | 'reset';
export const INSTITUTIONS: Array<[string, string]> = [
  ['research_lab', 'Research lab'], ['university', 'University'], ['diagnostic_clinic', 'Clinic or hospital lab'], ['school', 'School'], ['company', 'Company'],
];
const TITLES: Record<Mode, string> = { login: 'Sign in', register: 'Create your account', forgot: 'Forgotten password', reset: 'Choose a new password' };

export function AuthView({ onAuthenticated, onHelp }: { onAuthenticated: (user: AuthUserDto) => void; onHelp: () => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [form, setForm] = useState({ email: '', password: '', fullName: '', businessName: '', institutionType: 'research_lab', phone: '', tin: '', code: '', acceptTerms: false });
  const { busy, run, messages, setError } = useAction();
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const change = (next: Mode) => { setMode(next); setError(''); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (mode === 'login') onAuthenticated((await apiService.auth.login(form)).user);
      else if (mode === 'register') onAuthenticated((await apiService.auth.register(form)).user);
      else if (mode === 'forgot') { await apiService.auth.forgot(form.email); setMode('reset'); set({ password: '' }); }
      else onAuthenticated((await apiService.auth.reset(form)).user);
    });
  };
  const input = (key: 'email' | 'password' | 'fullName' | 'businessName' | 'phone' | 'tin' | 'code', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={label} hint={hint}>
      <input required value={form[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} {...props} />
    </Field>
  );

  return (
    <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
      <h1 className="font-display text-2xl font-bold">{TITLES[mode]}</h1>
      <form onSubmit={submit} className="space-y-4">
        {mode === 'register' && (
          <>
            {input('fullName', 'Your name', { autoComplete: 'name' })}
            {input('businessName', 'Lab or institution', { autoComplete: 'organization' })}
            <Field label="Type">
              <select value={form.institutionType} onChange={(e) => set({ institutionType: e.target.value })} className={inputClass}>
                {INSTITUTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </Field>
            {input('phone', 'WhatsApp or phone', { type: 'tel', autoComplete: 'tel' })}
            <p className="text-sm text-slate-700">
              Accounts are for laboratories, institutes and the people who work in them. Ordinary reagents need nothing more.
              Material that can harm people, animals or crops, such as living and genetic material, controlled chemicals or radioactive material,
              goes only to institutions whose own approval papers we have seen. You send those once, from your account page, and our team checks them.
            </p>
          </>
        )}
        {input('email', 'Email', { type: 'email', autoComplete: 'email' })}
        {mode === 'reset' && (
          <>
            <p className="text-sm text-slate-700">If that account exists, we sent a code. No code? Call us and we will read you one.</p>
            {input('code', 'Code', { inputMode: 'numeric', autoComplete: 'one-time-code' })}
          </>
        )}
        {mode !== 'forgot' && input('password', mode === 'reset' ? 'New password' : 'Password', {
          type: 'password', autoComplete: mode === 'login' ? 'current-password' : 'new-password', minLength: mode === 'login' ? undefined : 10,
        }, mode === 'login' ? undefined : 'At least 10 characters. A few unrelated words work well.')}
        {mode === 'register' && (
          <div className="flex items-start gap-3 text-sm">
            <input id="accept-terms" type="checkbox" required checked={form.acceptTerms} onChange={(e) => set({ acceptTerms: e.target.checked })} className="mt-0.5 size-6 shrink-0 accent-emerald-700" />
            <span>
              <label htmlFor="accept-terms">I accept the terms and privacy notice.</label>{' '}
              <button type="button" onClick={onHelp} className="underline underline-offset-4">Read them</button>
            </span>
          </div>
        )}
        {messages}
        <button type="submit" disabled={busy} className={`${primaryClass} w-full`}>
          {busy ? 'Please wait...' : { login: 'Sign in', register: 'Create account', forgot: 'Send me a code', reset: 'Save and sign in' }[mode]}
        </button>
      </form>
      <div className="flex flex-wrap justify-between">
        <button type="button" className={quietClass} onClick={() => change(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create an account' : 'I have an account'}</button>
        {mode === 'login' && <button type="button" className={quietClass} onClick={() => change('forgot')}>Forgotten password</button>}
      </div>
    </div>
  );
}
