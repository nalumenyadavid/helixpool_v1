import type { RequestItem } from '../lib/market';
import { detailsFrom, detectKind, type SeqDetails } from '../lib/sequence';
import type { FileContent } from '../components/market/Parts';
import type { ApprovalsView, LabRequests, MarketPlan, PortalView, PriceHit, SellerView, Shelf, Terms } from '../lib/marketService';
import { api } from './apiService';

/** An item in the lab's list, as typed. */
export interface QuoteDraft {
  key: string; productName: string; brand: string; sku: string; packSize: string; quantity: string; temperature: string;
  alternativesOk: boolean; note: string; knownPriceUsd: string;
  /** Set when it was picked from the marketplace. */
  catalogueId?: string;
  /** Not set: we decide from the name. Null: the lab said it is an ordinary product. */
  seq?: SeqDetails | null;
}
/** The sequence form of an item: what the lab filled in, or an empty one when the name looks like a sequence order. */
export function detailsOf(line: { productName: string; note: string; seq?: SeqDetails | null; sku?: string }): SeqDetails | null {
  if (line.seq !== undefined) return line.seq;
  const kind = detectKind(line.productName, line.note);
  return kind ? detailsFrom(kind, line.productName) : null;
}
let nextKey = 0;
export const newDraft = (patch: Partial<QuoteDraft> = {}): QuoteDraft => ({
  key: `${Date.now()}-${(nextKey += 1)}`, productName: '', brand: '', sku: '', packSize: '', quantity: '1', temperature: 'unknown', alternativesOk: false, note: '', knownPriceUsd: '', ...patch,
});
export const draftAgain = (i: RequestItem) => newDraft({
  productName: i.productName, brand: i.brand, sku: i.sku, packSize: i.packSize, quantity: String(i.quantity), temperature: i.temperature, alternativesOk: i.alternativesOk, note: i.note, catalogueId: i.catalogueId, seq: i.seq ?? null,
});

type Body = Record<string, unknown>;
export const marketApi = {
  shelf: (country: string) => api<Shelf>('POST', '/market/shelf', { country }),
  plan: (items: Body[], country: string) => api<MarketPlan>('POST', '/market/plan', { items, country }),
  search: (query: string, country: string) => api<{ results: PriceHit[] }>('POST', '/market/prices/search', { query, country }),
  mine: () => api<LabRequests>('GET', '/market/requests'),
  send: (body: Body) => api<{ id: number; code: string; waitingForContact: boolean; held: string }>('POST', '/market/requests', body),
  ask: (id: number, distributorIds: number[]) => api('POST', `/market/requests/${id}/ask`, { distributorIds }),
  showSequences: (id: number, hidden: boolean) => api('POST', `/market/requests/${id}/sequences`, { hidden }),
  close: (id: number) => api('POST', `/market/requests/${id}/close`, {}),
  order: (id: number, body: Body) => api<{ id: number; code: string }>('POST', `/market/requests/${id}/orders`, body),
  typeQuote: (inviteId: number, quote: Body) => api('POST', `/market/invites/${inviteId}/quote`, { quote }),
  again: (orderId: number, action: 'order' | 'ask') => api<{ code: string; kind: 'order' | 'ask' }>('POST', `/market/orders/${orderId}/again`, { action }),
  remind: (orderId: number, lastsDays: number) => api('POST', `/market/orders/${orderId}/reminder`, { lastsDays }),
  file: (id: number) => api<FileContent>('GET', `/market/files/${id}`),
  terms: () => api<Terms>('GET', '/market/terms'),
  approvals: () => api<ApprovalsView>('GET', '/market/approvals'),
  apply: (body: Body) => api('POST', '/market/approvals', body),
  orderStep: (orderId: number, body: Body) => api('POST', `/market/orders/${orderId}`, body),
  seller: {
    file: (token: string, fileId: number) => api<FileContent>('POST', '/market/seller/file', { token, fileId }),
    open: (token: string) => api<SellerView>('POST', '/market/seller/open', { token }),
    quote: (token: string, quote: Body) => api('POST', '/market/seller/quote', { token, quote }),
    decline: (token: string, reason: string, referral: string) => api('POST', '/market/seller/decline', { token, reason, referral }),
    order: (token: string, orderId: number, body: Body) => api('POST', '/market/seller/order', { ...body, token, orderId }),
  },
  partner: {
    file: (token: string, fileId: number) => api<FileContent>('POST', '/market/partner/file', { token, fileId }),
    promise: (token: string, body: Body) => api('POST', '/market/partner/promise', { ...body, token }),
    open: (token: string) => api<PortalView>('POST', '/market/partner/open', { token }),
    save: (token: string, body: Body) => api('POST', '/market/partner/save', { ...body, token }),
    brand: (token: string, body: Body) => api('POST', '/market/partner/brand', { ...body, token }),
    approvals: (token: string) => api<ApprovalsView>('POST', '/market/partner/approvals', { token }),
    apply: (token: string, body: Body) => api('POST', '/market/partner/approval', { ...body, token }),
    prices: (token: string, cells: string[][], currency: string) => api<{ saved: number; skipped: number }>('POST', '/market/partner/prices', { token, cells, currency }),
    join: (body: Body) => api('POST', '/market/partner/join', body),
    link: (email: string) => api('POST', '/market/partner/link', { email }),
  },
};
