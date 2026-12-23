import type { PaymentChannel, RiskFactorContribution, RiskTier } from '../lib/riskEngine';

export interface AuthUserDto {
  id: number;
  email: string;
  fullName: string;
  businessName: string;
  institutionType: string;
  phone: string;
  role: string;
  createdAt: string;
}

export interface AuthStatsDto {
  poolsJoined: number;
  totalCommittedUsd: number;
  assessmentsCount: number;
  latestRiskScore: number | null;
  latestRiskTier: RiskTier | null;
}

export interface RiskAssessmentDto {
  id: number;
  userId: number;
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
  riskScore: number;
  riskTier: RiskTier;
  defaultProbabilityPct: number;
  cashflowRunwayMonths: number;
  netCashflowUsd: number;
  debtToIncomeRatio: number;
  recommendedMaxLimitUsd: number;
  recommendedTerms: string;
  summary: string;
  factors: RiskFactorContribution[];
  modelVersion: string;
  createdAt: string;
}

export interface RiskModelInfoDto {
  version: string;
  architecture: string;
  thresholds: Record<RiskTier, string>;
  features: Array<{ key: string; label: string; weight: number }>;
}

export interface SupplierDto {
  id: number;
  name: string;
  region: string;
  category: string;
  leadTimeDays: number;
  reliabilityScore: number;
  minOrderUsd: number;
  contactEmail: string;
  contactPhone: string;
  verified: boolean;
  description: string;
  isDemo: boolean;
  productCount: number;
  createdAt: string;
}

export interface CatalogProductDto {
  id: number;
  supplierId: number;
  sku: string;
  name: string;
  category: string;
  description: string;
  temperatureRegime: string;
  unitPriceUsd: number;
  bulkPriceUsd: number;
  minPoolQty: number;
  unitLabel: string;
  inStock: boolean;
  isDemo: boolean;
  supplierName: string;
  supplierRegion: string;
  leadTimeDays: number;
  savingsPct: number;
  createdAt: string;
}

export type PoolStatus = 'open' | 'funded' | 'locked' | 'fulfilled';

export interface BuyingPoolDto {
  id: number;
  poolCode: string;
  productId: number;
  createdByUserId: number | null;
  title: string;
  targetQty: number;
  currentQty: number;
  unitPriceUsd: number;
  bulkPriceUsd: number;
  targetAmountUsd: number;
  fundedAmountUsd: number;
  deadlineDate: string;
  status: PoolStatus;
  notes: string;
  isDemo: boolean;
  productName: string;
  productSku: string;
  unitLabel: string;
  temperatureRegime: string;
  category: string;
  supplierName: string;
  supplierRegion: string;
  leadTimeDays: number;
  memberCount: number;
  myCommittedQty: number;
  joinedByMe: boolean;
  progressPct: number;
  savingsPerUnitUsd: number;
  savingsPct: number;
  createdAt: string;
  updatedAt: string;
}

export interface PoolMemberDto {
  id: number;
  businessName: string;
  qtyCommitted: number;
  amountCommittedUsd: number;
  paymentStatus: string;
  joinedAt: string;
  isMe: boolean;
}

// ============================================================================
// CENTRALIZED API CLIENT (apiService.js equivalent from diagram)
// Stores JWT strictly in JS memory — never persisted to localStorage/sessionStorage
// ============================================================================

let memoryJwtToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  memoryJwtToken = token;
}

export function getAuthToken(): string | null {
  return memoryJwtToken;
}

export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorizedHandler = fn;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {});
  if (memoryJwtToken) {
    headers.set('Authorization', `Bearer ${memoryJwtToken}`);
  }
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }

  if (res.status === 401 && memoryJwtToken && onUnauthorizedHandler) {
    onUnauthorizedHandler();
  }

  if (!res.ok) {
    const message =
      typeof data.error === 'string' ? data.error : `Request failed (${res.status}).`;
    throw new Error(message);
  }

  return data as T;
}

export const apiService = {
  auth: {
    register: (payload: {
      email: string;
      password: string;
      fullName: string;
      businessName: string;
      institutionType: string;
      phone: string;
      role: 'merchant' | 'buyer';
    }) =>
      request<{ token: string; user: AuthUserDto }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    login: (payload: { email: string; password: string }) =>
      request<{ token: string; user: AuthUserDto }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    me: () => request<{ user: AuthUserDto; stats: AuthStatsDto }>('/api/auth/me'),

    logout: () =>
      request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }).catch(() => ({ ok: true })),
  },

  risk: {
    modelInfo: () => request<RiskModelInfoDto>('/api/risk/model-info'),

    assess: (payload: {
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
    }) =>
      request<{ assessment: RiskAssessmentDto }>('/api/risk/assess', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    history: () => request<{ assessments: RiskAssessmentDto[] }>('/api/risk/history'),

    remove: (id: number) =>
      request<{ ok: boolean }>(`/api/risk/history/${id}`, { method: 'DELETE' }),
  },

  suppliers: {
    list: () => request<{ suppliers: SupplierDto[] }>('/api/suppliers'),

    create: (payload: {
      name: string;
      region: string;
      category: string;
      leadTimeDays: number;
      reliabilityScore: number;
      minOrderUsd: number;
      contactEmail: string;
      contactPhone: string;
      description: string;
    }) =>
      request<{ supplier: SupplierDto }>('/api/suppliers', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  products: {
    list: (params?: { q?: string; category?: string }) => {
      const sp = new URLSearchParams();
      if (params?.q) sp.set('q', params.q);
      if (params?.category && params.category !== 'all') sp.set('category', params.category);
      const qs = sp.toString();
      return request<{ products: CatalogProductDto[] }>(`/api/products${qs ? `?${qs}` : ''}`);
    },

    create: (payload: {
      supplierId: number;
      sku: string;
      name: string;
      category: string;
      description: string;
      temperatureRegime: string;
      unitPriceUsd: number;
      bulkPriceUsd: number;
      minPoolQty: number;
      unitLabel: string;
    }) =>
      request<{ product: CatalogProductDto }>('/api/products', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  pools: {
    list: () => request<{ pools: BuyingPoolDto[] }>('/api/pools'),

    create: (payload: {
      productId: number;
      title: string;
      targetQty: number;
      initialCommitQty: number;
      deadlineDate: string;
      notes: string;
    }) =>
      request<{ pool: BuyingPoolDto }>('/api/pools', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    join: (poolId: number, qty: number) =>
      request<{
        pool: BuyingPoolDto;
        commitment: { qty: number; amountCommittedUsd: number };
        savingsUsd: number;
      }>(`/api/pools/${poolId}/join`, {
        method: 'POST',
        body: JSON.stringify({ qty }),
      }),

    updateStatus: (poolId: number, status: PoolStatus) =>
      request<{ pool: BuyingPoolDto }>(`/api/pools/${poolId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),

    members: (poolId: number) => request<{ members: PoolMemberDto[] }>(`/api/pools/${poolId}/members`),
  },
};
