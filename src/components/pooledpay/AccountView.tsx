import { useCallback, useEffect, useState } from 'react';
import type { ApprovalsView } from '../../lib/marketService';
import { marketApi } from '../../services/marketApi';
import { apiService, type AuthUserDto } from '../../services/apiService';
import { Approvals } from '../market/Approvals';
import { cardClass, Field, inputClass, primaryClass, secondaryClass, useAction } from '../ui';
import { INSTITUTIONS } from './AuthView';

export function AccountView({ user, onUser, onSignOut }: { user: AuthUserDto; onUser: (user: AuthUserDto) => void; onSignOut: () => void }) {
  const [form, setForm] = useState({
    fullName: user.fullName, businessName: user.businessName, institutionType: user.institutionType, phone: user.phone, tin: user.tin,
    withholdingExempt: user.withholdingExempt, deliveryCity: user.deliveryCity, maxFreightUsd: user.maxFreightUsd === null ? '' : String(user.maxFreightUsd),
  });
  const [code, setCode] = useState('');
  const [approvals, setApprovals] = useState<ApprovalsView | null>(null);
  const loadApprovals = useCallback(async () => { setApprovals(await marketApi.approvals().catch(() => null)); }, []);
  useEffect(() => { void loadApprovals(); }, [loadApprovals]);
  const confirm = useAction();
  const save = useAction();
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const field = (key: 'fullName' | 'businessName' | 'phone' | 'tin' | 'deliveryCity' | 'maxFreightUsd', label: string, hint?: string, required = false) => (
    <Field label={label} hint={hint}><input required={required} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} /></Field>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Your account</h1>
          <p className="text-sm text-slate-600">{user.email}</p>
        </div>
        <button type="button" className={secondaryClass} onClick={onSignOut}>Sign out</button>
      </div>
      {confirm.messages}
      {!user.contactVerified && (
        <form
          className={`${cardClass} space-y-3`}
          onSubmit={(e) => { e.preventDefault(); void confirm.run(async () => onUser((await apiService.auth.confirm(code)).user), 'Thank you. Your contact is confirmed.'); }}
        >
          <h2 className="font-semibold">Confirm your contact</h2>
          <p className="text-sm text-slate-700">Type the code we sent to your email or phone. If nothing arrived, our team will call the number on your account and confirm it for you.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Code" className="w-40"><input required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={inputClass} /></Field>
            <button type="submit" disabled={confirm.busy} className={primaryClass}>Confirm</button>
            <button
              type="button" disabled={confirm.busy} className={secondaryClass}
              onClick={() => void confirm.run(async () => {
                if (!(await apiService.auth.sendCode()).sent) throw new Error('We could not send a code just now. Our team will call you to confirm.');
              }, 'We sent a new code.')}
            >Send a new code</button>
          </div>
        </form>
      )}
      <form
        className={`${cardClass} space-y-4`}
        onSubmit={(e) => { e.preventDefault(); void save.run(async () => onUser((await apiService.auth.saveProfile(form)).user), 'Saved.'); }}
      >
        <h2 className="font-semibold">Details for your quotes and invoices</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          {field('fullName', 'Your name', undefined, true)}
          {field('businessName', 'Lab or institution', undefined, true)}
          <Field label="Type">
            <select value={form.institutionType} onChange={(e) => set({ institutionType: e.target.value })} className={inputClass}>
              {INSTITUTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </Field>
          {field('phone', 'WhatsApp or phone', 'Changing it means confirming it again.', true)}
          {field('tin', "Your institution's TIN", 'Ten digits. It goes on your tax invoice.')}
          {field('deliveryCity', 'Delivery city')}
          {field('maxFreightUsd', 'Most you will pay for transport (USD)', 'If your share would be higher, your order waits for next week.')}
        </div>
        <label className="flex items-start gap-3 text-sm min-h-11">
          <input type="checkbox" checked={form.withholdingExempt} onChange={(e) => set({ withholdingExempt: e.target.checked })} className="mt-0.5 size-6 shrink-0 accent-emerald-700" />
          We hold a URA withholding tax exemption certificate.
        </label>
        {save.messages}
        <button type="submit" disabled={save.busy} className={primaryClass}>Save</button>
      </form>
      {approvals && <Approvals view={approvals} side="lab" onApply={(body) => marketApi.apply(body)} onFile={(id) => marketApi.file(id)} onDone={loadApprovals} />}
    </div>
  );
}
