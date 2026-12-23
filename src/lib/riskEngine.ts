export type PaymentChannel = 'cash' | 'bank_transfer' | 'mobile_money' | 'lpo_credit';
export type RiskTier = 'low' | 'moderate' | 'elevated' | 'high';

export interface RiskAssessmentInput {
  businessName: string;
  monthlyRevenueUsd: number;
  monthlyExpensesUsd: number;
  currentCashBalanceUsd: number;
  requestedPoolAmountUsd: number;
  existingDebtUsd: number;
  monthsInOperation: number;
  pastOrdersCompleted: number;
  pastLatePayments: number;
  paymentChannel: PaymentChannel;
}

export interface RiskFactorContribution {
  feature: string;
  valueLabel: string;
  impactPoints: number; // positive = increases risk, negative = lowers risk
  direction: 'risk_up' | 'risk_down' | 'neutral';
  explanation: string;
}

export interface RiskAssessmentOutput {
  modelVersion: string;
  riskScore: number; // 0 (safest) to 100 (highest risk)
  riskTier: RiskTier;
  defaultProbabilityPct: number;
  cashflowRunwayMonths: number;
  netCashflowUsd: number;
  debtToIncomeRatio: number;
  recommendedMaxLimitUsd: number;
  recommendedTerms: string;
  summary: string;
  factors: RiskFactorContribution[];
}

export const RISK_MODEL_METADATA = {
  version: 'pooledpay-logreg-v1.2',
  architecture: 'Calibrated Logistic Classifier (Server-Side TypeScript Inference)',
  thresholds: {
    low: '0–29',
    moderate: '30–54',
    elevated: '55–74',
    high: '75–100',
  },
  features: [
    { key: 'cashflow_margin', label: 'Operating cashflow margin', weight: -2.1 },
    { key: 'liquidity_runway', label: 'Cash buffer vs requested pool', weight: -1.8 },
    { key: 'debt_ratio', label: 'Debt-to-revenue ratio', weight: 2.3 },
    { key: 'pool_affordability', label: 'Pool request vs net monthly cashflow', weight: 1.9 },
    { key: 'tenure_months', label: 'Months in operation', weight: -1.1 },
    { key: 'order_track_record', label: 'Late-payment rate on prior orders', weight: 2.6 },
    { key: 'payment_channel', label: 'Settlement channel risk adjustment', weight: 0.9 },
  ],
};

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

export function runRiskAssessmentModel(input: RiskAssessmentInput): RiskAssessmentOutput {
  const rev = Math.max(1, input.monthlyRevenueUsd);
  const exp = Math.max(0, input.monthlyExpensesUsd);
  const cash = Math.max(0, input.currentCashBalanceUsd);
  const poolAmt = Math.max(1, input.requestedPoolAmountUsd);
  const debt = Math.max(0, input.existingDebtUsd);
  const tenure = Math.max(0, Math.round(input.monthsInOperation));
  const completed = Math.max(0, Math.round(input.pastOrdersCompleted));
  const late = clamp(Math.round(input.pastLatePayments), 0, Math.max(completed, Math.round(input.pastLatePayments)));

  const netCashflowUsd = round2(rev - exp);
  const cashMargin = clamp(netCashflowUsd / rev, -1, 1);
  const cashflowRunwayMonths = exp > 0 ? round2(cash / exp) : cash > 0 ? 24 : 0;
  const debtToIncomeRatio = round2(debt / rev);
  const cashCoverage = cash / poolAmt;
  const requestToRev = poolAmt / rev;
  const lateRate = completed > 0 ? late / completed : late > 0 ? 0.6 : 0.12;

  // Weighted logistic logit (intercept calibrated for typical East African lab / SME merchant profiles)
  const intercept = -0.35;

  const marginContrib = -2.1 * clamp(cashMargin * 2.2, -1.2, 1.2);
  const runwayContrib =
    cashflowRunwayMonths >= 4
      ? -1.1
      : cashflowRunwayMonths >= 2
      ? -0.45
      : cashflowRunwayMonths >= 1
      ? 0.25
      : 0.95;
  const coverageContrib =
    cashCoverage >= 2.5 ? -0.7 : cashCoverage >= 1.2 ? -0.25 : cashCoverage >= 0.7 ? 0.3 : 0.85;
  const debtContrib = clamp((debtToIncomeRatio - 0.35) * 1.4, -0.55, 1.9);
  const affordabilityContrib =
    netCashflowUsd <= 0
      ? 1.15
      : poolAmt <= netCashflowUsd * 0.6
      ? -0.55
      : requestToRev <= 0.35
      ? 0.05
      : clamp((requestToRev - 0.25) * 1.7, 0.1, 1.35);
  const tenureContrib =
    tenure >= 36 ? -0.75 : tenure >= 18 ? -0.35 : tenure >= 6 ? 0.15 : 0.7;
  const historyContrib =
    completed >= 5 && late === 0
      ? -0.95
      : completed >= 2 && late === 0
      ? -0.4
      : clamp((lateRate - 0.08) * 3.1, -0.35, 1.95);

  const channelOffset =
    input.paymentChannel === 'cash'
      ? -0.35
      : input.paymentChannel === 'mobile_money'
      ? -0.15
      : input.paymentChannel === 'bank_transfer'
      ? -0.05
      : 0.65; // LPO / pay-after-delivery carries institutional timing risk

  const logit =
    intercept +
    marginContrib +
    runwayContrib +
    coverageContrib +
    debtContrib +
    affordabilityContrib +
    tenureContrib +
    historyContrib +
    channelOffset;

  const prob = clamp(sigmoid(logit), 0.02, 0.97);
  const defaultProbabilityPct = round2(prob * 100);
  const riskScore = Math.round(clamp(prob * 100, 3, 98));

  let riskTier: RiskTier = 'low';
  let recommendedTerms = 'Eligible for pooled ordering with flexible bank or mobile settlement.';
  let recommendedMaxLimitUsd = round2(Math.max(poolAmt, Math.min(cash * 0.85, rev * 0.45)));
  let summary = '';

  if (riskScore <= 29) {
    riskTier = 'low';
    recommendedTerms = 'Approved for full pooled participation · LPO / Net-30 eligible up to limit.';
    recommendedMaxLimitUsd = round2(Math.max(500, Math.min(cash * 1.1 + Math.max(0, netCashflowUsd), rev * 0.6)));
    summary = `${input.businessName} demonstrates strong cashflow coverage and clean payment history. Low delay risk for group buying commitments.`;
  } else if (riskScore <= 54) {
    riskTier = 'moderate';
    recommendedTerms = 'Approved with 50% deposit upfront and balance before Entebbe dispatch.';
    recommendedMaxLimitUsd = round2(Math.max(300, Math.min(cash * 0.75, rev * 0.35)));
    summary = `${input.businessName} shows balanced operating fundamentals with moderate exposure relative to the requested pool size.`;
  } else if (riskScore <= 74) {
    riskTier = 'elevated';
    recommendedTerms = 'Prepaid settlement required before batch sealing (no LPO credit on this cycle).';
    recommendedMaxLimitUsd = round2(Math.max(150, Math.min(cash * 0.45, Math.max(200, netCashflowUsd * 0.8))));
    summary = `${input.businessName} has tighter liquidity or payment timing risk relative to this pool request. Recommend prepaid entry or a smaller commitment.`;
  } else {
    riskTier = 'high';
    recommendedTerms = 'Cash-in-advance only or split into smaller pooled orders after cashflow stabilizes.';
    recommendedMaxLimitUsd = round2(Math.max(0, Math.min(cash * 0.25, rev * 0.12)));
    summary = `${input.businessName} faces high cashflow strain or late-payment risk on the requested amount. Do not extend post-delivery LPO terms.`;
  }

  const scalePt = (raw: number) => Math.round(raw * 14);

  const factors: RiskFactorContribution[] = [
    {
      feature: 'Operating cashflow margin',
      valueLabel: `${(cashMargin * 100).toFixed(1)}% (${netCashflowUsd >= 0 ? '+' : ''}$${netCashflowUsd.toFixed(0)}/mo)`,
      impactPoints: scalePt(marginContrib),
      direction: marginContrib > 0.05 ? 'risk_up' : marginContrib < -0.05 ? 'risk_down' : 'neutral',
      explanation:
        netCashflowUsd >= 0
          ? 'Positive monthly surplus absorbs freight and FX fluctuations.'
          : 'Monthly expenses exceed revenue, elevating short-term repayment strain.',
    },
    {
      feature: 'Cash buffer & pool coverage',
      valueLabel: `${cashflowRunwayMonths.toFixed(1)} mo runway · ${cashCoverage.toFixed(1)}× pool`,
      impactPoints: scalePt(runwayContrib + coverageContrib),
      direction:
        runwayContrib + coverageContrib > 0.08
          ? 'risk_up'
          : runwayContrib + coverageContrib < -0.08
          ? 'risk_down'
          : 'neutral',
      explanation:
        cashCoverage >= 1.2
          ? 'Cash reserves comfortably cover the requested pool commitment.'
          : 'Pool commitment consumes most or all available cash on hand.',
    },
    {
      feature: 'Debt-to-revenue ratio',
      valueLabel: `${(debtToIncomeRatio * 100).toFixed(0)}% of monthly rev`,
      impactPoints: scalePt(debtContrib),
      direction: debtContrib > 0.05 ? 'risk_up' : debtContrib < -0.05 ? 'risk_down' : 'neutral',
      explanation:
        debtToIncomeRatio <= 0.4
          ? 'Manageable existing obligations leave room for inventory commitments.'
          : 'Existing debt load competes directly with supplier settlement cashflows.',
    },
    {
      feature: 'Pool request affordability',
      valueLabel: `${(requestToRev * 100).toFixed(0)}% of monthly rev`,
      impactPoints: scalePt(affordabilityContrib),
      direction:
        affordabilityContrib > 0.05
          ? 'risk_up'
          : affordabilityContrib < -0.05
          ? 'risk_down'
          : 'neutral',
      explanation:
        requestToRev <= 0.35
          ? 'Order ticket size is proportionate to monthly operating scale.'
          : 'Large ticket size relative to monthly turnover increases concentration risk.',
    },
    {
      feature: 'Operating track record',
      valueLabel: `${tenure} mo active`,
      impactPoints: scalePt(tenureContrib),
      direction: tenureContrib > 0.05 ? 'risk_up' : tenureContrib < -0.05 ? 'risk_down' : 'neutral',
      explanation:
        tenure >= 18
          ? 'Established operating history lowers uncertainty.'
          : 'Shorter operating history adds moderate forecasting variance.',
    },
    {
      feature: 'Payment history',
      valueLabel:
        completed > 0 ? `${completed} completed · ${late} late` : 'No prior completed orders',
      impactPoints: scalePt(historyContrib),
      direction:
        historyContrib > 0.05 ? 'risk_up' : historyContrib < -0.05 ? 'risk_down' : 'neutral',
      explanation:
        completed >= 2 && late === 0
          ? 'Consistent on-time settlements strongly reduce risk score.'
          : late > 0
          ? 'Prior late settlements signal increased likelihood of payment delay.'
          : 'Limited settlement history is scored conservatively.',
    },
    {
      feature: 'Settlement channel',
      valueLabel: input.paymentChannel.replace(/_/g, ' '),
      impactPoints: scalePt(channelOffset),
      direction:
        channelOffset > 0.05 ? 'risk_up' : channelOffset < -0.05 ? 'risk_down' : 'neutral',
      explanation:
        input.paymentChannel === 'lpo_credit'
          ? 'Post-delivery LPO procurement channels introduce institutional payout delay risk.'
          : 'Direct prepaid settlement eliminates post-delivery collection risk.',
    },
  ];

  return {
    modelVersion: RISK_MODEL_METADATA.version,
    riskScore,
    riskTier,
    defaultProbabilityPct,
    cashflowRunwayMonths,
    netCashflowUsd,
    debtToIncomeRatio,
    recommendedMaxLimitUsd,
    recommendedTerms,
    summary,
    factors,
  };
}
