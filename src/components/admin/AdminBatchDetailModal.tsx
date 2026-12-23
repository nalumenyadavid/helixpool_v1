import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  FilePlus2,
} from 'lucide-react';
import { VALID_RESOLUTIONS_BY_TYPE } from '../../lib/creditCalculation';
import { getNextParcelState, type ExceptionType } from '../../lib/stateMachine';
import type { AdminBatchDetail } from '../../types';

interface AdminBatchDetailModalProps {
  batchId: number;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onBack: () => void;
  onChanged: () => void;
}

export function AdminBatchDetailModal({
  batchId,
  adminFetch,
  onBack,
  onChanged,
}: AdminBatchDetailModalProps) {
  const [detail, setDetail] = useState<AdminBatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // State transition fields
  const [transitionNote, setTransitionNote] = useState('');
  const [masterAwb, setMasterAwb] = useState('');
  const [entryNum, setEntryNum] = useState('');
  const [expectedRelease, setExpectedRelease] = useState('');

  // Payment collection drafts per participantId
  const [collectedDrafts, setCollectedDrafts] = useState<Record<number, string>>({});
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Resolve exception drafts
  const [resolveDrafts, setResolveDrafts] = useState<
    Record<number, { resolutionType: string; financialImpactUsd: string; resolutionNote: string }>
  >({});

  // Open new issue / freight variance
  const [newExType, setNewExType] = useState<ExceptionType>('SHORT_SHIPMENT');
  const [newExSummary, setNewExSummary] = useState('');
  const [actualWtKg, setActualWtKg] = useState('');
  const [actualFreightUsd, setActualFreightUsd] = useState('');

  // Upload document
  const [docType, setDocType] = useState('customs_entry');
  const [docTitle, setDocTitle] = useState('');
  const [docFile, setDocFile] = useState<{
    name: string;
    mime: string;
    base64: string;
  } | null>(null);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch(`/api/admin/batches/${batchId}`);
      const data = (await res.json()) as AdminBatchDetail & { error?: string };
      if (!res.ok) {
        setErrMsg(data.error || 'Could not load batch detail.');
        return;
      }
      setDetail(data);
      setMasterAwb(data.batch.masterAwb || '');
      setEntryNum(data.batch.customsEntryNumber || '');
      setExpectedRelease(data.batch.expectedReleaseText || '');
      setActualWtKg(
        data.batch.actualBilledChargeableWtKg
          ? String(data.batch.actualBilledChargeableWtKg)
          : String(Number((data.batch.estimatedChargeableWtKg * 1.25).toFixed(2)))
      );
      setActualFreightUsd(
        data.batch.actualAirFreightUsd
          ? String(data.batch.actualAirFreightUsd)
          : String(Math.round(data.batch.freightEstimateUsd * 1.25))
      );

      const drafts: Record<number, string> = {};
      for (const p of data.participants) {
        drafts[p.id] = p.collectedUsd.toFixed(2);
      }
      setCollectedDrafts(drafts);
    } catch {
      setErrMsg('Unable to reach server.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, batchId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleAdvanceState = async () => {
    if (!detail?.batch.nextState) return;
    setErrMsg('');
    setMsg('');
    const res = await adminFetch(`/api/admin/batches/${detail.batch.id}/transition`, {
      method: 'POST',
      body: JSON.stringify({
        toState: detail.batch.nextState,
        note: transitionNote,
        masterAwb,
        customsEntryNumber: entryNum,
        expectedReleaseText: expectedRelease,
      }),
    });
    const data = (await res.json()) as { error?: string; newState?: string };
    if (!res.ok) {
      setErrMsg(data.error || 'Could not advance stage.');
      return;
    }
    setTransitionNote('');
    setMsg(`Moved to ${data.newState}.`);
    await loadDetail();
    onChanged();
  };

  const handleAdvanceParcel = async (parcelId: number, toSubState: string) => {
    setErrMsg('');
    setMsg('');
    const res = await adminFetch(`/api/admin/parcels/${parcelId}/substate`, {
      method: 'PATCH',
      body: JSON.stringify({ toSubState }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setErrMsg(data.error || 'Could not advance parcel.');
      return;
    }
    setMsg(`Parcel marked ${toSubState}.`);
    await loadDetail();
    onChanged();
  };

  const handleSavePayment = async (participantId: number) => {
    setErrMsg('');
    setMsg('');
    const amount = Number(collectedDrafts[participantId] || 0);
    const res = await adminFetch(`/api/admin/participants/${participantId}/payment`, {
      method: 'PATCH',
      body: JSON.stringify({ collectedUsd: amount }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setErrMsg(data.error || 'Failed to save payment.');
      return;
    }
    setMsg('Payment recorded.');
    await loadDetail();
    onChanged();
  };

  const handleResolveException = async (exId: number, type: ExceptionType) => {
    setErrMsg('');
    setMsg('');
    const draft = resolveDrafts[exId] || {
      resolutionType: VALID_RESOLUTIONS_BY_TYPE[type][0],
      financialImpactUsd: '0',
      resolutionNote: '',
    };
    const res = await adminFetch(`/api/admin/exceptions/${exId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({
        resolutionType: draft.resolutionType,
        financialImpactUsd: Number(draft.financialImpactUsd || 0),
        resolutionNote: draft.resolutionNote,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setErrMsg(data.error || 'Could not resolve issue.');
      return;
    }
    setMsg('Issue resolved and participants notified.');
    await loadDetail();
    onChanged();
  };

  const handleOpenIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setErrMsg('');
    setMsg('');
    const res = await adminFetch(`/api/admin/batches/${detail.batch.id}/exceptions`, {
      method: 'POST',
      body: JSON.stringify({
        type: newExType,
        plainLanguageSummary: newExSummary,
        actualBilledChargeableWtKg: Number(actualWtKg),
        actualAirFreightUsd: Number(actualFreightUsd),
      }),
    });
    const data = (await res.json()) as { error?: string; message?: string };
    if (!res.ok) {
      setErrMsg(data.error || 'Could not record issue.');
      return;
    }
    setNewExSummary('');
    setMsg(data.message || 'Issue recorded.');
    await loadDetail();
    onChanged();
  };

  const handleDocUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !docFile || !docTitle.trim()) {
      setErrMsg('Choose a file and enter a title.');
      return;
    }
    setErrMsg('');
    setMsg('');
    const res = await adminFetch(`/api/admin/batches/${detail.batch.id}/documents`, {
      method: 'POST',
      body: JSON.stringify({
        docType,
        title: docTitle.trim(),
        fileName: docFile.name,
        mimeType: docFile.mime,
        contentBase64: docFile.base64,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setErrMsg(data.error || 'Document upload failed.');
      return;
    }
    setDocTitle('');
    setDocFile(null);
    setMsg('Document saved.');
    await loadDetail();
  };

  const handleCopyTrackingLink = async (participantId: number, token: string) => {
    if (!detail) return;
    const url = `${window.location.origin}/?batch=${encodeURIComponent(
      detail.batch.batchRef
    )}&token=${encodeURIComponent(token)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(participantId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setMsg(`Tracking URL: ${url}`);
    }
  };

  if (loading && !detail) {
    return <div className="p-8 text-sm text-slate-600">Loading batch details...</div>;
  }

  if (!detail) {
    return (
      <div className="p-6 space-y-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Master Table
        </button>
        <p className="text-sm text-red-700">{errMsg || 'Batch not found.'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Master Table
          </button>
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <span className="font-mono">{detail.batch.batchRef}</span>
              {detail.batch.isDemo && (
                <span className="text-xs font-medium text-amber-800">DEMO</span>
              )}
              <span className="text-slate-400">·</span>
              <span>{detail.batch.supplier}</span>
              <span className="text-slate-400">·</span>
              <span>{detail.batch.temperatureRegime}</span>
              <span className="text-slate-400">·</span>
              <span>{detail.batch.destinationCity}</span>
            </div>
            <div className="text-xs text-slate-600 font-mono tabular-nums">
              Stage: {detail.batch.state} · Departs: {detail.batch.departureDate} · Est wt:{' '}
              {detail.batch.estimatedChargeableWtKg} kg
            </div>
          </div>
        </div>
      </div>

      {errMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-xs text-red-900 font-medium">
          {errMsg}
        </div>
      )}
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-xs text-emerald-900 font-medium">
          {msg}
        </div>
      )}

      {/* Stage Transition Control */}
      {detail.batch.nextState && (
        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-800">
            Advance Stage: <span className="font-mono">{detail.batch.state}</span> →{' '}
            <span className="font-mono text-emerald-800">{detail.batch.nextState}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              value={transitionNote}
              onChange={(e) => setTransitionNote(e.target.value)}
              placeholder="Note for log..."
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded"
            />
            {detail.batch.nextState === 'dispatched' && (
              <input
                type="text"
                value={masterAwb}
                onChange={(e) => setMasterAwb(e.target.value)}
                placeholder="Master AWB"
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded"
              />
            )}
            {['entry_filed', 'in_clearance'].includes(detail.batch.nextState) && (
              <>
                <input
                  type="text"
                  value={entryNum}
                  onChange={(e) => setEntryNum(e.target.value)}
                  placeholder="Customs Entry #"
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded"
                />
                <input
                  type="text"
                  value={expectedRelease}
                  onChange={(e) => setExpectedRelease(e.target.value)}
                  placeholder="Expected delivery YYYY-MM-DD"
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded"
                />
              </>
            )}
            <button
              type="button"
              onClick={handleAdvanceState}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded hover:bg-slate-800"
            >
              Move to {detail.batch.nextState}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* Participants, Allocation Breakdown & Collections */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <h2 className="font-display text-sm font-bold text-slate-900">
          Participants, Cost Breakdown &amp; Collections ({detail.participants.length})
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-semibold">Participant</th>
                <th className="py-2 pr-3 font-semibold">Contact</th>
                <th className="py-2 pr-3 font-semibold text-right">Wt (kg)</th>
                <th className="py-2 pr-3 font-semibold text-right">Freight</th>
                <th className="py-2 pr-3 font-semibold text-right">Customs</th>
                <th className="py-2 pr-3 font-semibold text-right">Fee</th>
                <th className="py-2 pr-3 font-semibold text-right">Owed</th>
                <th className="py-2 pr-3 font-semibold text-right">Collected</th>
                <th className="py-2 font-semibold">Tracking Link</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {detail.participants.map((p) => {
                const customsTotal =
                  Number(p.allocation.fixedShareUsd || 0) +
                  Number(p.allocation.perLineShareUsd || 0) +
                  Number(p.allocation.specialChargesUsd || 0);
                return (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 font-sans">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-slate-600">{p.institution}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div>{p.whatsapp}</div>
                      <div className="text-slate-500 font-sans">{p.email}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right">{p.chargeableWtKg.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">
                      ${Number(p.allocation.freightShareUsd || 0).toFixed(2)}
                    </td>
                    <td className="py-2.5 pr-3 text-right">${customsTotal.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">
                      ${Number(p.allocation.serviceFeeUsd || 0).toFixed(2)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold">
                      ${p.totalOwedUsd.toFixed(2)}
                    </td>
                    <td className="py-2.5 pr-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <input
                          type="number"
                          step="0.01"
                          value={collectedDrafts[p.id] ?? String(p.collectedUsd)}
                          onChange={(e) =>
                            setCollectedDrafts((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="w-20 px-1.5 py-1 text-right border border-slate-300 rounded bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSavePayment(p.id)}
                          className="px-2 py-1 font-sans text-[11px] font-semibold bg-slate-900 text-white rounded hover:bg-slate-800"
                        >
                          Save
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyTrackingLink(p.id, p.trackingToken)}
                        className="inline-flex items-center gap-1 px-2 py-1 font-sans text-[11px] font-medium bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedId === p.id ? 'Copied' : 'Copy Link'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Line Items / Inbound Parcels */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <h2 className="font-display text-sm font-bold text-slate-900">
          Line Items &amp; Inbound Parcel Progress ({detail.parcels.length})
        </h2>
        <div className="space-y-2">
          {detail.parcels.map((parcel) => {
            const owner = detail.participants.find((p) => p.id === parcel.participantId);
            const nextSub = getNextParcelState(parcel.subState);
            return (
              <div
                key={parcel.id}
                className="p-3 rounded border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900">
                    {parcel.description} × {parcel.quantity}
                  </div>
                  <div className="text-slate-600 font-mono">
                    {parcel.lineRef} · {owner?.name || ''} · {parcel.subState}
                    {parcel.supplierSku ? ` · SKU ${parcel.supplierSku}` : ''}
                  </div>
                </div>
                {nextSub && (
                  <button
                    type="button"
                    onClick={() => void handleAdvanceParcel(parcel.id, nextSub)}
                    className="px-2.5 py-1.5 font-semibold text-slate-900 bg-white border border-slate-300 rounded hover:bg-slate-100"
                  >
                    Mark {nextSub}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Issues / Exceptions */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <h2 className="font-display text-sm font-bold text-slate-900">
          Issues &amp; Resolutions ({detail.exceptions.length})
        </h2>

        {detail.exceptions.map((ex) => {
          const isOpen = ex.state !== 'resolved';
          const options = VALID_RESOLUTIONS_BY_TYPE[ex.type] || [];
          const draft = resolveDrafts[ex.id] || {
            resolutionType: options[0] || '',
            financialImpactUsd: '0',
            resolutionNote: '',
          };
          return (
            <div
              key={ex.id}
              className={`p-3 rounded border text-xs space-y-2 ${
                isOpen ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono font-semibold">
                  {isOpen ? (
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  )}
                  <span>{ex.type}</span>
                  <span>·</span>
                  <span>{ex.state}</span>
                </div>
                <span className="font-mono text-slate-500">
                  {new Date(ex.openedAt).toLocaleString()}
                </span>
              </div>
              <p className="text-slate-800">{ex.plainLanguageSummary}</p>
              {!isOpen ? (
                <div className="font-mono text-emerald-900">
                  Resolved: {ex.resolutionType} · Impact ${ex.financialImpactUsd.toFixed(2)} ·{' '}
                  {ex.resolutionNote}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-amber-200">
                  <select
                    value={draft.resolutionType}
                    onChange={(e) =>
                      setResolveDrafts((prev) => ({
                        ...prev,
                        [ex.id]: { ...draft, resolutionType: e.target.value },
                      }))
                    }
                    className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                  >
                    {options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    value={draft.financialImpactUsd}
                    onChange={(e) =>
                      setResolveDrafts((prev) => ({
                        ...prev,
                        [ex.id]: { ...draft, financialImpactUsd: e.target.value },
                      }))
                    }
                    placeholder="Credit (+) / Debit (-) USD"
                    className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                  />
                  <input
                    type="text"
                    value={draft.resolutionNote}
                    onChange={(e) =>
                      setResolveDrafts((prev) => ({
                        ...prev,
                        [ex.id]: { ...draft, resolutionNote: e.target.value },
                      }))
                    }
                    placeholder={
                      ex.type === 'TEMPERATURE_EXCURSION'
                        ? 'Required resolution note...'
                        : 'Resolution note...'
                    }
                    className="px-2 py-1.5 border border-slate-300 rounded bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleResolveException(ex.id, ex.type)}
                    className="px-3 py-1.5 font-semibold text-white bg-slate-900 rounded hover:bg-slate-800"
                  >
                    Resolve Issue
                  </button>
                </div>
              )}
            </div>
          );
        })}

        <form onSubmit={handleOpenIssue} className="border-t border-slate-200 pt-3 space-y-2 text-xs">
          <div className="font-semibold text-slate-700">Log New Issue or Reconcile Freight</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={newExType}
              onChange={(e) => setNewExType(e.target.value as ExceptionType)}
              className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
            >
              <option value="SHORT_SHIPMENT">SHORT_SHIPMENT</option>
              <option value="WRONG_ITEM">WRONG_ITEM</option>
              <option value="TEMPERATURE_EXCURSION">TEMPERATURE_EXCURSION</option>
              <option value="LATE_SUPPLIER_ITEM">LATE_SUPPLIER_ITEM</option>
              <option value="FREIGHT_VARIANCE">FREIGHT_VARIANCE (±15%)</option>
            </select>

            {newExType === 'FREIGHT_VARIANCE' ? (
              <>
                <input
                  type="number"
                  step="0.01"
                  value={actualWtKg}
                  onChange={(e) => setActualWtKg(e.target.value)}
                  placeholder="Actual billed kg"
                  className="px-2 py-1.5 border border-slate-300 rounded font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  value={actualFreightUsd}
                  onChange={(e) => setActualFreightUsd(e.target.value)}
                  placeholder="Actual air freight USD"
                  className="px-2 py-1.5 border border-slate-300 rounded font-mono"
                />
              </>
            ) : (
              <input
                type="text"
                value={newExSummary}
                onChange={(e) => setNewExSummary(e.target.value)}
                placeholder="Plain-English summary..."
                className="sm:col-span-2 px-2 py-1.5 border border-slate-300 rounded"
              />
            )}
          </div>
          <button
            type="submit"
            className="px-3 py-1.5 font-semibold text-white bg-amber-700 rounded hover:bg-amber-800"
          >
            {newExType === 'FREIGHT_VARIANCE' ? 'Check Freight Variance' : 'Log Issue'}
          </button>
        </form>
      </section>

      {/* Documents, Status History & Messages Sent */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Status History ({detail.transitions.length})
          </h3>
          <div className="space-y-1.5 max-h-64 overflow-y-auto font-mono">
            {detail.transitions.map((tr) => (
              <div key={tr.id} className="p-2 rounded bg-slate-50 border border-slate-200">
                <div>
                  {tr.fromState} → <strong>{tr.toState}</strong>
                </div>
                <div className="text-slate-500">
                  {new Date(tr.createdAt).toLocaleString()} · {tr.actor}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Messages Sent ({detail.notifications.length})
          </h3>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {detail.notifications.map((n) => (
              <div key={n.id} className="p-2 rounded bg-slate-50 border border-slate-200 space-y-0.5">
                <div className="font-mono text-slate-500">
                  {n.channel} · {n.deliveryStatus} · {new Date(n.createdAt).toLocaleString()}
                </div>
                <div className="text-slate-800">{n.messageBody}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Documents ({detail.documents.length})
          </h3>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {detail.documents.map((doc) => (
              <div
                key={doc.id}
                className="p-2 rounded bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
              >
                <span className="truncate font-medium">{doc.title}</span>
                <a
                  href={doc.signedUrl}
                  className="inline-flex items-center gap-1 text-slate-800 underline shrink-0"
                >
                  <Download className="w-3 h-3" />
                  Get
                </a>
              </div>
            ))}
          </div>

          <form onSubmit={handleDocUpload} className="border-t border-slate-200 pt-2 space-y-2">
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
            >
              <option value="customs_entry">Customs declaration</option>
              <option value="master_air_waybill">Shipping paperwork</option>
              <option value="release_note">Customs release note</option>
              <option value="delivery_proof">Delivery receipt</option>
              <option value="supplier_invoice">Supplier invoice</option>
              <option value="helixpool_invoice">HelixPool receipt</option>
            </select>
            <input
              type="text"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              placeholder="Document label..."
              className="w-full px-2 py-1.5 border border-slate-300 rounded"
            />
            <div className="flex gap-2">
              <label className="flex-1 px-2 py-1.5 text-center bg-slate-100 border border-slate-300 rounded cursor-pointer truncate">
                {docFile ? docFile.name : 'Choose file'}
                <input
                  type="file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const str = String(reader.result || '');
                      setDocFile({
                        name: file.name,
                        mime: file.type || 'application/pdf',
                        base64: str.includes(',') ? str.split(',')[1] : str,
                      });
                    };
                    reader.readAsDataURL(file);
                  }}
                  className="hidden"
                />
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-white bg-slate-900 rounded hover:bg-slate-800"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
