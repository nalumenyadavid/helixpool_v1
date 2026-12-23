import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const VAULT_ROOT = path.resolve(process.cwd(), '.helixpool-vault');
const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const configured = (process.env['DOCUMENT_SIGNING_SECRET'] || '').trim();
  return configured || EPHEMERAL_SIGNING_SECRET;
}

function ensureVaultRoot(): void {
  if (!fs.existsSync(VAULT_ROOT)) {
    fs.mkdirSync(VAULT_ROOT, { recursive: true, mode: 0o700 });
  }
}

export function sanitizeStorageKey(rawKey: string): string {
  const cleaned = rawKey.replace(/[^a-zA-Z0-9._\-\/]/g, '_').replace(/\.{2,}/g, '_');
  const resolved = path.resolve(VAULT_ROOT, cleaned);
  if (!resolved.startsWith(VAULT_ROOT + path.sep)) {
    throw new Error('Invalid document storage path.');
  }
  return cleaned;
}

export function storeDocumentObject(storageKey: string, content: Buffer): number {
  ensureVaultRoot();
  const safeKey = sanitizeStorageKey(storageKey);
  const fullPath = path.resolve(VAULT_ROOT, safeKey);
  if (!fullPath.startsWith(VAULT_ROOT + path.sep)) {
    throw new Error('Path escapes vault directory.');
  }
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
  return content.length;
}

export function readDocumentObject(
  storageKey: string,
  fallbackText?: string
): Buffer {
  try {
    const safeKey = sanitizeStorageKey(storageKey);
    const fullPath = path.resolve(VAULT_ROOT, safeKey);
    if (fullPath.startsWith(VAULT_ROOT + path.sep) && fs.existsSync(fullPath)) {
      return fs.readFileSync(fullPath);
    }
  } catch {
    // Fall back to deterministic immutable record text
  }
  return Buffer.from(
    fallbackText || `HelixPool Audit Document\nStorage Key: ${storageKey}\n`,
    'utf8'
  );
}

export function signDocumentDownloadUrl(params: {
  docId: number;
  batchRef: string;
  participantToken?: string;
  ttlSeconds?: number;
}): string {
  const expires = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 900);
  const scope = params.participantToken ? `pt:${params.participantToken}` : 'staff';
  const payload = `${params.docId}:${params.batchRef}:${scope}:${expires}`;
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('hex');

  const query = new URLSearchParams({
    batchRef: params.batchRef,
    scope,
    expires: String(expires),
    sig,
  });
  return `/api/documents/${params.docId}/download?${query.toString()}`;
}

export function verifySignedDocumentDownload(params: {
  docId: number;
  batchRef: string;
  scope: string;
  expires: number;
  sig: string;
}): boolean {
  if (!Number.isFinite(params.expires) || Date.now() / 1000 > params.expires) {
    return false;
  }
  const payload = `${params.docId}:${params.batchRef}:${params.scope}:${params.expires}`;
  const expected = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('hex');

  const a = Buffer.from(params.sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface ImmutableAllocationComponents {
  participantRef: string;
  institution: string;
  name: string;
  batchRef: string;
  chargeableWtKg: number;
  lineCount: number;
  freightShareUsd: number;
  fixedShareUsd: number;
  perLineShareUsd: number;
  specialChargesUsd: number;
  specialChargesNote: string;
  serviceFeeUsd: number;
  creditsAppliedUsd: number;
  netPayableUsd: number;
  generatedAtIso: string;
}

export function renderImmutableAllocationReceiptText(
  c: ImmutableAllocationComponents
): string {
  return [
    `HELIXPOOL — IMMUTABLE GRANT AUDIT ALLOCATION STATEMENT`,
    `=======================================================`,
    `Batch Reference:    ${c.batchRef}`,
    `Participant Ref:    ${c.participantRef}`,
    `Institution:        ${c.institution}`,
    `Lab Contact:        ${c.name}`,
    `Recorded At (UTC):  ${c.generatedAtIso}`,
    `Retention Period:   5 Years (Grant Audit Archive)`,
    ``,
    `CHARGEABLE WEIGHT & LINE COUNT`,
    `- Chargeable Weight: ${c.chargeableWtKg.toFixed(3)} kg`,
    `- Customs Line Items: ${c.lineCount}`,
    ``,
    `COMPONENT-WISE COST BREAKDOWN (USD)`,
    `1. Proportional Air Freight Share:   $${c.freightShareUsd.toFixed(2)}`,
    `2. Fixed Customs & Agent Share:      $${c.fixedShareUsd.toFixed(2)}`,
    `3. Per-Line Customs Charge:          $${c.perLineShareUsd.toFixed(2)}`,
    `4. Attributed Special Surcharges:    $${c.specialChargesUsd.toFixed(2)}${
      c.specialChargesNote ? ` (${c.specialChargesNote})` : ''
    }`,
    `5. HelixPool Service Fee:            $${c.serviceFeeUsd.toFixed(2)}`,
    `6. Applied Participant Credits:      $${c.creditsAppliedUsd.toFixed(2)}`,
    `-------------------------------------------------------`,
    `NET TOTAL:                           $${c.netPayableUsd.toFixed(2)} USD`,
  ].join('\n');
}

export async function buildAuditZipBuffer(
  docs: Array<{
    fileName: string;
    storageKey: string;
    immutablePayloadJson: string;
    title: string;
  }>
): Promise<Buffer> {
  const zip = new JSZip();
  for (const doc of docs) {
    let fallback = `${doc.title}\n${doc.immutablePayloadJson}\n`;
    try {
      const parsed = JSON.parse(doc.immutablePayloadJson) as Partial<ImmutableAllocationComponents>;
      if (parsed && typeof parsed.freightShareUsd === 'number') {
        fallback = renderImmutableAllocationReceiptText(parsed as ImmutableAllocationComponents);
      }
    } catch {
      // use fallback
    }
    const content = readDocumentObject(doc.storageKey, fallback);
    zip.file(doc.fileName, content);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}
