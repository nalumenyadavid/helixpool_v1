import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../services/apiService';
import type { StaffDto } from '../server/staff';
import { AdminAuthGate } from './admin/AdminAuthGate';
import { BusinessSettings } from './admin/BusinessSettings';
import { IntakeQueuePanel } from './admin/IntakeQueuePanel';
import { ApprovalsPanel, DistributorsPanel, RequestsPanel, ResultsPanel, ShelfPanel } from './admin/MarketPanels';
import { LabsPanel, PaymentDetailsPanel, TeamPanel } from './admin/StaffPanels';
import { WeeklyPoolsPanel } from './admin/WeeklyPoolsPanel';
import { quietClass } from './ui';

type Tab = 'approvals' | 'shelf' | 'requests' | 'distributors' | 'results' | 'pools' | 'intake' | 'labs' | 'payments' | 'settings' | 'team';
const TABS: Array<[Tab, string]> = [
  ['requests', 'Requests'], ['distributors', 'Distributors'], ['shelf', 'Marketplace'], ['labs', 'Labs'], ['approvals', 'Approvals'], ['results', 'Results'], ['pools', 'Weekly pools'], ['intake', 'Messages'], ['payments', 'Bank details'], ['settings', 'Business settings'], ['team', 'Team'],
];

export type AdminCall = <T = { ok: true }>(method: string, path: string, body?: unknown) => Promise<T>;

export function AdminConsoleView() {
  // Undefined until we know whether someone is still signed in.
  const [staff, setStaff] = useState<StaffDto | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('requests');

  useEffect(() => { api<{ staff: StaffDto }>('GET', '/admin/me').then((r) => setStaff(r.staff), () => setStaff(null)); }, []);

  const call: AdminCall = useCallback(async (method, path, body) => {
    try {
      return await api(method, `/admin${path}`, body);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && err.message === 'Please sign in again.') setStaff(null);
      throw err;
    }
  }, []);
  const adminFetch = useCallback((url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (init?.body) headers.set('Content-Type', 'application/json');
    return fetch(url, { ...init, headers, credentials: 'same-origin' });
  }, []);

  if (staff === undefined) return <p className="p-6 text-slate-600">Loading...</p>;
  if (!staff || staff.mustChangePassword) return <AdminAuthGate staff={staff} onSignedIn={setStaff} />;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-x-4">
          <span className="font-display text-lg font-bold min-h-14 inline-flex items-center">HelixPool staff</span>
          <nav aria-label="Staff" className="flex flex-wrap order-3 lg:order-none w-full lg:w-auto lg:mr-auto">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)} className={`min-h-12 px-3 text-sm font-semibold border-b-2 ${tab === id ? 'border-emerald-700' : 'border-transparent text-slate-600 hover:text-slate-950'}`}>{label}</button>
            ))}
          </nav>
          <span className="ml-auto lg:ml-0 text-sm">{staff.name}</span>
          <button type="button" className={quietClass} onClick={() => void api('POST', '/admin/logout', {}).finally(() => setStaff(null))}>Sign out</button>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {tab === 'requests' && <RequestsPanel call={call} />}
        {tab === 'distributors' && <DistributorsPanel call={call} />}
        {tab === 'shelf' && <ShelfPanel call={call} />}
        {tab === 'results' && <ResultsPanel call={call} />}
        {tab === 'pools' && <WeeklyPoolsPanel call={call} onOpen={setTab} />}
        {tab === 'intake' && <IntakeQueuePanel adminFetch={adminFetch} onChanged={() => undefined} />}
        {tab === 'labs' && <LabsPanel call={call} />}
        {tab === 'approvals' && <ApprovalsPanel call={call} />}
        {tab === 'payments' && <PaymentDetailsPanel call={call} />}
        {tab === 'settings' && <BusinessSettings call={call} />}
        {tab === 'team' && <TeamPanel call={call} me={staff} onMe={setStaff} />}
      </main>
    </div>
  );
}
