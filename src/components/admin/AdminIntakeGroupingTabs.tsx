import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  PackageCheck,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  calculateParticipantSplits,
  computeLineChargeableWeightKg,
  computePartitionKey,
} from '../../lib/partitionAndCost';
import { TEMP_REGIME_STYLES } from '../../lib/temperatureStyles';
import type {
  AdminBatchDetail,
  IntakeLineItemDto,
  IntakeRequestDto,
  MasterBatchRow,
  TemperatureRegime,
} from '../../types';

const INSTITUTIONS = [
  'Makerere University',
  'UVRI',
  'Infectious Diseases Institute',
  'MUII',
  'MRC/UVRI Uganda',
  'Uganda Cancer Institute',
  'NARO',
  'Mulago National Referral Hospital',
  'Kenya Medical Research Institute',
];

const CITIES = [
  'Kampala',
  'Entebbe',
  'Nairobi',
  'Kigali',
  'Dar es Salaam',
  'Addis Ababa',
  'other',
];

const TEMP_REGIMES: TemperatureRegime[] = [
  'ambient',
  '4C',
  'minus20',
  'minus80',
  'dry_ice',
  'unknown',
];

interface DraftParsedItem {
  localKey: string;
  supplier: string;
  supplier_sku: string;
  description: string;
  product_category: string;
  quantity: number;
  unit_price_usd: number | null;
  temperature_regime: TemperatureRegime;
  hazard_class: string;
  est_weight_g: number;
  est_dims_cm: { l: number; w: number; h: number };
  est_vendor_lead_time_days: number;
  permit_likely: boolean;
  confidence: number;
  ambiguities: string[];
}

function emptyDraftItem(): DraftParsedItem {
  return {
    localKey: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    supplier: 'IDT',
    supplier_sku: '',
    description: '',
    product_category: 'other',
    quantity: 1,
    unit_price_usd: null,
    temperature_regime: 'minus20',
    hazard_class: 'standard',
    est_weight_g: 150,
    est_dims_cm: { l: 15, w: 10, h: 5 },
    est_vendor_lead_time_days: 5,
    permit_likely: false,
    confidence: 0.9,
    ambiguities: [],
  };
}

// ============================================================================
// 1. INTAKE QUEUE PANEL (AI Parsing + Review Queue)
// ============================================================================

export function IntakeQueuePanel({
  adminFetch,
  onChanged,
}: {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onChanged: () => void;
}) {
  const [requests, setRequests] = useState<IntakeRequestDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [queueFilter, setQueueFilter] = useState<'all' | 'unsealed' | 'pending'>('unsealed');
  const [bannerMsg, setBannerMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // New intake form
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [institution, setInstitution] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('Kampala');
  const [neededByDate, setNeededByDate] = useState('');
  const [flexibleCheapest, setFlexibleCheapest] = useState(true);
  const [rawText, setRawText] = useState('');
  const [uploadedFile, setUploadedFile] = useState<{
    name: string;
    mimeType: string;
    dataBase64: string;
  } | null>(null);
  const [parsing, setParsing] = useState(false);
  const [savingIntake, setSavingIntake] = useState(false);
  const [draftItems, setDraftItems] = useState<DraftParsedItem[]>([]);

  // Inline editing drafts for saved queue items
  const [itemEdits, setItemEdits] = useState<
    Record<
      number,
      {
        supplier: string;
        supplierSku: string;
        description: string;
        quantity: number;
        unitPriceUsd: string;
        temperatureRegime: TemperatureRegime;
        estWeightG: number;
      }
    >
  >({});

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/intake');
      const data = (await res.json()) as { requests?: IntakeRequestDto[]; error?: string };
      if (!res.ok) {
        setErrMsg(data.error || 'Could not load intake queue.');
        return;
      }
      const list = data.requests || [];
      setRequests(list);
      const nextEdits: typeof itemEdits = {};
      for (const req of list) {
        for (const item of req.lineItems) {
          nextEdits[item.id] = {
            supplier: item.supplier,
            supplierSku: item.supplierSku,
            description: item.description,
            quantity: item.quantity,
            unitPriceUsd: item.unitPriceUsd !== null ? String(item.unitPriceUsd) : '',
            temperatureRegime: item.temperatureRegime,
            estWeightG: item.estWeightG,
          };
        }
      }
      setItemEdits(nextEdits);
    } catch {
      setErrMsg('Unable to reach server.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleParseWithAi = async () => {
    setErrMsg('');
    setBannerMsg('');
    if (!rawText.trim() && !uploadedFile) {
      setErrMsg('Paste the order text or attach a quote/spreadsheet first.');
      return;
    }
    setParsing(true);
    try {
      const res = await adminFetch('/api/admin/parse-order', {
        method: 'POST',
        body: JSON.stringify({
          rawText,
          institution,
          deliveryCity,
          file: uploadedFile,
        }),
      });
      const data = (await res.json()) as {
        items?: Array<Omit<DraftParsedItem, 'localKey'>>;
        error?: string;
      };
      if (!res.ok) {
        setErrMsg(data.error || 'Order parsing failed.');
        return;
      }
      const mapped = (data.items || []).map((it, idx) => ({
        ...it,
        localKey: `${Date.now()}-${idx}`,
        supplier_sku: it.supplier_sku || '',
        hazard_class: it.hazard_class || 'standard',
      }));
      setDraftItems(mapped.length > 0 ? mapped : [emptyDraftItem()]);
      setBannerMsg(`Parsed ${mapped.length} line item${mapped.length === 1 ? '' : 's'}. Review below before saving.`);
    } catch {
      setErrMsg('Network error during order parsing.');
    } finally {
      setParsing(false);
    }
  };

  const handleSaveIntake = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    setBannerMsg('');
    if (!name.trim() || !whatsapp.trim() || !institution.trim()) {
      setErrMsg('Researcher name, WhatsApp number, and institution are required.');
      return;
    }
    if (draftItems.length === 0) {
      setErrMsg('Parse or add at least one reagent line item before saving.');
      return;
    }
    setSavingIntake(true);
    try {
      const res = await adminFetch('/api/admin/intake', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          whatsapp: whatsapp.trim(),
          institution: institution.trim(),
          deliveryCity,
          neededByDate,
          flexibleCheapest,
          rawText,
          items: draftItems,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrMsg(data.error || 'Failed to save intake order.');
        return;
      }
      setName('');
      setEmail('');
      setWhatsapp('');
      setInstitution('');
      setNeededByDate('');
      setRawText('');
      setUploadedFile(null);
      setDraftItems([]);
      setBannerMsg('Intake request saved to the review queue.');
      await loadQueue();
      onChanged();
    } catch {
      setErrMsg('Network error saving intake request.');
    } finally {
      setSavingIntake(false);
    }
  };

  const handleSaveLineEdit = async (itemId: number) => {
    const draft = itemEdits[itemId];
    if (!draft) return;
    setErrMsg('');
    const res = await adminFetch(`/api/admin/intake/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        supplier: draft.supplier,
        supplierSku: draft.supplierSku,
        description: draft.description,
        quantity: Number(draft.quantity) || 1,
        unitPriceUsd: draft.unitPriceUsd.trim() === '' ? null : Number(draft.unitPriceUsd),
        temperatureRegime: draft.temperatureRegime,
        estWeightG: Number(draft.estWeightG) || 100,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setErrMsg(data.error || 'Failed to save line edit.');
      return;
    }
    setBannerMsg('Line item updated.');
    await loadQueue();
  };

  const handleToggleApprove = async (item: IntakeLineItemDto) => {
    setErrMsg('');
    const res = await adminFetch(`/api/admin/intake/items/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ approved: !item.approved }),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      setErrMsg(data.error || 'Failed to update approval status.');
      return;
    }
    await loadQueue();
    onChanged();
  };

  const handleDeleteRequest = async (requestId: number) => {
    setErrMsg('');
    const res = await adminFetch(`/api/admin/intake/${requestId}`, { method: 'DELETE' });
    if (!res.ok) {
      setErrMsg('Failed to remove intake request.');
      return;
    }
    setBannerMsg('Intake request deleted.');
    await loadQueue();
  };

  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
      if (queueFilter === 'all') return true;
      const hasUnsealed = req.lineItems.some((i) => i.sealedBatchId === null);
      if (queueFilter === 'unsealed') return hasUnsealed;
      return req.lineItems.some((i) => !i.approved && i.sealedBatchId === null);
    });
  }, [requests, queueFilter]);

  return (
    <div className="space-y-6">
      {errMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-xs font-medium text-red-900">
          {errMsg}
        </div>
      )}
      {bannerMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-xs font-medium text-emerald-900">
          {bannerMsg}
        </div>
      )}

      {/* New Order Intake + AI Parser */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Log Incoming Lab Order
            </h2>
            <p className="text-xs text-slate-600">
              Paste WhatsApp text or upload a vendor quote (PDF, CSV, Excel) to parse line items.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDraftItems((prev) => [...prev, emptyDraftItem()])}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
          >
            <Plus className="w-3.5 h-3.5" />
            Add blank item
          </button>
        </div>

        <form onSubmit={handleSaveIntake} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Researcher name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="Dr. Grace Nakato"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">WhatsApp number *</label>
              <input
                type="text"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                required
                placeholder="+256 772 114 220"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@institution.org"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Institution *</label>
              <input
                type="text"
                list="east-africa-institutions"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                required
                placeholder="Makerere University"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
              <datalist id="east-africa-institutions">
                {INSTITUTIONS.map((inst) => (
                  <option key={inst} value={inst} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Delivery city</label>
              <select
                value={deliveryCity}
                onChange={(e) => setDeliveryCity(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Needed by</label>
              <input
                type="date"
                value={neededByDate}
                onChange={(e) => setNeededByDate(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={flexibleCheapest}
                  onChange={(e) => setFlexibleCheapest(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Flexible timing — researcher prefers lowest pooled shipping cost
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              What did they send? (Paste WhatsApp text, oligo sequences, SKUs, or vendor table)
            </label>
            <textarea
              rows={3}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Paste request text..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-200">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadedFile ? uploadedFile.name : 'Attach PDF / CSV / XLSX / TXT'}</span>
                <input
                  type="file"
                  accept=".pdf,.csv,.xlsx,.txt"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const str = String(reader.result || '');
                      setUploadedFile({
                        name: file.name,
                        mimeType: file.type || 'application/octet-stream',
                        dataBase64: str.includes(',') ? str.split(',')[1] : str,
                      });
                    };
                    reader.readAsDataURL(file);
                  }}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={handleParseWithAi}
                disabled={parsing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {parsing ? 'Parsing order...' : 'Parse with AI'}
              </button>
            </div>
          </div>

          {draftItems.length > 0 && (
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="text-xs font-bold text-slate-900">
                Parsed Line Items ({draftItems.length})
              </div>
              {draftItems.map((it, idx) => (
                <div
                  key={it.localKey}
                  className={`p-3 rounded-lg border text-xs space-y-2 ${
                    it.confidence < 0.7
                      ? 'border-amber-400 bg-amber-50/70'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-slate-600 tabular-nums">
                      Item {idx + 1} · Confidence {Math.round(it.confidence * 100)}%
                      {it.confidence < 0.7 ? ' — verify carefully' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftItems((prev) => prev.filter((x) => x.localKey !== it.localKey))
                      }
                      className="text-red-700 hover:underline"
                    >
                      Remove
                    </button>
                  </div>

                  {it.ambiguities.length > 0 && (
                    <div className="text-amber-900 font-medium">
                      Ambiguities: {it.ambiguities.join('; ')}
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    <input
                      type="text"
                      value={it.supplier}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((x) =>
                            x.localKey === it.localKey ? { ...x, supplier: e.target.value } : x
                          )
                        )
                      }
                      placeholder="Supplier"
                      className="px-2 py-1.5 border border-slate-300 rounded bg-white"
                    />
                    <input
                      type="text"
                      value={it.supplier_sku}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((x) =>
                            x.localKey === it.localKey ? { ...x, supplier_sku: e.target.value } : x
                          )
                        )
                      }
                      placeholder="SKU"
                      className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                    />
                    <input
                      type="text"
                      value={it.description}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((x) =>
                            x.localKey === it.localKey ? { ...x, description: e.target.value } : x
                          )
                        )
                      }
                      placeholder="Description"
                      className="col-span-2 px-2 py-1.5 border border-slate-300 rounded bg-white"
                    />
                    <input
                      type="number"
                      min={1}
                      value={it.quantity}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((x) =>
                            x.localKey === it.localKey
                              ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) }
                              : x
                          )
                        )
                      }
                      placeholder="Qty"
                      className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                    />
                    <select
                      value={it.temperature_regime}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((x) =>
                            x.localKey === it.localKey
                              ? {
                                  ...x,
                                  temperature_regime: e.target.value as TemperatureRegime,
                                }
                              : x
                          )
                        )
                      }
                      className="px-2 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      {TEMP_REGIMES.map((tr) => (
                        <option key={tr} value={tr}>
                          {TEMP_REGIME_STYLES[tr].shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}

              <button
                type="submit"
                disabled={savingIntake}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50"
              >
                {savingIntake ? 'Saving...' : 'Save to Intake Queue'}
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Review Queue List */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-slate-900">
            Intake Review Queue ({filteredRequests.length})
          </h2>
          <div className="flex items-center gap-1.5 text-xs">
            {(['unsealed', 'pending', 'all'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setQueueFilter(f)}
                className={`px-3 py-1.5 font-semibold rounded-md border ${
                  queueFilter === f
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {f === 'unsealed' ? 'Unsealed' : f === 'pending' ? 'Needs Approval' : 'All'}
              </button>
            ))}
          </div>
        </div>

        {loading && requests.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-600">
            Loading intake requests...
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-600">
            No intake requests match this filter.
          </div>
        ) : (
          filteredRequests.map((req) => (
            <div
              key={req.id}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                    <span>{req.name}</span>
                    {req.isDemo && (
                      <span className="text-xs font-semibold text-amber-800">DEMO</span>
                    )}
                    <span className="text-slate-400">·</span>
                    <span className="font-medium text-slate-700">{req.institution}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-medium text-slate-700">{req.deliveryCity}</span>
                  </div>
                  <div className="text-xs text-slate-600 font-mono tabular-nums">
                    {req.whatsapp}
                    {req.email ? ` · ${req.email}` : ''}
                    {req.neededByDate ? ` · Needed ${req.neededByDate}` : ''}
                    {req.flexibleCheapest ? ' · Flexible timing' : ''}
                    {` · Status: ${req.status}`}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDeleteRequest(req.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>

              {req.rawText && (
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 whitespace-pre-wrap">
                  {req.rawText}
                </div>
              )}

              <div className="space-y-2">
                {req.lineItems.map((item) => {
                  const edit = itemEdits[item.id];
                  const lowConfidence = item.confidence < 0.7;
                  const tempStyle =
                    TEMP_REGIME_STYLES[item.temperatureRegime] || TEMP_REGIME_STYLES.unknown;

                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-lg border text-xs space-y-2 ${
                        lowConfidence
                          ? 'border-amber-400 bg-amber-50/70'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                          <span className="font-semibold text-slate-900">
                            {tempStyle.symbol} {tempStyle.shortLabel}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span
                            className={
                              lowConfidence ? 'font-bold text-amber-900' : 'text-slate-600'
                            }
                          >
                            Confidence {Math.round(item.confidence * 100)}%
                          </span>
                          {lowConfidence && (
                            <span className="inline-flex items-center gap-1 font-sans font-semibold text-amber-900">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Review flagged (&lt;70%)
                            </span>
                          )}
                          {item.permitLikely && (
                            <>
                              <span className="text-slate-400">·</span>
                              <span className="font-sans font-semibold text-red-800">
                                Permit likely required
                              </span>
                            </>
                          )}
                        </div>

                        {item.sealedBatchId ? (
                          <span className="font-mono text-emerald-800 font-semibold">
                            Sealed into batch #{item.sealedBatchId}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleToggleApprove(item)}
                            className={`inline-flex items-center gap-1 px-3 py-1 font-semibold rounded border ${
                              item.approved
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-slate-100 text-slate-900 border-slate-300 hover:bg-slate-200'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            {item.approved ? 'Approved for Batching' : 'Approve Item'}
                          </button>
                        )}
                      </div>

                      {item.ambiguities.length > 0 && (
                        <div className="text-amber-900 font-medium">
                          Note: {item.ambiguities.join(' · ')}
                        </div>
                      )}

                      {edit && (
                        <div className="grid grid-cols-2 sm:grid-cols-8 gap-2 items-center">
                          <input
                            type="text"
                            disabled={item.sealedBatchId !== null}
                            value={edit.supplier}
                            onChange={(e) =>
                              setItemEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edit, supplier: e.target.value },
                              }))
                            }
                            className="px-2 py-1.5 border border-slate-300 rounded bg-white"
                            aria-label="Supplier"
                          />
                          <input
                            type="text"
                            disabled={item.sealedBatchId !== null}
                            value={edit.supplierSku}
                            onChange={(e) =>
                              setItemEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edit, supplierSku: e.target.value },
                              }))
                            }
                            placeholder="SKU"
                            className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                          />
                          <input
                            type="text"
                            disabled={item.sealedBatchId !== null}
                            value={edit.description}
                            onChange={(e) =>
                              setItemEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edit, description: e.target.value },
                              }))
                            }
                            className="col-span-2 px-2 py-1.5 border border-slate-300 rounded bg-white"
                          />
                          <input
                            type="number"
                            min={1}
                            disabled={item.sealedBatchId !== null}
                            value={edit.quantity}
                            onChange={(e) =>
                              setItemEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edit, quantity: Number(e.target.value) || 1 },
                              }))
                            }
                            className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                          />
                          <select
                            disabled={item.sealedBatchId !== null}
                            value={edit.temperatureRegime}
                            onChange={(e) =>
                              setItemEdits((prev) => ({
                                ...prev,
                                [item.id]: {
                                  ...edit,
                                  temperatureRegime: e.target.value as TemperatureRegime,
                                },
                              }))
                            }
                            className="px-2 py-1.5 border border-slate-300 rounded bg-white"
                          >
                            {TEMP_REGIMES.map((tr) => (
                              <option key={tr} value={tr}>
                                {TEMP_REGIME_STYLES[tr].shortLabel}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={10}
                            disabled={item.sealedBatchId !== null}
                            value={edit.estWeightG}
                            onChange={(e) =>
                              setItemEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edit, estWeightG: Number(e.target.value) || 100 },
                              }))
                            }
                            title="Weight (grams)"
                            className="px-2 py-1.5 border border-slate-300 rounded bg-white font-mono"
                          />
                          {item.sealedBatchId === null && (
                            <button
                              type="button"
                              onClick={() => void handleSaveLineEdit(item.id)}
                              className="px-2.5 py-1.5 font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                            >
                              Save
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

// ============================================================================
// 2. GROUPING BOARD + BATCH SEALING (Hard Temperature Separation)
// ============================================================================

interface ApprovedQueueLine {
  item: IntakeLineItemDto;
  request: IntakeRequestDto;
  chargeableWtKg: number;
  partitionKey: string;
}

export function GroupingBoardPanel({
  adminFetch,
  onBatchSealed,
}: {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onBatchSealed: (batchId: number) => void;
}) {
  const [requests, setRequests] = useState<IntakeRequestDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Record<number, boolean>>({});
  const [sealConfigs, setSealConfigs] = useState<
    Record<string, { departureDate: string; carrier: string; freightEstimateUsd: string }>
  >({});
  const [sealingKey, setSealingKey] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState('');
  const [msg, setMsg] = useState('');

  const defaultDeparture = useMemo(
    () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    []
  );

  const loadApproved = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/intake');
      const data = (await res.json()) as { requests?: IntakeRequestDto[]; error?: string };
      if (!res.ok) {
        setErrMsg(data.error || 'Unable to load approved items.');
        return;
      }
      const list = data.requests || [];
      setRequests(list);

      const initialSelected: Record<number, boolean> = {};
      for (const req of list) {
        for (const it of req.lineItems) {
          if (it.approved && it.sealedBatchId === null) {
            initialSelected[it.id] = true;
          }
        }
      }
      setSelectedIds(initialSelected);
    } catch {
      setErrMsg('Unable to connect to server.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void loadApproved();
  }, [loadApproved]);

  const temperatureSections = useMemo(() => {
    const approvedLines: ApprovedQueueLine[] = [];
    for (const req of requests) {
      for (const item of req.lineItems) {
        if (!item.approved || item.sealedBatchId !== null) continue;
        const partitionKey = computePartitionKey({
          supplier: item.supplier,
          shipFromRegion: item.shipFromRegion,
          temperatureRegime: item.temperatureRegime,
          destinationCity: req.deliveryCity,
          hazardClass: item.hazardClass,
        });
        const chargeableWtKg = computeLineChargeableWeightKg({
          estWeightG: item.estWeightG,
          dimsCm: item.dimsCm,
          quantity: item.quantity,
        });
        approvedLines.push({ item, request: req, chargeableWtKg, partitionKey });
      }
    }

    const byTemp = new Map<TemperatureRegime, Map<string, ApprovedQueueLine[]>>();
    for (const line of approvedLines) {
      const reg = line.item.temperatureRegime || 'unknown';
      if (!byTemp.has(reg)) byTemp.set(reg, new Map());
      const partMap = byTemp.get(reg)!;
      const arr = partMap.get(line.partitionKey) || [];
      arr.push(line);
      partMap.set(line.partitionKey, arr);
    }

    return TEMP_REGIMES.filter((reg) => byTemp.has(reg)).map((reg) => ({
      regime: reg,
      partitions: Array.from(byTemp.get(reg)!.entries()).map(([key, lines]) => ({
        partitionKey: key,
        lines,
        totalWtKg: Number(lines.reduce((s, l) => s + l.chargeableWtKg, 0).toFixed(2)),
        participantCount: new Set(lines.map((l) => l.request.id)).size,
      })),
    }));
  }, [requests]);

  const handleSealPartition = async (partitionKey: string, lines: ApprovedQueueLine[]) => {
    setErrMsg('');
    setMsg('');
    const chosenIds = lines.filter((l) => selectedIds[l.item.id]).map((l) => l.item.id);
    if (chosenIds.length === 0) {
      setErrMsg('Select at least one line item in that group to seal.');
      return;
    }

    const chosenWt = lines
      .filter((l) => selectedIds[l.item.id])
      .reduce((s, l) => s + l.chargeableWtKg, 0);
    const cfg = sealConfigs[partitionKey] || {
      departureDate: defaultDeparture,
      carrier: 'DHL',
      freightEstimateUsd: String(Math.max(120, Math.round(chosenWt * 32))),
    };

    setSealingKey(partitionKey);
    try {
      const res = await adminFetch('/api/admin/batches/seal', {
        method: 'POST',
        body: JSON.stringify({
          lineItemIds: chosenIds,
          departureDate: cfg.departureDate,
          carrier: cfg.carrier,
          freightEstimateUsd: Number(cfg.freightEstimateUsd) || undefined,
        }),
      });
      const data = (await res.json()) as { batch?: { id: number; batchRef: string }; error?: string };
      if (!res.ok || !data.batch) {
        setErrMsg(data.error || 'Could not seal batch.');
        return;
      }
      setMsg(`Sealed new batch ${data.batch.batchRef}.`);
      await loadApproved();
      onBatchSealed(data.batch.id);
    } catch {
      setErrMsg('Network error sealing batch.');
    } finally {
      setSealingKey(null);
    }
  };

  if (loading && requests.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-600">
        Loading approved items ready for grouping...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-base font-bold text-slate-900">
          Grouping Board &amp; Batch Sealing
        </h2>
        <p className="text-xs text-slate-600">
          Approved intake items are hard-separated by temperature regime, then grouped by supplier,
          origin region, destination city, and hazard class.
        </p>
      </div>

      {errMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-xs font-medium text-red-900">
          {errMsg}
        </div>
      )}
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-xs font-medium text-emerald-900">
          {msg}
        </div>
      )}

      {temperatureSections.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-600">
          No approved, unsealed line items waiting to be grouped. Approve items in the Intake Queue
          tab first.
        </div>
      ) : (
        temperatureSections.map(({ regime, partitions }) => {
          const style = TEMP_REGIME_STYLES[regime] || TEMP_REGIME_STYLES.unknown;
          return (
            <section
              key={regime}
              className={`rounded-xl border-2 overflow-hidden ${style.cardClass}`}
            >
              <div className={`px-4 py-3 flex items-center justify-between ${style.headerClass}`}>
                <div className="font-display text-sm font-bold flex items-center gap-2">
                  <span>{style.symbol}</span>
                  <span>{style.label}</span>
                </div>
                <span className="text-xs font-mono tabular-nums">
                  {partitions.length} partition group{partitions.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="p-4 space-y-4">
                {partitions.map((part) => {
                  const first = part.lines[0];
                  const cfg = sealConfigs[part.partitionKey] || {
                    departureDate: defaultDeparture,
                    carrier: 'DHL',
                    freightEstimateUsd: String(Math.max(120, Math.round(part.totalWtKg * 32))),
                  };

                  return (
                    <div
                      key={part.partitionKey}
                      className="bg-white border border-slate-300 rounded-lg p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            {first.item.supplier} ({first.item.shipFromRegion}) →{' '}
                            {first.request.deliveryCity}
                          </div>
                          <div className="text-xs font-mono text-slate-600 tabular-nums">
                            {part.participantCount} lab{part.participantCount === 1 ? '' : 's'} ·{' '}
                            {part.lines.length} line{part.lines.length === 1 ? '' : 's'} · Est wt{' '}
                            {part.totalWtKg.toFixed(2)} kg · Hazard: {first.item.hazardClass || 'standard'}
                          </div>
                        </div>
                      </div>

                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {part.lines.map(({ item, request, chargeableWtKg }) => (
                          <label
                            key={item.id}
                            className="p-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer hover:bg-slate-50"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedIds[item.id])}
                                onChange={(e) =>
                                  setSelectedIds((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.checked,
                                  }))
                                }
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 truncate">
                                  {item.description} × {item.quantity}
                                </div>
                                <div className="text-slate-600">
                                  {request.name} ({request.institution})
                                  {request.isDemo ? ' · DEMO' : ''}
                                </div>
                              </div>
                            </div>
                            <span className="font-mono tabular-nums text-slate-700 shrink-0">
                              {chargeableWtKg.toFixed(2)} kg
                            </span>
                          </label>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1 text-xs">
                        <div>
                          <label className="block text-slate-600 mb-1">Planned departure</label>
                          <input
                            type="date"
                            value={cfg.departureDate}
                            onChange={(e) =>
                              setSealConfigs((prev) => ({
                                ...prev,
                                [part.partitionKey]: { ...cfg, departureDate: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1">Carrier</label>
                          <select
                            value={cfg.carrier}
                            onChange={(e) =>
                              setSealConfigs((prev) => ({
                                ...prev,
                                [part.partitionKey]: { ...cfg, carrier: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                          >
                            <option value="DHL">DHL Express</option>
                            <option value="FEDEX">FedEx Priority</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1">Freight est. (USD)</label>
                          <input
                            type="number"
                            min={0}
                            step="1"
                            value={cfg.freightEstimateUsd}
                            onChange={(e) =>
                              setSealConfigs((prev) => ({
                                ...prev,
                                [part.partitionKey]: {
                                  ...cfg,
                                  freightEstimateUsd: e.target.value,
                                },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono"
                          />
                        </div>
                        <div className="flex items-end">
                          <button
                            type="button"
                            disabled={sealingKey === part.partitionKey}
                            onClick={() => void handleSealPartition(part.partitionKey, part.lines)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 font-semibold text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-50"
                          >
                            <PackageCheck className="w-4 h-4" />
                            {sealingKey === part.partitionKey ? 'Sealing...' : 'Seal Batch'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}

// ============================================================================
// 3. COST ALLOCATION CALCULATOR
// ============================================================================

export function CostAllocationCalculatorPanel({
  adminFetch,
  batches,
  onSaved,
}: {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  batches: MasterBatchRow[];
  onSaved: () => void;
}) {
  const [selectedBatchId, setSelectedBatchId] = useState<number>(batches[0]?.id || 0);
  const [detail, setDetail] = useState<AdminBatchDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const [assumptions, setAssumptions] = useState({
    freightEstimateUsd: '280',
    customsEntryFeeUsd: '45',
    clearingAgentFeeUsd: '55',
    perLineCustomsUsd: '5',
    consolidatorHandlingUsd: '20',
    serviceFeePerParticipantUsd: '15',
    specialChargesUsd: '0',
  });

  useEffect(() => {
    if (!selectedBatchId && batches.length > 0) {
      setSelectedBatchId(batches[0].id);
    }
  }, [batches, selectedBatchId]);

  useEffect(() => {
    if (!selectedBatchId) return;
    let active = true;
    (async () => {
      setLoading(true);
      setErrMsg('');
      try {
        const res = await adminFetch(`/api/admin/batches/${selectedBatchId}`);
        const data = (await res.json()) as AdminBatchDetail & { error?: string };
        if (!res.ok) {
          if (active) setErrMsg(data.error || 'Could not load batch.');
          return;
        }
        if (active) {
          setDetail(data);
          setAssumptions({
            freightEstimateUsd: String(data.batch.freightEstimateUsd),
            customsEntryFeeUsd: String(data.batch.customsEntryFeeUsd),
            clearingAgentFeeUsd: String(data.batch.clearingAgentFeeUsd),
            perLineCustomsUsd: String(data.batch.perLineCustomsUsd),
            consolidatorHandlingUsd: String(data.batch.consolidatorHandlingUsd),
            serviceFeePerParticipantUsd: String(data.batch.serviceFeePerParticipantUsd),
            specialChargesUsd: String(
              data.participants.reduce(
                (s, p) => s + Number(p.allocation.specialChargesUsd || 0),
                0
              )
            ),
          });
        }
      } catch {
        if (active) setErrMsg('Failed to reach server.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [adminFetch, selectedBatchId]);

  const computedSplits = useMemo(() => {
    if (!detail) return [];
    return calculateParticipantSplits(
      detail.participants.map((p) => ({
        key: String(p.id),
        name: p.name,
        institution: p.institution,
        chargeableWtKg: p.chargeableWtKg,
        lineCount: Math.max(1, p.lineCount),
      })),
      {
        freightEstimateUsd: Number(assumptions.freightEstimateUsd) || 0,
        customsEntryFeeUsd: Number(assumptions.customsEntryFeeUsd) || 0,
        clearingAgentFeeUsd: Number(assumptions.clearingAgentFeeUsd) || 0,
        perLineCustomsUsd: Number(assumptions.perLineCustomsUsd) || 0,
        consolidatorHandlingUsd: Number(assumptions.consolidatorHandlingUsd) || 0,
        serviceFeePerParticipantUsd: Number(assumptions.serviceFeePerParticipantUsd) || 0,
        specialChargesUsd: Number(assumptions.specialChargesUsd) || 0,
      }
    );
  }, [detail, assumptions]);

  const handleSaveAllocation = async () => {
    if (!detail) return;
    setSaving(true);
    setErrMsg('');
    setMsg('');
    try {
      const res = await adminFetch(`/api/admin/batches/${detail.batch.id}/recalculate-costs`, {
        method: 'POST',
        body: JSON.stringify({
          freightEstimateUsd: Number(assumptions.freightEstimateUsd) || 0,
          customsEntryFeeUsd: Number(assumptions.customsEntryFeeUsd) || 0,
          clearingAgentFeeUsd: Number(assumptions.clearingAgentFeeUsd) || 0,
          perLineCustomsUsd: Number(assumptions.perLineCustomsUsd) || 0,
          consolidatorHandlingUsd: Number(assumptions.consolidatorHandlingUsd) || 0,
          serviceFeePerParticipantUsd: Number(assumptions.serviceFeePerParticipantUsd) || 0,
          specialChargesUsd: Number(assumptions.specialChargesUsd) || 0,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrMsg(data.error || 'Could not update batch allocation.');
        return;
      }
      setMsg(`Saved updated participant cost splits on ${detail.batch.batchRef}.`);
      onSaved();
    } catch {
      setErrMsg('Network error saving allocation.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">
            Cost Allocation Calculator
          </h2>
          <p className="text-xs text-slate-600">
            Adjust air freight, fixed Entebbe clearance, per-line customs, and handling fees to
            preview and update exact participant totals.
          </p>
        </div>

        <select
          value={selectedBatchId}
          onChange={(e) => {
            setMsg('');
            setSelectedBatchId(Number(e.target.value));
          }}
          className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
        >
          {batches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.batchRef}
              {b.isDemo ? ' (DEMO)' : ''} — {b.supplier} · {b.destinationCity}
            </option>
          ))}
        </select>
      </div>

      {errMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-xs text-red-900">
          {errMsg}
        </div>
      )}
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-xs text-emerald-900">
          {msg}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
          {(
            [
              ['freightEstimateUsd', 'Air Freight ($)'],
              ['customsEntryFeeUsd', 'Customs Entry ($)'],
              ['clearingAgentFeeUsd', 'Clearing Agent ($)'],
              ['consolidatorHandlingUsd', 'Consolidator ($)'],
              ['perLineCustomsUsd', 'Per-Line Fee ($)'],
              ['specialChargesUsd', 'Special / Cold ($)'],
              ['serviceFeePerParticipantUsd', 'Service Fee / Lab ($)'],
            ] as const
          ).map(([key, label]) => (
            <div key={key}>
              <label className="block font-medium text-slate-700 mb-1">{label}</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={assumptions[key]}
                onChange={(e) =>
                  setAssumptions((prev) => ({ ...prev, [key]: e.target.value }))
                }
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono tabular-nums"
              />
            </div>
          ))}
        </div>

        {loading ? (
          <div className="text-xs text-slate-600 py-4">Loading batch participants...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Participant</th>
                  <th className="py-2 pr-3 font-semibold text-right">Wt (kg)</th>
                  <th className="py-2 pr-3 font-semibold text-right">Lines</th>
                  <th className="py-2 pr-3 font-semibold text-right">Freight</th>
                  <th className="py-2 pr-3 font-semibold text-right">Fixed Customs</th>
                  <th className="py-2 pr-3 font-semibold text-right">Per-Line</th>
                  <th className="py-2 pr-3 font-semibold text-right">Special</th>
                  <th className="py-2 pr-3 font-semibold text-right">Our Fee</th>
                  <th className="py-2 font-semibold text-right">Total Owed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {computedSplits.map((sp) => (
                  <tr key={sp.key}>
                    <td className="py-2.5 pr-3 font-sans">
                      <div className="font-semibold text-slate-900">{sp.name}</div>
                      <div className="text-slate-600">{sp.institution}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-right">{sp.chargeableWtKg.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">{sp.lineCount}</td>
                    <td className="py-2.5 pr-3 text-right">${sp.freightShareUsd.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">${sp.fixedShareUsd.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">${sp.perLineShareUsd.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">${sp.specialChargesUsd.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">${sp.serviceFeeUsd.toFixed(2)}</td>
                    <td className="py-2.5 text-right font-bold text-slate-900">
                      ${sp.netPayableUsd.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-mono tabular-nums font-bold text-slate-900">
                  <td className="py-2.5 pr-3 font-sans">Batch Total</td>
                  <td className="py-2.5 pr-3 text-right">
                    {computedSplits.reduce((s, r) => s + r.chargeableWtKg, 0).toFixed(2)}
                  </td>
                  <td className="py-2.5 pr-3 text-right">
                    {computedSplits.reduce((s, r) => s + r.lineCount, 0)}
                  </td>
                  <td className="py-2.5 pr-3 text-right">
                    ${computedSplits.reduce((s, r) => s + r.freightShareUsd, 0).toFixed(2)}
                  </td>
                  <td className="py-2.5 pr-3 text-right">
                    ${computedSplits.reduce((s, r) => s + r.fixedShareUsd, 0).toFixed(2)}
                  </td>
                  <td className="py-2.5 pr-3 text-right">
                    ${computedSplits.reduce((s, r) => s + r.perLineShareUsd, 0).toFixed(2)}
                  </td>
                  <td className="py-2.5 pr-3 text-right">
                    ${computedSplits.reduce((s, r) => s + r.specialChargesUsd, 0).toFixed(2)}
                  </td>
                  <td className="py-2.5 pr-3 text-right">
                    ${computedSplits.reduce((s, r) => s + r.serviceFeeUsd, 0).toFixed(2)}
                  </td>
                  <td className="py-2.5 text-right">
                    ${computedSplits.reduce((s, r) => s + r.netPayableUsd, 0).toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving || !detail}
            onClick={() => void handleSaveAllocation()}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Allocation to Batch'}
          </button>
        </div>
      </section>
    </div>
  );
}
