/** Read a pasted order list, one item per line, into draft items. Never guesses a price or supplier. */
import { supplierKey } from './supplierMatching.ts';

export interface ParsedLine { productName: string; sku: string; quantity: number; unitPriceUsd: string; supplierName: string; raw: string }

const SEQUENCE = /^[ACGTUNRYKMSWBDHV]{12,}$/i;

export function parseList(text: string, supplierNames: string[]): ParsedLine[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 60);
  const headerCells = split(lines[0] ?? '').map((c) => c.toLowerCase());
  const column = (...names: RegExp[]) => headerCells.findIndex((c) => names.some((n) => n.test(c)));
  const cols = {
    product: column(/product|description|item|name/), sku: column(/cat|sku|code/), qty: column(/qty|quantity/),
    price: column(/price|usd/), supplier: column(/supplier|vendor|brand|manufacturer/),
  };
  if (cols.product >= 0 && headerCells.length > 1 && [cols.qty, cols.sku, cols.price, cols.supplier].some((i) => i >= 0)) {
    return lines.slice(1).map((raw) => {
      const c = split(raw);
      const at = (i: number) => (i >= 0 ? c[i] ?? '' : '');
      return { productName: at(cols.product), sku: at(cols.sku), quantity: whole(at(cols.qty)), unitPriceUsd: money(at(cols.price)), supplierName: at(cols.supplier), raw };
    }).filter((l) => l.productName);
  }
  return lines.map((raw) => freeLine(raw, supplierNames)).filter((l) => l.productName.length > 1);
}

export function split(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  const cells = [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1]?.replaceAll('""', '"') ?? m[2] ?? '').trim());
  return cells.length > 1 ? cells : line.split(';').map((c) => c.trim());
}
const whole = (s: string) => Math.max(1, Math.min(10_000, Math.round(Number(s.replace(/[^\d.]/g, ''))) || 1));
const money = (s: string) => { const n = s.replace(/[^\d.]/g, ''); return n && Number.isFinite(Number(n)) ? n : ''; };

function freeLine(raw: string, supplierNames: string[]): ParsedLine {
  let rest = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '');
  const take = (re: RegExp) => { const m = rest.match(re); if (m) rest = rest.replace(m[0], ' '); return m; };
  const price = take(/(?:US\s?\$|\$|USD)\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(?:each|ea|\/\s?\w+))?|(\d[\d,]*(?:\.\d+)?)\s*USD\b/i);
  const qty = take(/^(\d{1,4})\s*(?:x|×)\s+/i) ?? take(/\s(?:x|×)\s?(\d{1,4})(?=\s|$|,)/i) ?? take(/\bqty[:\s]*(\d{1,4})\b/i);
  const sku = take(/\b(?:cat(?:alog(?:ue)?)?\.?\s*(?:no\.?|number|#)?|sku|ref)[:\s#]+([A-Z0-9][\w.\-/]{2,})/i) ?? take(/\(([A-Z]{0,4}\d{3,}[A-Z0-9.\-]*)\)/);
  let supplierName = '';
  const from = rest.match(/\b(?:from|by|supplier[:\s])\s+(.+?)\s*$/i);
  if (from) { supplierName = from[1].replace(/[.,;]+$/, '').trim(); rest = rest.replace(from[0], ' '); }
  else {
    const last = rest.split(/[,|;]/).pop()!.trim();
    const known = new Set(supplierNames.map(supplierKey));
    if (last && last !== rest.trim() && known.has(supplierKey(last))) { supplierName = last; rest = rest.slice(0, rest.lastIndexOf(last)); }
  }
  let productName = rest.replace(/\s+/g, ' ').replace(/^[\s,;|:-]+|[\s,;|:-]+$/g, '').trim();
  const sequence = productName.split(/[\s,:]+/).find((w) => SEQUENCE.test(w));
  if (sequence && !/primer|oligo|probe/i.test(productName)) productName = `Custom DNA primer ${productName}`;
  return { productName: productName.slice(0, 200), sku: sku?.[1] ?? '', quantity: whole(qty?.[1] ?? '1'), unitPriceUsd: money(price?.[1] ?? price?.[2] ?? ''), supplierName, raw };
}
