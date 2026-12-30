import type { SeqDetails } from '../lib/sequence';
import type { BasketEstimate } from '../lib/basket';
import type { PublicConfig } from '../lib/business';
import type { PublicUserDto } from '../lib/jwtAuth';
import type { ShareBy } from '../lib/poolingEngine';
import type { PoolStage } from '../lib/poolLifecycle';
import type { MemberPoolView } from '../lib/poolView';
import type { ReceiptUpload } from '../lib/receiptUpload';
import type { SupplierOrderView, SupplierReply } from '../lib/supplierOrder';

export type AuthUserDto = PublicUserDto;

export interface SupplierListing {
  id: number;
  name: string;
  country: string;
  category: string;
  sells: string;
  takingOrders: boolean;
  pool: { poolCode: string; closesAt: string; labCount: number; itemCount: number } | null;
}
export interface PoolListing {
  cycleDays: number;
  shareBy: ShareBy;
  config: PublicConfig;
  canReadFiles: boolean;
  suppliers: SupplierListing[];
}
/** A basket line as typed, so numbers are still text. */
export interface DraftLine {
  key: string;
  supplierName: string;
  productName: string;
  sku: string;
  quantity: string;
  unitPriceUsd: string;
  unitWeightG: string;
  dims: { l: string; w: string; h: string };
  temperature: string;
  hazard: string;
  endUse: string;
  note: string;
  /** For items made to a sequence. Not set: we decide from the name. Null: an ordinary product. */
  seq?: SeqDetails | null;
}
export interface Profile {
  fullName: string;
  businessName: string;
  institutionType: string;
  phone: string;
  tin: string;
}
export interface SupplierLinkView {
  order: SupplierOrderView;
  demand: Array<{ productName: string; quantity: number }>;
  reply: SupplierReply | null;
  canReply: boolean;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Sign-in lives in a cookie that scripts cannot read, so nothing secret is kept here. */
export async function api<T = { ok: true }>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error || `That did not work (${res.status}). Please try again.`);
  return data as T;
}

type SignedIn = { user: AuthUserDto };
export const apiService = {
  auth: {
    me: () => api<{ user: AuthUserDto | null }>('GET', '/auth/me'),
    register: (b: Profile & { email: string; password: string; acceptTerms: boolean }) => api<SignedIn & { codeSent: boolean }>('POST', '/auth/register', b),
    login: (b: { email: string; password: string }) => api<SignedIn>('POST', '/auth/login', b),
    logout: () => api('POST', '/auth/logout', {}),
    sendCode: () => api<{ sent: boolean }>('POST', '/auth/send-code', {}),
    confirm: (code: string) => api<SignedIn>('POST', '/auth/confirm', { code }),
    forgot: (email: string) => api('POST', '/auth/forgot', { email }),
    reset: (b: { email: string; code: string; password: string }) => api<SignedIn>('POST', '/auth/reset', b),
    saveProfile: (b: Profile & { withholdingExempt: boolean; deliveryCity: string; maxFreightUsd: string }) => api<SignedIn>('PATCH', '/auth/profile', b),
  },
  pools: {
    list: () => api<PoolListing>('GET', '/weekly-pools'),
    estimate: (lines: DraftLine[], withholdingExempt: boolean) => api<BasketEstimate>('POST', '/weekly-pools/estimate', { lines, withholdingExempt }),
    mine: () => api<{ pools: MemberPoolView[] }>('GET', '/weekly-pools/mine'),
    order: (b: { lines: DraftLine[]; deliveryCity: string; maxFreightUsd: string }) => api<{ added: number }>('POST', '/weekly-pools/orders', b),
    readFile: (file: { name: string; dataBase64: string }) => api<{ items: Array<Record<string, unknown>> }>('POST', '/weekly-pools/read-file', { file }),
    changeQuantity: (itemId: number, quantity: number) => api('PATCH', `/weekly-pools/items/${itemId}`, { quantity }),
    removeItem: (itemId: number) => api('DELETE', `/weekly-pools/items/${itemId}`),
    sendReceipt: (poolId: number, receipt: ReceiptUpload) => api('POST', `/weekly-pools/${poolId}/receipts`, receipt),
    decline: (poolId: number, action: 'drop' | 'roll') => api('POST', `/weekly-pools/${poolId}/decline`, { action }),
    reportIssue: (poolId: number, kind: string, details: string) => api('POST', `/weekly-pools/${poolId}/issues`, { kind, details }),
    track: (code: string) => api<{ poolCode: string; stage: PoolStage; supplierName: string }>('POST', '/weekly-pools/track', { code }),
  },
  supplier: {
    open: (token: string) => api<SupplierLinkView>('POST', '/weekly-pools/supplier-link', { token }),
    answer: (token: string, reply: unknown) => api('POST', '/weekly-pools/supplier-link/answer', { token, reply }),
  },
};
