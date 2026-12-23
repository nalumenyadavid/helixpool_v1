import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Lock,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { PaymentChannel, RiskTier } from '../../lib/riskEngine';
import {
  apiService,
  type AuthUserDto,
  type RiskAssessmentDto,
  type RiskModelInfoDto,
} from '../../services/apiService';

interface RiskDashboardViewProps {
  user: AuthUserDto | null;
  onRequireAuth: () => void;
}

const TIER_STYLES: Record<RiskTier, { label: string; text: string; bg: string; border: string; stroke: string }> = {
  low: {
    label: 'Low Risk',
    text: 'text-emerald-800',
    bg: 'bg-emerald-50',
    border: 'border-emerald-200',
    stroke: '#047857',
  },
  moderate: {
    label: 'Moderate Risk',
    text: 'text-amber-800',
    bg: 'bg-amber-50',
    border: 'border-amber-200',
    stroke: '#b45309',
  },
  elevated: {
    label: 'Elevated Risk',
    text: 'text-orange-800',
    bg: 'bg-orange-50',
    border: 'border-orange-200',
    stroke: '#c2410c',
  },
  high: {
    label: 'High Risk',
    text: 'text-red-800',
    bg: 'bg-red-50',
    border: 'border-red-200',
    stroke: '#b91c1c',
  },
};

function RiskGauge({ score, tier }: { score: number; tier: RiskTier }) {
  const style = TIER_STYLES[tier] || TIER_STYLES.moderate;
  const clamped = Math.max(0, Math.min(100, score));
  const radius = 58;
  const circumference = Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 140 84" className="w-40 h-24 overflow-visible" aria-label={`Risk score ${score} out of 100`}>
        <path
          d="M 12 72 A 58 58 0 0 1 128 72"
          fill="none"
          stroke="#e2e8f0"
          strokeWidth="12"
          strokeLinecap="round"
        />
        <path
          d="M 12 72 A 58 58 0 0 1 128 72"
          fill="none"
          stroke={style.stroke}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
        <text
          x="70"
          y="64"
          textAnchor="middle"
          className="fill-slate-900 font-display font-bold text-3xl tabular-nums"
        >
          {clamped}
        </text>
      </svg>
      <span className={`text-xs font-semibold ${style.text}`}>{style.label} · 0–100 scale</span>
    </div>
  );
}

export function RiskDashboardView({ user, onRequireAuth }: RiskDashboardViewProps) {
  const [history, setHistory] = useState<RiskAssessmentDto[]>([]);
  const [selected, setSelected] = useState<RiskAssessmentDto | null>(null);
  const [modelInfo, setModelInfo] = useState<RiskModelInfoDto | null>(null);
  const [showModelDetails, setShowModelDetails] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Form state
  const [businessName, setBusinessName] = useState(user?.businessName || '');
  const [monthlyRevenueUsd, setMonthlyRevenueUsd] = useState('12000');
  const [monthlyExpensesUsd, setMonthlyExpensesUsd] = useState('8200');
  const [currentCashBalanceUsd, setCurrentCashBalanceUsd] = useState('18500');
  const [requestedPoolAmountUsd, setRequestedPoolAmountUsd] = useState('2400');
  const [existingDebtUsd, setExistingDebtUsd] = useState('1800');
  const [monthsInOperation, setMonthsInOperation] = useState('24');
  const [pastOrdersCompleted, setPastOrdersCompleted] = useState('6');
  const [pastLatePayments, setPastLatePayments] = useState('0');
  const [paymentChannel, setPaymentChannel] = useState<PaymentChannel>('bank_transfer');

  useEffect(() => {
    if (user?.businessName && !businessName) {
      setBusinessName(user.businessName);
    }
  }, [user, businessName]);

  const loadData = useCallback(async () => {
    try {
      const info = await apiService.risk.modelInfo();
      setModelInfo(info);
    } catch {
      // non-fatal
    }
    if (!user) {
      setHistory([]);
      setSelected(null);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiService.risk.history();
      setHistory(res.assessments);
      setSelected((prev) => prev || res.assessments[0] || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load risk history.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRunAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const res = await apiService.risk.assess({
        businessName: businessName.trim() || user.businessName,
        monthlyRevenueUsd: Number(monthlyRevenueUsd),
        monthlyExpensesUsd: Number(monthlyExpensesUsd),
        currentCashBalanceUsd: Number(currentCashBalanceUsd),
        requestedPoolAmountUsd: Number(requestedPoolAmountUsd),
        existingDebtUsd: Number(existingDebtUsd || 0),
        monthsInOperation: Number(monthsInOperation || 12),
        pastOrdersCompleted: Number(pastOrdersCompleted || 0),
        pastLatePayments: Number(pastLatePayments || 0),
        paymentChannel,
      });
      setSelected(res.assessment);
      setHistory((prev) => [res.assessment, ...prev]);
      setSuccessMsg('Risk and cashflow assessment computed and saved to your history.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not run assessment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    setErrorMsg('');
    try {
      await apiService.risk.remove(id);
      const next = history.filter((item) => item.id !== id);
      setHistory(next);
      if (selected?.id === id) setSelected(next[0] || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete assessment.');
    }
  };

  const active = selected || history[0] || null;
  const activeTierStyle = active ? TIER_STYLES[active.riskTier] || TIER_STYLES.moderate : null;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Risk &amp; Cashflow Assessment
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Score buyer liquidity, settlement channel risk, and pool affordability before committing
            to shared purchasing batches or LPO credit terms.
          </p>
        </div>

        {modelInfo && (
          <button
            type="button"
            onClick={() => setShowModelDetails((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            <Activity className="w-3.5 h-3.5 text-emerald-700" />
            {modelInfo.version}
            {showModelDetails ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>

      {/* Collapsible Model Transparency */}
      {showModelDetails && modelInfo && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">{modelInfo.architecture}</span>
            <span className="font-mono text-slate-500">
              Bands: Low {modelInfo.thresholds.low} · Moderate {modelInfo.thresholds.moderate} ·
              Elevated {modelInfo.thresholds.elevated} · High {modelInfo.thresholds.high}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {modelInfo.features.map((f) => (
              <div key={f.key} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="font-medium text-slate-800">{f.label}</div>
                <div className="font-mono text-slate-500 tabular-nums">
                  Weight: {f.weight > 0 ? `+${f.weight}` : f.weight}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4 Plain Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Latest Risk Score</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {active ? `${active.riskScore} / 100` : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Delay Probability</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {active ? `${active.defaultProbabilityPct.toFixed(1)}%` : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Net Monthly Cashflow</div>
          <div
            className={`mt-1 font-display text-2xl font-bold tabular-nums ${
              active && active.netCashflowUsd < 0 ? 'text-red-700' : 'text-emerald-800'
            }`}
          >
            {active
              ? `${active.netCashflowUsd >= 0 ? '+' : ''}$${active.netCashflowUsd.toLocaleString()}`
              : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Recommended Pool Limit</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {active ? `$${active.recommendedMaxLimitUsd.toLocaleString()}` : '—'}
          </div>
        </div>
      </div>

      {!user && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-slate-900">
                Sign in to run assessments and save history
              </div>
              <p className="text-xs text-slate-600">
                Risk assessments are tied to your account via JWT authentication and stored securely
                in PostgreSQL.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRequireAuth}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
          >
            Sign in / Register
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-900">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900">
          {successMsg}
        </div>
      )}

      {/* Main Two-Column Grid: Input Form | Assessment Result */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900">
            New Cashflow Assessment
          </h2>

          <form onSubmit={handleRunAssessment} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Business / Lab name</label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Kampala Diagnostics Lab"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Monthly revenue (USD)
                </label>
                <input
                  type="number"
                  min={1}
                  step="any"
                  required
                  value={monthlyRevenueUsd}
                  onChange={(e) => setMonthlyRevenueUsd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Monthly expenses (USD)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={monthlyExpensesUsd}
                  onChange={(e) => setMonthlyExpensesUsd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Cash balance (USD)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={currentCashBalanceUsd}
                  onChange={(e) => setCurrentCashBalanceUsd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Pool commitment (USD)
                </label>
                <input
                  type="number"
                  min={1}
                  step="any"
                  required
                  value={requestedPoolAmountUsd}
                  onChange={(e) => setRequestedPoolAmountUsd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Existing debt (USD)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={existingDebtUsd}
                  onChange={(e) => setExistingDebtUsd(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Months operating</label>
                <input
                  type="number"
                  min={0}
                  value={monthsInOperation}
                  onChange={(e) => setMonthsInOperation(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Completed pool orders
                </label>
                <input
                  type="number"
                  min={0}
                  value={pastOrdersCompleted}
                  onChange={(e) => setPastOrdersCompleted(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Past late payments</label>
                <input
                  type="number"
                  min={0}
                  value={pastLatePayments}
                  onChange={(e) => setPastLatePayments(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Settlement channel</label>
              <select
                value={paymentChannel}
                onChange={(e) => setPaymentChannel(e.target.value as PaymentChannel)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
              >
                <option value="bank_transfer">Bank Transfer (Prepaid)</option>
                <option value="mobile_money">Mobile Money (MTN / Airtel)</option>
                <option value="cash">Direct Cash Settlement</option>
                <option value="lpo_credit">Institutional LPO (Pay After Delivery)</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[42px] px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Running classifier...' : user ? 'Run risk assessment' : 'Sign in to assess'}
            </button>
          </form>
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              Model Inference Output
            </h2>
            {active && (
              <span className="text-xs font-mono text-slate-500">
                {new Date(active.createdAt).toLocaleString()}
              </span>
            )}
          </div>

          {!active ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700">No assessment selected yet</p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Enter revenue, cash balance, and pool amount on the left to compute a real-time
                cashflow score and recommended payment terms.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center pb-4 border-b border-slate-100">
                <div className="sm:col-span-4 flex justify-center">
                  <RiskGauge score={active.riskScore} tier={active.riskTier} />
                </div>
                <div className="sm:col-span-8 space-y-2.5">
                  <div className="text-sm font-bold text-slate-900">{active.businessName}</div>
                  <p className="text-xs text-slate-700 leading-relaxed">{active.summary}</p>
                  {activeTierStyle && (
                    <div
                      className={`p-3 rounded-lg border text-xs font-medium ${activeTierStyle.bg} ${activeTierStyle.border} ${activeTierStyle.text}`}
                    >
                      {active.recommendedTerms}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono text-slate-600 tabular-nums">
                    <span>Runway: {active.cashflowRunwayMonths.toFixed(1)} mo</span>
                    <span>Debt/Rev: {(active.debtToIncomeRatio * 100).toFixed(0)}%</span>
                    <span>Channel: {active.paymentChannel.replace(/_/g, ' ')}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-900">
                  Factor Contributions (how the score was calculated)
                </div>
                <div className="space-y-2">
                  {active.factors.map((f) => {
                    const widthPct = Math.min(100, Math.max(8, Math.abs(f.impactPoints) * 3.5));
                    const isUp = f.direction === 'risk_up';
                    const isDown = f.direction === 'risk_down';
                    return (
                      <div
                        key={f.feature}
                        className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                            {isUp && <TrendingUp className="w-3.5 h-3.5 text-red-700" />}
                            {isDown && <TrendingDown className="w-3.5 h-3.5 text-emerald-700" />}
                            <span>{f.feature}</span>
                          </div>
                          <div className="flex items-center gap-2 font-mono tabular-nums">
                            <span className="text-slate-600">{f.valueLabel}</span>
                            <span
                              className={
                                isUp
                                  ? 'font-semibold text-red-700'
                                  : isDown
                                  ? 'font-semibold text-emerald-700'
                                  : 'text-slate-500'
                              }
                            >
                              {f.impactPoints > 0 ? `+${f.impactPoints}` : f.impactPoints} pts
                            </span>
                          </div>
                        </div>
                        <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isUp ? 'bg-red-600' : isDown ? 'bg-emerald-600' : 'bg-slate-400'
                            }`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-600">{f.explanation}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Saved History Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900">
            Saved Assessment History ({history.length})
          </h2>
          {loading && <span className="text-xs text-slate-500">Refreshing...</span>}
        </div>

        {history.length === 0 ? (
          <div className="p-6 text-xs text-slate-600">
            {user
              ? 'No saved assessments yet. Submit the form above to record your first assessment.'
              : 'Sign in to view your saved risk assessment history.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-4 font-semibold">Business / Lab</th>
                  <th className="py-2.5 px-4 font-semibold">Date</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Pool Amt</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Net Cashflow</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Score</th>
                  <th className="py-2.5 px-4 font-semibold">Tier</th>
                  <th className="py-2.5 px-4 font-semibold">Channel</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {history.map((row) => {
                  const st = TIER_STYLES[row.riskTier] || TIER_STYLES.moderate;
                  const isCurrent = active?.id === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => setSelected(row)}
                      className={`cursor-pointer transition-colors ${
                        isCurrent ? 'bg-slate-100/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        {row.businessName}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                        {new Date(row.createdAt).toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono">
                        ${row.requestedPoolAmountUsd.toLocaleString()}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono ${
                          row.netCashflowUsd < 0 ? 'text-red-700' : 'text-emerald-800'
                        }`}
                      >
                        ${row.netCashflowUsd.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                        {row.riskScore}
                      </td>
                      <td className={`py-2.5 px-4 font-semibold ${st.text}`}>{st.label}</td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {row.paymentChannel.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(row.id);
                          }}
                          className="p-1 text-slate-400 hover:text-red-700"
                          title="Delete assessment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
