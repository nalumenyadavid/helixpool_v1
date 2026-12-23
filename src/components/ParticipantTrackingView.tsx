import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  MessageCircle,
  Phone,
} from 'lucide-react';
import type { PublicOrderResponse } from '../types';

function readInitialCredentials(): { batchRef: string; token: string } {
  if (typeof window === 'undefined') return { batchRef: '', token: '' };
  const params = new URLSearchParams(window.location.search);
  const qBatch = (params.get('batch') || '').trim();
  const qToken = (params.get('token') || '').trim();
  if (qBatch && qToken) return { batchRef: qBatch, token: qToken };

  const hash = window.location.hash || '';
  if (hash.startsWith('#/track/')) {
    const segments = hash.slice('#/track/'.length).split('/');
    if (segments.length >= 2) {
      return {
        batchRef: decodeURIComponent(segments[0] || '').trim(),
        token: decodeURIComponent(segments[1] || '').trim(),
      };
    }
  }
  return { batchRef: '', token: '' };
}

export function ParticipantTrackingView() {
  const initial = readInitialCredentials();
  const [batchInput, setBatchInput] = useState(initial.batchRef);
  const [tokenInput, setTokenInput] = useState(initial.token);
  const [order, setOrder] = useState<PublicOrderResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [showLookupForm, setShowLookupForm] = useState(!initial.batchRef || !initial.token);

  const [costExpanded, setCostExpanded] = useState(false);
  const [docsExpanded, setDocsExpanded] = useState(false);

  const loadOrder = async (ref: string, tok: string) => {
    const cleanRef = ref.trim();
    const cleanTok = tok.trim();
    if (!cleanRef || !cleanTok) {
      setErrorMsg('Please enter both your batch reference and your tracking code.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(
        `/api/track/${encodeURIComponent(cleanRef)}/${encodeURIComponent(cleanTok)}`
      );
      const data = (await res.json()) as PublicOrderResponse & { error?: string };
      if (!res.ok) {
        setOrder(null);
        setShowLookupForm(true);
        setErrorMsg(
          data.error ||
            'We could not find an order matching that batch reference and tracking code.'
        );
        return;
      }

      setOrder(data);
      setShowLookupForm(false);
      setCostExpanded(false);
      setDocsExpanded(false);
      const nextUrl = `${window.location.pathname}?batch=${encodeURIComponent(
        cleanRef.toUpperCase()
      )}&token=${encodeURIComponent(cleanTok)}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      setErrorMsg('Unable to check your order right now. Please try again in a moment.');
    } finally {
      setLoading(false);
    }
  };

  const loadSingleDemoOrder = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/public/demo-order');
      const data = (await res.json()) as { batchRef?: string; token?: string; error?: string };
      if (!res.ok || !data.batchRef || !data.token) {
        setErrorMsg(data.error || 'Demo order could not be loaded.');
        setLoading(false);
        return;
      }
      setBatchInput(data.batchRef);
      setTokenInput(data.token);
      await loadOrder(data.batchRef, data.token);
    } catch {
      setErrorMsg('Unable to load the demo order right now.');
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initial.batchRef && initial.token) {
      void loadOrder(initial.batchRef, initial.token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadOrder(batchInput, tokenInput);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
        {/* Clean unboxed brand mark — zero navigation, zero admin hint */}
        <div className="flex items-center justify-between gap-4">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">
            HelixPool
          </span>
          {order && !showLookupForm && (
            <button
              type="button"
              onClick={() => setShowLookupForm(true)}
              className="min-h-[44px] px-2 text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
            >
              Check a different order
            </button>
          )}
        </div>

        {/* Lookup Form (shown when no order is loaded, or when researcher clicks Check a different order) */}
        {showLookupForm && (
          <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="space-y-1">
              <h1 className="font-display text-xl font-bold text-slate-900">
                Check your reagent order
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Enter the batch reference and tracking code from your WhatsApp or email message.
              </p>
            </div>

            <form onSubmit={handleFormSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="batch-ref-input"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Batch reference
                </label>
                <input
                  id="batch-ref-input"
                  type="text"
                  value={batchInput}
                  onChange={(e) => setBatchInput(e.target.value)}
                  placeholder="For example: HPB-2612-10"
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-base bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              <div>
                <label
                  htmlFor="tracking-token-input"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Tracking code
                </label>
                <input
                  id="tracking-token-input"
                  type="text"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste the code from your message"
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-base bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              {errorMsg && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] px-5 py-3 text-base font-semibold text-white bg-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {loading ? 'Checking...' : 'Check my order'}
              </button>
            </form>

            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <p className="text-xs text-slate-500">
                Sample data for demonstration only (fictional order).
              </p>
              <button
                type="button"
                onClick={loadSingleDemoOrder}
                disabled={loading}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-xl hover:bg-slate-200 transition-colors whitespace-nowrap"
              >
                View fictional demo order
              </button>
            </div>
          </section>
        )}

        {/* Active Single-Order View */}
        {order && (
          <div className="space-y-5">
            {order.isDemo && (
              <p className="text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5">
                Demo preview — fictional sample order shown for testing.
              </p>
            )}

            {/* 1. ONE SENTENCE, LARGE, PLAIN ENGLISH */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-7">
              <h1
                className="font-display text-2xl sm:text-3xl font-bold text-slate-900 leading-snug"
                style={{ textWrap: 'balance' }}
              >
                {order.headlineSentence}
              </h1>
            </section>

            {/* 2. FIVE-STEP PROGRESS LINE ONLY */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
              <ol className="space-y-4">
                {order.steps.map((step, index) => {
                  const isDone = step.status === 'completed';
                  const isCurrent = step.status === 'current';
                  return (
                    <li key={step.key} className="flex items-start gap-3.5">
                      <div className="flex flex-col items-center shrink-0 pt-0.5">
                        {isDone ? (
                          <span className="w-6 h-6 rounded-full bg-emerald-700 text-white inline-flex items-center justify-center">
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : isCurrent ? (
                          <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-semibold inline-flex items-center justify-center tabular-nums">
                            {index + 1}
                          </span>
                        ) : (
                          <span className="w-6 h-6 rounded-full border border-slate-300 bg-white text-slate-400 text-xs font-medium inline-flex items-center justify-center tabular-nums">
                            {index + 1}
                          </span>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div
                          className={`text-base leading-snug ${
                            isCurrent
                              ? 'font-bold text-slate-900'
                              : isDone
                              ? 'font-medium text-slate-700'
                              : 'font-normal text-slate-400'
                          }`}
                        >
                          {step.label}
                        </div>
                        {isCurrent && step.detail && (
                          <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                            {step.detail}
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>

            {/* 3. YOUR ITEMS — Product name & quantity only */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900">Your items</h2>
              <ul className="divide-y divide-slate-100">
                {order.items.map((item, idx) => (
                  <li
                    key={idx}
                    className="py-2.5 flex items-baseline justify-between gap-4 text-sm"
                  >
                    <span className="text-slate-900 font-medium">{item.name}</span>
                    <span className="text-slate-600 font-mono tabular-nums shrink-0">
                      × {item.quantity}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            {/* 4. YOUR COST */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900">Your cost</h2>

              <dl className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-600">Shipping share</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    ${order.cost.shippingShareUsd.toFixed(2)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-600">Customs and clearing</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    ${order.cost.customsAndClearingUsd.toFixed(2)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-600">Our fee</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    ${order.cost.ourFeeUsd.toFixed(2)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 pt-2.5 border-t border-slate-200 text-base font-bold">
                  <dt className="text-slate-900">Total</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    ${order.cost.totalUsd.toFixed(2)}
                  </dd>
                </div>
              </dl>

              <p className="text-sm text-slate-600">
                You would have paid about ${order.cost.soloShippingEstimateUsd} shipping this on
                your own.
              </p>

              <div>
                <button
                  type="button"
                  onClick={() => setCostExpanded((prev) => !prev)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4"
                >
                  {costExpanded ? 'Hide cost details' : 'How was this worked out?'}
                  {costExpanded ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>

                {costExpanded && (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                    <div className="flex justify-between gap-4">
                      <span>Weight billed for your items</span>
                      <span className="font-mono tabular-nums">
                        {order.cost.breakdown.chargeableWtKg.toFixed(2)} kg
                      </span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span>Shared Entebbe customs entry and agent fees</span>
                      <span className="font-mono tabular-nums">
                        ${order.cost.breakdown.fixedCustomsShareUsd.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span>Per-item customs processing ({order.cost.breakdown.lineCount} items)</span>
                      <span className="font-mono tabular-nums">
                        ${order.cost.breakdown.perLineCustomsUsd.toFixed(2)}
                      </span>
                    </div>
                    {order.cost.breakdown.specialChargesUsd > 0 && (
                      <div className="flex justify-between gap-4">
                        <span>Cold packaging or permit handling</span>
                        <span className="font-mono tabular-nums">
                          ${order.cost.breakdown.specialChargesUsd.toFixed(2)}
                        </span>
                      </div>
                    )}
                    {order.cost.breakdown.creditsAppliedUsd !== 0 && (
                      <div className="flex justify-between gap-4">
                        <span>Account credit or weight adjustment</span>
                        <span className="font-mono tabular-nums">
                          {order.cost.breakdown.creditsAppliedUsd >= 0 ? '−' : '+'}$
                          {Math.abs(order.cost.breakdown.creditsAppliedUsd).toFixed(2)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* 5. NEED HELP? — Large prominent WhatsApp button + real phone number */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900">Need help?</h2>
              <p className="text-sm text-slate-600">
                Message or call our Kampala team directly.
              </p>

              <a
                href={order.helpContact.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[52px] px-5 py-3.5 flex items-center justify-center gap-2.5 text-base font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors"
              >
                <MessageCircle className="w-5 h-5 shrink-0" />
                WhatsApp us ({order.helpContact.phoneDisplay})
              </a>

              <a
                href={order.helpContact.telHref}
                className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-center gap-2 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition-colors"
              >
                <Phone className="w-4 h-4 shrink-0" />
                Call {order.helpContact.phoneDisplay}
              </a>
            </section>

            {/* 6. DOCUMENTS — Collapsed by default, plain names only */}
            {order.documents.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
                <button
                  type="button"
                  onClick={() => setDocsExpanded((prev) => !prev)}
                  className="w-full min-h-[44px] flex items-center justify-between gap-4 text-left"
                >
                  <span className="font-display text-base font-bold text-slate-900">
                    Documents ({order.documents.length})
                  </span>
                  {docsExpanded ? (
                    <ChevronUp className="w-5 h-5 text-slate-600 shrink-0" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-slate-600 shrink-0" />
                  )}
                </button>

                {docsExpanded && (
                  <ul className="mt-3 pt-3 border-t border-slate-100 divide-y divide-slate-100">
                    {order.documents.map((doc) => (
                      <li
                        key={doc.id}
                        className="py-2.5 flex items-center justify-between gap-4 text-sm"
                      >
                        <span className="text-slate-800 font-medium">{doc.label}</span>
                        <a
                          href={doc.signedUrl}
                          className="min-h-[44px] px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-800 hover:text-slate-900 underline underline-offset-4 shrink-0"
                        >
                          <Download className="w-4 h-4" />
                          Download
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
