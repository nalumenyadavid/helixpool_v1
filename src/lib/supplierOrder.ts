/** The order as the supplier sees it: one buyer, one delivery address, one payment. */
import type { BusinessConfig } from './business.ts';
import { csvSafeCell } from './csv.ts';
import { HAZARD_LABELS, TEMPERATURE_LABELS } from './poolingEngine.ts';
import type { PoolView } from './poolView.ts';
import { splitDetails } from './sequence.ts';
import { END_USE_LABELS, invoiceStatement } from './ugandaPermits.ts';

const memberRef = (pool: Pick<PoolView, 'poolCode' | 'members'>, memberId: number) =>
  `${pool.poolCode}-L${pool.members.findIndex((m) => m.id === memberId) + 1}`;

export function supplierOrderView(pool: PoolView, config: BusinessConfig) {
  const one = config.buyingModel === 'distributor';
  return {
    orderNo: pool.poolCode,
    supplierName: pool.supplier.name,
    singleBuyer: one,
    buyer: one ? { name: config.importer.name, address: config.importer.address, tin: config.importer.tin } : null,
    shipTo: config.forwarder,
    contact: { name: config.company.contactName, company: config.company.name, email: config.company.email, phone: config.company.phone },
    packages: pool.packages.map((p) => p.label),
    lines: pool.packages.flatMap((pkg) => pool.items.filter((i) => i.packageKey === pkg.key).map((i) => {
      const lab = pool.members.find((m) => m.id === i.memberId)!;
      return {
        id: i.id, ref: memberRef(pool, i.memberId), box: pkg.label, productName: i.productName, sku: i.sku, quantity: i.quantity,
        storage: TEMPERATURE_LABELS[i.temperature], hazard: HAZARD_LABELS[i.hazard], endUser: `${lab.institution}, ${lab.deliveryCity}`,
        endUse: i.endUse === 'unknown' ? 'To be confirmed' : END_USE_LABELS[i.endUse], hsCode: i.hsCode, statement: invoiceStatement(i.productName, i.endUse),
        // The lab's own note stays with our team. Only what the maker needs goes on.
        details: splitDetails(i.note).details,
      };
    })),
  };
}
export type SupplierOrderView = ReturnType<typeof supplierOrderView>;

export interface SupplierReply {
  lines: Record<number, { unitPriceUsd: number | null; inStock: boolean; hsCode: string }>;
  freightUsd: number;
  readyDate: string;
  note: string;
}

/** Check a supplier's answer. Returns a message when something is missing. */
export function cleanReply(raw: unknown, itemIds: number[]): SupplierReply | string {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const given = (r.lines && typeof r.lines === 'object' ? r.lines : {}) as Record<string, Record<string, unknown>>;
  const lines: SupplierReply['lines'] = {};
  for (const id of itemIds) {
    const line = given[id] ?? {};
    const inStock = line.inStock !== false;
    const price = line.unitPriceUsd === '' || line.unitPriceUsd === null || line.unitPriceUsd === undefined ? null : Number(line.unitPriceUsd);
    if (price !== null && (!Number.isFinite(price) || price < 0 || price > 1e6)) return 'Enter valid prices in USD.';
    if (inStock && price === null) return 'Enter a price for every item you can supply.';
    lines[id] = { unitPriceUsd: price, inStock, hsCode: String(line.hsCode ?? '').replace(/[^\d.]/g, '').slice(0, 14) };
  }
  const freightUsd = Number(r.freightUsd);
  if (r.freightUsd === '' || r.freightUsd === null || r.freightUsd === undefined || !Number.isFinite(freightUsd) || freightUsd < 0 || freightUsd > 1e6) {
    return 'Enter the total transport charge in USD. Enter 0 if we collect.';
  }
  const readyDate = String(r.readyDate ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(readyDate) || Number.isNaN(Date.parse(readyDate))) return 'Enter the date the order will be ready.';
  return { lines, freightUsd, readyDate, note: String(r.note ?? '').trim().slice(0, 1000) };
}

/** Every item grouped by box, ready to send to the supplier as one order. */
export function supplierOrderCsv(order: SupplierOrderView): string {
  const header = ['Order', 'Line', 'Box', 'Label with', 'Product', 'Catalogue number', 'Quantity', 'Storage', 'Hazard', 'End user', 'End use', 'Customs code (suggested)', 'Invoice wording', 'Sequences and details'];
  const rows = order.lines.map((l, i) => [order.orderNo, i + 1, l.box, l.ref, l.productName, l.sku, l.quantity, l.storage, l.hazard, l.endUser, l.endUse, l.hsCode, l.statement, l.details]);
  return [header, ...rows].map((r) => r.map(csvSafeCell).join(',')).join('\r\n');
}

/** A message the team can paste into an email to the supplier. */
export function supplierOrderText(order: SupplierOrderView, link = ''): string {
  const boxes = [...new Set(order.lines.map((l) => l.box))].map((box) =>
    `${box}\n${order.lines.filter((l) => l.box === box).map((l) => `- ${l.quantity} x ${l.productName}${l.sku ? ` (${l.sku})` : ''}, label ${l.ref}`).join('\n')}`);
  return [
    `Order ${order.orderNo}`,
    order.singleBuyer
      ? 'This is one order from one buyer, with one advance payment, one invoice and one delivery address.'
      : 'Please quote this as one shipment with one transport charge. Each lab pays you directly and needs its own invoice.',
    order.buyer && `Buyer: ${[order.buyer.name, order.buyer.address, order.buyer.tin && `TIN ${order.buyer.tin}`].filter(Boolean).join(', ')}`,
    order.shipTo.address && `Deliver to: ${[order.shipTo.name, order.shipTo.address].filter(Boolean).join(', ')}`,
    boxes.join('\n\n'),
    order.lines.some((l) => l.details) && `The sequences and details are ${link ? 'on the page below and ' : ''}in the attached order file.`,
    link
      ? `Please confirm prices, stock, the transport charge and the ready date here. No account is needed:\n${link}`
      : 'Please confirm the price and stock of each item, the total transport charge and the date it will be ready.',
    'End users and invoice wording for customs are in the attached order file. Please do not ship before we confirm that import papers are in place.',
  ].filter(Boolean).join('\n\n');
}

export function demandSummary(rows: Array<{ productName: string; quantity: number }>) {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.productName, (totals.get(r.productName) ?? 0) + r.quantity);
  return [...totals].map(([productName, quantity]) => ({ productName, quantity })).sort((a, b) => b.quantity - a.quantity).slice(0, 10);
}
