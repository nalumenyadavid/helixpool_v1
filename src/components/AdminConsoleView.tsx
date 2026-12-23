import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, Download, Lock, Search } from 'lucide-react';
import { TEMP_REGIME_STYLES } from '../lib/temperatureStyles';
import type { AdminCustomerRow, AdminMasterResponse, MasterBatchRow } from '../types';
import { AdminAuthGate } from './admin/AdminAuthGate';
import { AdminBatchDetailModal } from './admin/AdminBatchDetailModal';
import {
  CostAllocationCalculatorPanel,
  GroupingBoardPanel,
  IntakeQueuePanel,
} from './admin/AdminIntakeGroupingTabs';

type OpsTab = 'master' | 'customers' | 'intake' | 'grouping' | 'calculator';
type BatchSortKey =
  | 'dateOpened'
  | 'batchRef'
  | 'supplier'
  | 'temperatureRegime'
  | 'destinationCity'
  | 'participantCount'
  | 'state'
  | 'totalCostUsd'
  | 'collectedUsd'
  | 'outstandingUsd'
  | 'openIssuesCount'
  | 'needsAction';

type CustomerSortKey = 'name' | 'institution' | 'ordersPlaced' | 'totalSpentUsd' | 'lastOrderDate';

function csvSafeCell(value: unknown): string {
  const str = String(value ?? '');
  const escaped = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return `"${escaped.replace(/"/g, '""')}"`;
}

function formatShortDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function AdminConsoleView() {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<OpsTab>('master');
  const [master, setMaster] = useState<AdminMasterResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [selectedBatchId, setSelectedBatchId] = useState<number | null>(null);

  // Master table filters & sorting
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [onlyNeedsAction, setOnlyNeedsAction] = useState(false);
  const [batchSort, setBatchSort] = useState<{ key: BatchSortKey; dir: 'asc' | 'desc' }>({
    key: 'dateOpened',
    dir: 'desc',
  });

  // Customer filters & sorting
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerSort, setCustomerSort] = useState<{ key: CustomerSortKey; dir: 'asc' | 'desc' }>({
    key: 'totalSpentUsd',
    dir: 'desc',
  });

  const adminFetch = useCallback(
    async (url: string, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers || {});
      if (adminToken) {
        headers.set('Authorization', `Bearer ${adminToken}`);
      }
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        setAdminToken(null);
      }
      return res;
    },
    [adminToken]
  );

  const loadMaster = useCallback(async () => {
    if (!adminToken) return;
    setLoading(true);
    setErrMsg('');
    try {
      const res = await adminFetch('/api/admin/master');
      const data = (await res.json()) as AdminMasterResponse & { error?: string };
      if (!res.ok) {
        setErrMsg(data.error || 'Could not load master operations view.');
        return;
      }
      setMaster(data);
    } catch {
      setErrMsg('Unable to reach server.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, adminToken]);

  useEffect(() => {
    if (adminToken) {
      void loadMaster();
    }
  }, [adminToken, loadMaster]);

  const handleLock = async () => {
    try {
      await adminFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore network error on lock
    }
    setAdminToken(null);
    setMaster(null);
    setSelectedBatchId(null);
  };

  const toggleBatchSort = (key: BatchSortKey) => {
    setBatchSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'dateOpened' ? 'desc' : 'asc' }
    );
  };

  const toggleCustomerSort = (key: CustomerSortKey) => {
    setCustomerSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'totalSpentUsd' || key === 'ordersPlaced' ? 'desc' : 'asc' }
    );
  };

  const filteredBatches = useMemo(() => {
    const list = master?.batches || [];
    const q = search.trim().toLowerCase();

    const filtered = list.filter((row) => {
      if (stageFilter !== 'all' && row.state !== stageFilter) return false;
      if (onlyNeedsAction && !row.needsAction) return false;
      if (!q) return true;
      return (
        row.batchRef.toLowerCase().includes(q) ||
        row.supplier.toLowerCase().includes(q) ||
        row.destinationCity.toLowerCase().includes(q) ||
        row.state.toLowerCase().includes(q)
      );
    });

    const dirMult = batchSort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (batchSort.key === 'dateOpened') {
        return a.id === b.id ? 0 : (a.id - b.id) * dirMult;
      }
      const av = a[batchSort.key];
      const bv = b[batchSort.key];
      if (typeof av === 'boolean' && typeof bv === 'boolean') {
        return (Number(av) - Number(bv)) * dirMult;
      }
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * dirMult;
      }
      return String(av).localeCompare(String(bv)) * dirMult;
    });
  }, [master, search, stageFilter, onlyNeedsAction, batchSort]);

  const filteredCustomers = useMemo(() => {
    const list = master?.customers || [];
    const q = customerSearch.trim().toLowerCase();

    const filtered = list.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.institution.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.whatsapp.toLowerCase().includes(q) ||
        c.batchRefs.some((ref) => ref.toLowerCase().includes(q))
      );
    });

    const dirMult = customerSort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a: AdminCustomerRow, b: AdminCustomerRow) => {
      const av = a[customerSort.key];
      const bv = b[customerSort.key];
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * dirMult;
      }
      return String(av).localeCompare(String(bv)) * dirMult;
    });
  }, [master, customerSearch, customerSort]);

  const handleExportCsv = () => {
    const headers = [
      'Batch ref',
      'Demo',
      'Date opened',
      'Supplier',
      'Temperature',
      'Destination',
      'Participants',
      'Current stage',
      'Total cost (USD)',
      'Collected (USD)',
      'Outstanding (USD)',
      'Open issues',
      'Needs action',
    ];
    const rows = filteredBatches.map((b) => [
      b.batchRef,
      b.isDemo ? 'YES' : 'NO',
      b.dateOpened.slice(0, 10),
      b.supplier,
      TEMP_REGIME_STYLES[b.temperatureRegime]?.shortLabel || b.temperatureRegime,
      b.destinationCity,
      b.participantCount,
      b.state,
      b.totalCostUsd.toFixed(2),
      b.collectedUsd.toFixed(2),
      b.outstandingUsd.toFixed(2),
      b.openIssuesCount,
      b.needsActionReasons.join('; '),
    ]);
    const csv = [headers, ...rows].map((r) => r.map(csvSafeCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `helixpool-batches-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!adminToken) {
    return <AdminAuthGate onAuthenticated={(token) => setAdminToken(token)} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              HelixPool
            </span>
            <span className="text-xs font-mono text-slate-500">Operations Console</span>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['master', 'Master Table'],
                ['customers', 'Customers'],
                ['intake', 'Intake Queue'],
                ['grouping', 'Grouping & Sealing'],
                ['calculator', 'Cost Calculator'],
              ] as Array<[OpsTab, string]>
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => {
                  setActiveTab(tabId);
                  if (tabId !== 'master') setSelectedBatchId(null);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  activeTab === tabId
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => void handleLock()}
              className="ml-2 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200"
            >
              <Lock className="w-3.5 h-3.5" />
              Lock
            </button>
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {errMsg && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-xs font-medium text-red-900">
            {errMsg}
          </div>
        )}

        {/* MASTER TABLE OR BATCH DETAIL */}
        {activeTab === 'master' && (
          selectedBatchId !== null ? (
            <AdminBatchDetailModal
              batchId={selectedBatchId}
              adminFetch={adminFetch}
              onBack={() => setSelectedBatchId(null)}
              onChanged={() => void loadMaster()}
            />
          ) : (
            <div className="space-y-5">
              {/* 4 Plain Counters */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs font-medium text-slate-500">Batches in progress</div>
                  <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                    {master?.counters.batchesInProgress ?? '—'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs font-medium text-slate-500">Batches needing action</div>
                  <div className="mt-1 font-display text-2xl font-bold text-amber-800 tabular-nums">
                    {master?.counters.batchesNeedingAction ?? '—'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs font-medium text-slate-500">Money outstanding</div>
                  <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                    {master ? `$${master.counters.moneyOutstandingUsd.toFixed(2)}` : '—'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs font-medium text-slate-500">Open issues</div>
                  <div className="mt-1 font-display text-2xl font-bold text-red-800 tabular-nums">
                    {master?.counters.openIssues ?? '—'}
                  </div>
                </div>
              </div>

              {/* Filter & CSV Toolbar */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search batch, supplier, city..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>

                  <select
                    value={stageFilter}
                    onChange={(e) => setStageFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="all">All stages</option>
                    {(master?.states || []).map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>

                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyNeedsAction}
                      onChange={(e) => setOnlyNeedsAction(e.target.checked)}
                    />
                    Needs action only
                  </label>
                </div>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>

              {/* 12-Column Master Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        {(
                          [
                            ['batchRef', 'Batch ref', 'left'],
                            ['dateOpened', 'Date opened', 'left'],
                            ['supplier', 'Supplier', 'left'],
                            ['temperatureRegime', 'Temperature', 'left'],
                            ['destinationCity', 'Destination', 'left'],
                            ['participantCount', 'Participants', 'right'],
                            ['state', 'Current stage', 'left'],
                            ['totalCostUsd', 'Total cost', 'right'],
                            ['collectedUsd', 'Collected', 'right'],
                            ['outstandingUsd', 'Outstanding', 'right'],
                            ['openIssuesCount', 'Open issues', 'right'],
                            ['needsAction', 'Needs action', 'left'],
                          ] as Array<[BatchSortKey, string, 'left' | 'right']>
                        ).map(([colKey, label, align]) => (
                          <th key={colKey} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleBatchSort(colKey)}
                              className={`inline-flex items-center gap-1 hover:text-slate-900 ${
                                align === 'right' ? 'flex-row-reverse ml-auto' : ''
                              }`}
                            >
                              <span>{label}</span>
                              <ArrowDownUp className="w-3 h-3 text-slate-400" />
                            </button>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {loading && !master ? (
                        <tr>
                          <td colSpan={12} className="py-6 px-4 text-slate-500">
                            Loading batches...
                          </td>
                        </tr>
                      ) : filteredBatches.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="py-6 px-4 text-slate-500">
                            No batches match the current filters.
                          </td>
                        </tr>
                      ) : (
                        filteredBatches.map((row: MasterBatchRow) => {
                          const tempLabel =
                            TEMP_REGIME_STYLES[row.temperatureRegime]?.shortLabel ||
                            row.temperatureRegime;
                          return (
                            <tr
                              key={row.id}
                              onClick={() => setSelectedBatchId(row.id)}
                              className={`cursor-pointer transition-colors ${
                                row.needsAction
                                  ? 'bg-amber-50/75 hover:bg-amber-100/70'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {row.batchRef}
                                {row.isDemo && (
                                  <span className="ml-1.5 font-sans text-[10px] font-bold text-amber-800">
                                    DEMO
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                                {formatShortDate(row.dateOpened)}
                              </td>
                              <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                                {row.supplier}
                              </td>
                              <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                                {tempLabel}
                              </td>
                              <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                                {row.destinationCity}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono">
                                {row.participantCount}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                                {row.state}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono">
                                ${row.totalCostUsd.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-emerald-800">
                                ${row.collectedUsd.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900">
                                ${row.outstandingUsd.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono">
                                {row.openIssuesCount > 0 ? (
                                  <span className="font-bold text-red-800">
                                    {row.openIssuesCount}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                                {row.needsAction ? (
                                  <span className="font-medium text-amber-900">
                                    {row.needsActionReasons.join(' · ')}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )
        )}

        {/* CUSTOMERS TAB */}
        {activeTab === 'customers' && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Customers ({filteredCustomers.length})
                </h2>
                <p className="text-xs text-slate-600">
                  All laboratory researchers across all batches.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Filter name, institution, batch..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      {(
                        [
                          ['name', 'Name', 'left'],
                          ['institution', 'Institution', 'left'],
                          ['ordersPlaced', 'Orders placed', 'right'],
                          ['totalSpentUsd', 'Total spent', 'right'],
                          ['lastOrderDate', 'Last order date', 'left'],
                        ] as Array<[CustomerSortKey, string, 'left' | 'right']>
                      ).map(([colKey, label, align]) => (
                        <th key={colKey} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleCustomerSort(colKey)}
                            className={`inline-flex items-center gap-1 hover:text-slate-900 ${
                              align === 'right' ? 'flex-row-reverse ml-auto' : ''
                            }`}
                          >
                            <span>{label}</span>
                            <ArrowDownUp className="w-3 h-3 text-slate-400" />
                          </button>
                        </th>
                      ))}
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Contact</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Batches</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {filteredCustomers.map((c) => (
                      <tr key={c.key} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                          {c.name}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {c.institution}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono">{c.ordersPlaced}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold">
                          ${c.totalSpentUsd.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {formatShortDate(c.lastOrderDate)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {c.whatsapp}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">
                          {c.batchRefs.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* INTAKE QUEUE */}
        {activeTab === 'intake' && (
          <IntakeQueuePanel
            adminFetch={adminFetch}
            onChanged={() => void loadMaster()}
          />
        )}

        {/* GROUPING & SEALING */}
        {activeTab === 'grouping' && (
          <GroupingBoardPanel
            adminFetch={adminFetch}
            onBatchSealed={(newBatchId) => {
              void loadMaster();
              setActiveTab('master');
              setSelectedBatchId(newBatchId);
            }}
          />
        )}

        {/* COST CALCULATOR */}
        {activeTab === 'calculator' && (
          <CostAllocationCalculatorPanel
            adminFetch={adminFetch}
            batches={master?.batches || []}
            onSaved={() => void loadMaster()}
          />
        )}
      </main>
    </div>
  );
}
