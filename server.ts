import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { and, asc, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  adminCredentials,
  batchDocuments,
  batches,
  batchParticipants,
  fulfilmentExceptions,
  inboundParcels,
  intakeLineItems,
  intakeRequests,
  notificationLogs,
  participantCredits,
  stateTransitions,
} from './src/db/schema.ts';
import { seedFulfilmentDatabase } from './src/db/seed.ts';
import { seedPooledPayData } from './src/db/seedPooledPay.ts';
import { createPooledPayRouter } from './src/server/pooledPayRoutes.ts';
import {
  BATCH_STATES,
  EXCEPTION_TYPES,
  INBOUND_PARCEL_STATES,
  IllegalParcelTransitionError,
  IllegalStateTransitionError,
  getNextBatchState,
  isValidBatchState,
  isValidParcelState,
  transitionBatchState,
  transitionParcelSubState,
  type BatchState,
  type ExceptionState,
  type ExceptionType,
  type InboundParcelState,
} from './src/lib/stateMachine.ts';
import {
  ExceptionResolutionError,
  buildCreditsForExceptionResolution,
  calculateFreightVariance,
  deriveAffectedParticipantIds,
} from './src/lib/creditCalculation.ts';
import {
  buildParticipantHeadline,
  estimateDeliveryDate,
  mapStateToFiveSteps,
  plainDocumentLabel,
} from './src/lib/participantFormatting.ts';
import {
  calculateParticipantSplits,
  computeLineChargeableWeightKg,
  inferShipFromRegion,
} from './src/lib/partitionAndCost.ts';
import { dispatchParticipantNotification } from './src/notifications/service.ts';
import {
  renderExceptionNotification,
  renderStateNotification,
} from './src/notifications/templates.ts';
import {
  buildAuditZipBuffer,
  readDocumentObject,
  renderImmutableAllocationReceiptText,
  signDocumentDownloadUrl,
  storeDocumentObject,
  verifySignedDocumentDownload,
  type ImmutableAllocationComponents,
} from './src/storage/documentLocker.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const SUPPORT_PHONE_DISPLAY = '+256 772 000 111';
const SUPPORT_PHONE_DIGITS = '256772000111';

const adminSessions = new Map<string, number>();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const PARSER_SYSTEM_INSTRUCTION = `You extract laboratory reagent orders into structured line items. You are parsing input from research scientists in East Africa, which may be a vendor shopping cart, a quotation PDF, an email thread, a bare list of DNA primer sequences, or a plain-language description.

For primer or oligo sequence lists: each distinct sequence is ONE line item. Infer scale and purification from context if stated, otherwise assume 25 nmol desalted.

Estimate temperature_regime from product knowledge: enzymes, polymerases, ligases, antibodies and nucleotides are minus20. Competent cells are minus80. Most primers, plasticware and buffers are ambient. If genuinely unsure, return 'unknown' — never guess.

Estimate weight and dimensions from typical packaging for that product class, including packaging, not just contents. A tube of primers ships in a padded envelope; a kit ships in a box.

Set permit_likely true for plasmids, vectors, synthetic constructs, cell lines, and anything derived from a pathogen.

Set confidence below 0.7 whenever you are inferring rather than reading. List every assumption in ambiguities. It is far better to flag uncertainty than to guess confidently — a wrong temperature classification destroys reagents.`;

const VALID_CATEGORIES = new Set([
  'standard_oligo',
  'modified_oligo',
  'gene_fragment',
  'enzyme',
  'kit',
  'plasticware',
  'chemical',
  'antibody',
  'other',
]);

const VALID_TEMPS = new Set([
  'ambient',
  '4C',
  'minus20',
  'minus80',
  'dry_ice',
  'unknown',
]);

const ALLOWED_UPLOAD_MIMES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

let seedPromise: Promise<void> | null = null;
async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = Promise.all([seedFulfilmentDatabase(), seedPooledPayData()])
      .then(() => undefined)
      .catch((err) => {
        seedPromise = null;
        throw err;
      });
  }
  return seedPromise;
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyScryptPasscode(passcode: string, salt: string, hashHex: string): boolean {
  const derived = crypto.scryptSync(passcode, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function createAdminSession(): string {
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Admin sign-in required.' });
    return;
  }
  const token = header.slice(7).trim();
  const exp = adminSessions.get(token);
  if (!exp || Date.now() > exp) {
    if (token) adminSessions.delete(token);
    res.status(401).json({ error: 'Admin session expired. Sign in again.' });
    return;
  }
  next();
}

function parseJsonArray<T>(raw: string, fallback: T[]): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function parseJsonObject<T extends object>(raw: string, fallback: T): T {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as T)
      : fallback;
  } catch {
    return fallback;
  }
}

function fiveYearsFromNow(): Date {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 5);
  return d;
}

function sanitizeFileName(name: string): string {
  const base = path.basename(name || 'document.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'document.bin';
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function escapeCsvCell(val: string): string {
  if (/[",\n\r]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

async function extractTextFromXlsxBuffer(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const sharedStrings: string[] = [];

  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siMatches = ssXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [];
      const joined = tMatches
        .map((t) => decodeXmlEntities(t.replace(/<t\b[^>]*>|<\/t>/g, '')))
        .join('');
      sharedStrings.push(joined);
    }
  }

  const sheetNames = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort();

  if (sheetNames.length === 0) {
    throw new Error('No worksheets found inside the uploaded .xlsx file.');
  }

  const sections: string[] = [];
  for (const sheetPath of sheetNames.slice(0, 5)) {
    const sheetXml = await zip.file(sheetPath)!.async('string');
    const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];
    const csvLines: string[] = [];

    for (const rowXml of rowMatches.slice(0, 300)) {
      const cells: string[] = [];
      const cellMatches = rowXml.match(/<c\b[^>]*(?:\/>|>[\s\S]*?<\/c>)/g) || [];
      for (const cellXml of cellMatches) {
        const refMatch = cellXml.match(/\br="([A-Z]+\d+)"/i);
        const typeMatch = cellXml.match(/\bt="([^"]+)"/i);
        const cellType = typeMatch ? typeMatch[1] : '';
        const colIdx = refMatch ? colRefToIndex(refMatch[1]) : cells.length;
        while (cells.length < colIdx) cells.push('');

        let value = '';
        if (cellType === 'inlineStr') {
          const isText = cellXml.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [];
          value = isText
            .map((t) => decodeXmlEntities(t.replace(/<t\b[^>]*>|<\/t>/g, '')))
            .join('');
        } else {
          const vMatch = cellXml.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : '';
          if (cellType === 's') {
            const idx = Number(rawVal);
            value =
              Number.isInteger(idx) && sharedStrings[idx] !== undefined
                ? sharedStrings[idx]
                : rawVal;
          } else {
            value = rawVal;
          }
        }
        cells[colIdx] = escapeCsvCell(value.trim());
      }
      if (cells.some((c) => c.length > 0)) {
        csvLines.push(cells.join(','));
      }
    }

    if (csvLines.length > 0) {
      sections.push(`--- Sheet: ${path.basename(sheetPath)} ---\n${csvLines.join('\n')}`);
    }
  }

  return sections.join('\n\n') || 'Empty workbook.';
}

function sanitizeParsedItems(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100).map((item) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawDims = (obj.est_dims_cm && typeof obj.est_dims_cm === 'object'
      ? obj.est_dims_cm
      : {}) as Record<string, unknown>;

    const cat = String(obj.product_category || 'other');
    const temp = String(obj.temperature_regime || 'unknown');
    const qtyNum = Number(obj.quantity);
    const unitPriceRaw = obj.unit_price_usd;
    const unitPrice =
      unitPriceRaw === null || unitPriceRaw === undefined || unitPriceRaw === ''
        ? null
        : Number.isFinite(Number(unitPriceRaw))
        ? Math.max(0, Number(unitPriceRaw))
        : null;
    const weightG = Number(obj.est_weight_g);
    const leadDays = Number(obj.est_vendor_lead_time_days);
    const conf = Number(obj.confidence);
    const l = Number(rawDims.l);
    const w = Number(rawDims.w);
    const h = Number(rawDims.h);

    const ambiguities = Array.isArray(obj.ambiguities)
      ? obj.ambiguities.map((a) => String(a).trim()).filter(Boolean)
      : [];

    return {
      supplier: String(obj.supplier || 'unknown').trim() || 'unknown',
      supplier_sku:
        obj.supplier_sku === null || obj.supplier_sku === undefined
          ? ''
          : String(obj.supplier_sku).trim(),
      description: String(obj.description || 'Unspecified laboratory item').trim(),
      product_category: VALID_CATEGORIES.has(cat) ? cat : 'other',
      quantity: Number.isFinite(qtyNum) && qtyNum > 0 ? Math.round(qtyNum) : 1,
      unit_price_usd: unitPrice,
      temperature_regime: VALID_TEMPS.has(temp) ? temp : 'unknown',
      hazard_class:
        obj.hazard_class === null || obj.hazard_class === undefined
          ? 'standard'
          : String(obj.hazard_class).trim() || 'standard',
      est_weight_g: Number.isFinite(weightG) && weightG > 0 ? Math.round(weightG) : 100,
      est_dims_cm: {
        l: Number.isFinite(l) && l > 0 ? Math.round(l * 10) / 10 : 15,
        w: Number.isFinite(w) && w > 0 ? Math.round(w * 10) / 10 : 10,
        h: Number.isFinite(h) && h > 0 ? Math.round(h * 10) / 10 : 5,
      },
      est_vendor_lead_time_days:
        Number.isFinite(leadDays) && leadDays >= 0 ? Math.round(leadDays) : 5,
      permit_likely: Boolean(obj.permit_likely),
      confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.5,
      ambiguities,
    };
  });
}

async function findParticipantByBatchAndToken(batchRef: string, token: string) {
  const normalizedRef = batchRef.trim().toUpperCase();
  const normalizedToken = token.trim();
  if (!normalizedRef || !normalizedToken) return null;

  const [batch] = await db
    .select()
    .from(batches)
    .where(eq(batches.batchRef, normalizedRef))
    .limit(1);

  if (!batch) return null;

  const participants = await db
    .select()
    .from(batchParticipants)
    .where(eq(batchParticipants.batchId, batch.id));

  const matched = participants.find((p) => safeEqualStrings(p.trackingToken, normalizedToken));
  if (!matched) return null;

  return { batch, participant: matched };
}

function daysBetween(older: Date, newer: Date = new Date()): number {
  return Math.max(0, Math.floor((newer.getTime() - older.getTime()) / (24 * 60 * 60 * 1000)));
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'helixpool-fulfilment',
    });
  });

  // PooledPay Architecture APIs (Auth, Risk & Cashflow ML, Pools, Catalog, Suppliers)
  app.use('/api', createPooledPayRouter(ensureSeeded));

  // ===========================================================================
  // PART 1: PUBLIC PARTICIPANT TRACKING API (Strictly single-participant scoped)
  // ===========================================================================

  // Returns ONE fictional demo order reference + token (never a list of batches)
  app.get('/api/public/demo-order', async (_req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const [demoBatch] = await db
        .select()
        .from(batches)
        .where(and(eq(batches.isDemo, true), eq(batches.state, 'in_clearance')))
        .limit(1);

      const fallbackBatch =
        demoBatch ||
        (await db.select().from(batches).where(eq(batches.isDemo, true)).limit(1))[0];

      if (!fallbackBatch) {
        res.status(404).json({ error: 'No demo order available.' });
        return;
      }

      const [firstParticipant] = await db
        .select({ trackingToken: batchParticipants.trackingToken })
        .from(batchParticipants)
        .where(eq(batchParticipants.batchId, fallbackBatch.id))
        .orderBy(asc(batchParticipants.id))
        .limit(1);

      if (!firstParticipant) {
        res.status(404).json({ error: 'Demo participant missing.' });
        return;
      }

      res.json({
        batchRef: fallbackBatch.batchRef,
        token: firstParticipant.trackingToken,
        isDemo: true,
      });
    } catch (err) {
      console.error('Error fetching demo order pointer:', err);
      res.status(500).json({ error: 'Unable to load demo order.' });
    }
  });

  // Strictly single-participant, plain-English tracking endpoint.
  // Never leaks other participants, other batches, internal state names, waybills, or entry numbers.
  app.get('/api/track/:batchRef/:token', async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const batchRef = String(req.params.batchRef || '');
      const token = String(req.params.token || '');

      const matched = await findParticipantByBatchAndToken(batchRef, token);
      if (!matched) {
        res.status(404).json({
          error: 'We could not find an order matching that batch reference and tracking code.',
        });
        return;
      }

      const { batch, participant } = matched;

      const [parcels, rawExceptions, credits, docs] = await Promise.all([
        db
          .select({
            description: inboundParcels.description,
            quantity: inboundParcels.quantity,
          })
          .from(inboundParcels)
          .where(
            and(
              eq(inboundParcels.batchId, batch.id),
              eq(inboundParcels.participantId, participant.id)
            )
          )
          .orderBy(asc(inboundParcels.id)),
        db
          .select()
          .from(fulfilmentExceptions)
          .where(eq(fulfilmentExceptions.batchId, batch.id))
          .orderBy(desc(fulfilmentExceptions.openedAt)),
        db
          .select()
          .from(participantCredits)
          .where(
            and(
              eq(participantCredits.batchId, batch.id),
              eq(participantCredits.participantId, participant.id)
            )
          ),
        db
          .select()
          .from(batchDocuments)
          .where(
            and(
              eq(batchDocuments.batchId, batch.id),
              or(
                isNull(batchDocuments.participantId),
                eq(batchDocuments.participantId, participant.id)
              )
            )
          )
          .orderBy(desc(batchDocuments.createdAt)),
      ]);

      const openParticipantExceptions = rawExceptions
        .filter((ex) => {
          if (ex.state === 'resolved') return false;
          const affectedPids = parseJsonArray<number>(ex.affectedParticipantIdsJson, []);
          return affectedPids.length === 0 || affectedPids.includes(participant.id);
        })
        .map((ex) => ({
          type: ex.type as ExceptionType,
          plainLanguageSummary: ex.plainLanguageSummary,
        }));

      const expectedHumanDate = estimateDeliveryDate({
        state: batch.state as BatchState,
        departureDate: batch.departureDate,
        expectedReleaseText: batch.expectedReleaseText,
      });

      const headlineSentence = buildParticipantHeadline({
        state: batch.state as BatchState,
        destinationCity: batch.destinationCity,
        departureDate: batch.departureDate,
        expectedReleaseText: batch.expectedReleaseText,
        openExceptions: openParticipantExceptions,
      });

      const steps = mapStateToFiveSteps(
        batch.state as BatchState,
        batch.destinationCity,
        expectedHumanDate
      );

      const alloc = parseJsonObject<Partial<ImmutableAllocationComponents>>(
        participant.allocationComponentsJson,
        {}
      );

      const shippingShareUsd = round2(Number(alloc.freightShareUsd ?? 0));
      const customsAndClearingUsd = round2(
        Number(alloc.fixedShareUsd ?? 0) +
          Number(alloc.perLineShareUsd ?? 0) +
          Number(alloc.specialChargesUsd ?? 0)
      );
      const ourFeeUsd = round2(Number(alloc.serviceFeeUsd ?? 0));
      const creditAdjustmentUsd = round2(
        credits.reduce((sum, c) => sum + c.amountUsd, 0) + Number(alloc.creditsAppliedUsd ?? 0)
      );
      const totalUsd = round2(
        participant.totalOwedUsd > 0
          ? participant.totalOwedUsd
          : shippingShareUsd + customsAndClearingUsd + ourFeeUsd - creditAdjustmentUsd
      );

      const whatsappMessage = encodeURIComponent(
        `Hello HelixPool team, I am checking on order ${batch.batchRef}.`
      );

      res.json({
        isDemo: batch.isDemo,
        headlineSentence,
        steps,
        items: parcels.map((p) => ({
          name: p.description,
          quantity: p.quantity,
        })),
        cost: {
          shippingShareUsd,
          customsAndClearingUsd,
          ourFeeUsd,
          totalUsd,
          soloShippingEstimateUsd: 180,
          breakdown: {
            chargeableWtKg: participant.chargeableWtKg,
            lineCount: participant.lineCount,
            fixedCustomsShareUsd: round2(Number(alloc.fixedShareUsd ?? 0)),
            perLineCustomsUsd: round2(Number(alloc.perLineShareUsd ?? 0)),
            specialChargesUsd: round2(Number(alloc.specialChargesUsd ?? 0)),
            creditsAppliedUsd: creditAdjustmentUsd,
          },
        },
        helpContact: {
          phoneDisplay: SUPPORT_PHONE_DISPLAY,
          telHref: `tel:+${SUPPORT_PHONE_DIGITS}`,
          whatsappUrl: `https://wa.me/${SUPPORT_PHONE_DIGITS}?text=${whatsappMessage}`,
        },
        documents: docs.map((d) => ({
          id: d.id,
          label: plainDocumentLabel(d.docType, d.title),
          signedUrl: signDocumentDownloadUrl({
            docId: d.id,
            batchRef: batch.batchRef,
            participantToken: token,
          }),
        })),
      });
    } catch (err) {
      console.error('Error loading participant view:', err);
      res.status(500).json({ error: 'Unable to load order status right now.' });
    }
  });

  // Signed Document Download Endpoint (works for participant signed links and admin signed links)
  app.get('/api/documents/:docId/download', async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const docId = Number(req.params.docId);
      const batchRef = String(req.query.batchRef || '');
      const scope = String(req.query.scope || '');
      const expires = Number(req.query.expires || 0);
      const sig = String(req.query.sig || '');

      if (
        !Number.isInteger(docId) ||
        docId <= 0 ||
        !verifySignedDocumentDownload({ docId, batchRef, scope, expires, sig })
      ) {
        res.status(403).json({ error: 'Document link is invalid or expired.' });
        return;
      }

      const [doc] = await db
        .select()
        .from(batchDocuments)
        .where(eq(batchDocuments.id, docId))
        .limit(1);

      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      const [batch] = await db
        .select()
        .from(batches)
        .where(eq(batches.id, doc.batchId))
        .limit(1);

      if (!batch || batch.batchRef !== batchRef) {
        res.status(403).json({ error: 'Document scope mismatch.' });
        return;
      }

      if (scope.startsWith('pt:')) {
        const ptToken = scope.slice(3);
        const matched = await findParticipantByBatchAndToken(batch.batchRef, ptToken);
        if (!matched) {
          res.status(403).json({ error: 'Invalid participant scope.' });
          return;
        }
        if (doc.participantId !== null && doc.participantId !== matched.participant.id) {
          res.status(403).json({ error: 'Access denied for this participant document.' });
          return;
        }
      } else if (scope !== 'staff') {
        res.status(403).json({ error: 'Invalid download scope.' });
        return;
      }

      let fallbackText = `${doc.title}\nBatch: ${batch.batchRef}\nRetention Until: ${doc.retentionUntil.toISOString()}\n`;
      if (doc.docType === 'allocation_breakdown') {
        const alloc = parseJsonObject<Partial<ImmutableAllocationComponents>>(
          doc.immutablePayloadJson,
          {}
        );
        if (typeof alloc.freightShareUsd === 'number') {
          fallbackText = renderImmutableAllocationReceiptText(alloc as ImmutableAllocationComponents);
        }
      }

      const content = readDocumentObject(doc.storageKey, fallbackText);
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeFileName(doc.fileName)}"`
      );
      res.send(content);
    } catch (err) {
      console.error('Error serving signed document download:', err);
      res.status(500).json({ error: 'Unable to download document.' });
    }
  });

  // ===========================================================================
  // PART 2: HIDDEN ADMIN CONSOLE AUTH (/#/ops)
  // ===========================================================================

  app.get('/api/admin/status', async (_req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const envPass = getEnvPasscode();
      if (envPass) {
        res.json({ configured: true, source: 'env' });
        return;
      }
      const [cred] = await db.select().from(adminCredentials).limit(1);
      res.json({
        configured: Boolean(cred),
        source: cred ? 'claimed' : 'unclaimed',
      });
    } catch (err) {
      console.error('Error checking admin status:', err);
      res.status(500).json({ error: 'Failed to check admin setup status.' });
    }
  });

  app.post('/api/admin/claim', async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      if (getEnvPasscode()) {
        res.status(409).json({
          error: 'An admin password is already configured in environment settings.',
        });
        return;
      }
      const [existing] = await db.select().from(adminCredentials).limit(1);
      if (existing) {
        res.status(409).json({
          error: 'The admin console password has already been claimed.',
        });
        return;
      }
      const password = String((req.body as { password?: unknown })?.password || '').trim();
      if (password.length < 6) {
        res.status(400).json({ error: 'Choose a password with at least 6 characters.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(password, salt, 64).toString('hex');
      await db.insert(adminCredentials).values({ salt, hash });

      res.json({ token: createAdminSession() });
    } catch (err) {
      console.error('Error claiming admin password:', err);
      res.status(500).json({ error: 'Failed to set admin password.' });
    }
  });

  app.post('/api/admin/login', async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const password = String((req.body as { password?: unknown })?.password || '').trim();
      if (!password) {
        res.status(400).json({ error: 'Password is required.' });
        return;
      }

      const envPass = getEnvPasscode();
      if (envPass) {
        if (!safeEqualStrings(password, envPass)) {
          res.status(401).json({ error: 'Incorrect password.' });
          return;
        }
        res.json({ token: createAdminSession() });
        return;
      }

      const [cred] = await db.select().from(adminCredentials).limit(1);
      if (!cred) {
        res.status(412).json({ error: 'No admin password has been set yet.' });
        return;
      }
      if (!verifyScryptPasscode(password, cred.salt, cred.hash)) {
        res.status(401).json({ error: 'Incorrect password.' });
        return;
      }
      res.json({ token: createAdminSession() });
    } catch (err) {
      console.error('Error logging into admin console:', err);
      res.status(500).json({ error: 'Unable to sign in.' });
    }
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      adminSessions.delete(header.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // ===========================================================================
  // PART 2: ADMIN CONSOLE PROTECTED ROUTES (Master Table, Customers, Intake, Grouping, Calculator)
  // ===========================================================================

  app.get('/api/admin/master', requireAdmin, async (_req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const [allBatches, allParticipants, allExceptions] = await Promise.all([
        db.select().from(batches).orderBy(desc(batches.id)),
        db.select().from(batchParticipants).orderBy(desc(batchParticipants.id)),
        db.select().from(fulfilmentExceptions),
      ]);

      const batchRows = allBatches.map((b) => {
        const bParts = allParticipants.filter((p) => p.batchId === b.id);
        const bOpenEx = allExceptions.filter(
          (e) => e.batchId === b.id && e.state !== 'resolved'
        );

        const totalCostUsd = round2(bParts.reduce((s, p) => s + p.totalOwedUsd, 0));
        const collectedUsd = round2(bParts.reduce((s, p) => s + p.collectedUsd, 0));
        const outstandingUsd = round2(Math.max(0, totalCostUsd - collectedUsd));
        const daysInStage = daysBetween(b.stageEnteredAt || b.createdAt);

        const needsActionReasons: string[] = [];
        if (bOpenEx.length > 0) {
          needsActionReasons.push(`${bOpenEx.length} open issue${bOpenEx.length > 1 ? 's' : ''}`);
        }
        if (outstandingUsd > 0.01) {
          needsActionReasons.push(`$${outstandingUsd.toFixed(0)} unpaid`);
        }
        if (b.state !== 'closed' && b.state !== 'delivered' && daysInStage >= 3) {
          needsActionReasons.push(`${daysInStage}d in stage`);
        }

        return {
          id: b.id,
          batchRef: b.batchRef,
          dateOpened: b.createdAt.toISOString(),
          supplier: b.supplier,
          temperatureRegime: b.temperatureRegime,
          destinationCity: b.destinationCity,
          participantCount: bParts.length,
          state: b.state,
          totalCostUsd,
          collectedUsd,
          outstandingUsd,
          openIssuesCount: bOpenEx.length,
          needsActionReasons,
          needsAction: needsActionReasons.length > 0,
          isDemo: b.isDemo,
        };
      });

      const batchesInProgress = batchRows.filter(
        (b) => b.state !== 'delivered' && b.state !== 'closed'
      ).length;
      const batchesNeedingAction = batchRows.filter((b) => b.needsAction).length;
      const moneyOutstandingUsd = round2(
        batchRows.reduce((sum, b) => sum + b.outstandingUsd, 0)
      );
      const openIssues = batchRows.reduce((sum, b) => sum + b.openIssuesCount, 0);

      // Aggregate Customers across all batches
      const customerMap = new Map<
        string,
        {
          key: string;
          name: string;
          institution: string;
          email: string;
          whatsapp: string;
          ordersPlaced: number;
          totalSpentUsd: number;
          collectedUsd: number;
          lastOrderDate: string;
          batchRefs: string[];
        }
      >();

      const batchById = new Map(allBatches.map((b) => [b.id, b]));
      for (const p of allParticipants) {
        const key = `${p.name.toLowerCase()}|${p.institution.toLowerCase()}`;
        const parentBatch = batchById.get(p.batchId);
        const orderIso = (parentBatch?.createdAt || p.createdAt).toISOString();
        const existing = customerMap.get(key);
        if (!existing) {
          customerMap.set(key, {
            key,
            name: p.name,
            institution: p.institution,
            email: p.email,
            whatsapp: p.whatsapp,
            ordersPlaced: 1,
            totalSpentUsd: round2(p.totalOwedUsd),
            collectedUsd: round2(p.collectedUsd),
            lastOrderDate: orderIso,
            batchRefs: parentBatch ? [parentBatch.batchRef] : [],
          });
        } else {
          existing.ordersPlaced += 1;
          existing.totalSpentUsd = round2(existing.totalSpentUsd + p.totalOwedUsd);
          existing.collectedUsd = round2(existing.collectedUsd + p.collectedUsd);
          if (orderIso > existing.lastOrderDate) existing.lastOrderDate = orderIso;
          if (parentBatch && !existing.batchRefs.includes(parentBatch.batchRef)) {
            existing.batchRefs.push(parentBatch.batchRef);
          }
        }
      }

      res.json({
        counters: {
          batchesInProgress,
          batchesNeedingAction,
          moneyOutstandingUsd,
          openIssues,
        },
        batches: batchRows,
        customers: Array.from(customerMap.values()).sort(
          (a, b) => b.totalSpentUsd - a.totalSpentUsd
        ),
        states: BATCH_STATES,
      });
    } catch (err) {
      console.error('Error loading admin master view:', err);
      res.status(500).json({ error: 'Unable to load master operations table.' });
    }
  });

  app.get('/api/admin/batches/:id', requireAdmin, async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const batchId = Number(req.params.id);
      if (!Number.isInteger(batchId) || batchId <= 0) {
        res.status(400).json({ error: 'Invalid batch ID.' });
        return;
      }

      const [batch] = await db.select().from(batches).where(eq(batches.id, batchId)).limit(1);
      if (!batch) {
        res.status(404).json({ error: 'Batch not found.' });
        return;
      }

      const [participants, parcels, transitions, exceptions, credits, notifications, docs] =
        await Promise.all([
          db
            .select()
            .from(batchParticipants)
            .where(eq(batchParticipants.batchId, batch.id))
            .orderBy(asc(batchParticipants.id)),
          db
            .select()
            .from(inboundParcels)
            .where(eq(inboundParcels.batchId, batch.id))
            .orderBy(asc(inboundParcels.id)),
          db
            .select()
            .from(stateTransitions)
            .where(eq(stateTransitions.batchId, batch.id))
            .orderBy(asc(stateTransitions.createdAt)),
          db
            .select()
            .from(fulfilmentExceptions)
            .where(eq(fulfilmentExceptions.batchId, batch.id))
            .orderBy(desc(fulfilmentExceptions.openedAt)),
          db
            .select()
            .from(participantCredits)
            .where(eq(participantCredits.batchId, batch.id))
            .orderBy(desc(participantCredits.createdAt)),
          db
            .select()
            .from(notificationLogs)
            .where(eq(notificationLogs.batchId, batch.id))
            .orderBy(desc(notificationLogs.createdAt)),
          db
            .select()
            .from(batchDocuments)
            .where(eq(batchDocuments.batchId, batch.id))
            .orderBy(desc(batchDocuments.createdAt)),
        ]);

      res.json({
        batch: {
          ...batch,
          nextState: getNextBatchState(batch.state as BatchState),
          customsDocsSubmitted: parseJsonArray<string>(batch.customsDocsSubmittedJson, []),
        },
        participants: participants.map((p) => ({
          ...p,
          allocation: parseJsonObject<Partial<ImmutableAllocationComponents>>(
            p.allocationComponentsJson,
            {}
          ),
        })),
        parcels,
        transitions,
        exceptions: exceptions.map((ex) => ({
          ...ex,
          affectedLineIds: parseJsonArray<number>(ex.affectedLineIdsJson, []),
          affectedParticipantIds: parseJsonArray<number>(ex.affectedParticipantIdsJson, []),
          metadata: parseJsonObject<Record<string, unknown>>(ex.metadataJson, {}),
        })),
        credits,
        notifications,
        documents: docs.map((d) => ({
          ...d,
          signedUrl: signDocumentDownloadUrl({ docId: d.id, batchRef: batch.batchRef }),
        })),
        parcelStates: INBOUND_PARCEL_STATES,
      });
    } catch (err) {
      console.error('Error loading admin batch detail:', err);
      res.status(500).json({ error: 'Unable to load batch details.' });
    }
  });

  app.post(
    '/api/admin/batches/:id/transition',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const batchId = Number(req.params.id);
        if (!Number.isInteger(batchId) || batchId <= 0) {
          res.status(400).json({ error: 'Invalid batch ID.' });
          return;
        }

        const body = (req.body || {}) as {
          toState?: unknown;
          note?: unknown;
          masterAwb?: unknown;
          customsEntryNumber?: unknown;
          expectedReleaseText?: unknown;
        };

        const toStateRaw = String(body.toState || '').trim();
        if (!isValidBatchState(toStateRaw)) {
          res.status(400).json({ error: `Invalid target state "${toStateRaw}".` });
          return;
        }

        const [batch] = await db.select().from(batches).where(eq(batches.id, batchId)).limit(1);
        if (!batch) {
          res.status(404).json({ error: 'Batch not found.' });
          return;
        }

        const [parcels, exceptions, participants] = await Promise.all([
          db.select().from(inboundParcels).where(eq(inboundParcels.batchId, batch.id)),
          db
            .select()
            .from(fulfilmentExceptions)
            .where(eq(fulfilmentExceptions.batchId, batch.id)),
          db
            .select()
            .from(batchParticipants)
            .where(eq(batchParticipants.batchId, batch.id)),
        ]);

        const transitionRecord = transitionBatchState({
          fromState: batch.state as BatchState,
          toState: toStateRaw,
          actor: 'ops@helixpool',
          note: String(body.note || ''),
          context: {
            parcels: parcels.map((p) => ({
              id: p.id,
              lineRef: p.lineRef,
              description: p.description,
              subState: p.subState as InboundParcelState,
            })),
            exceptions: exceptions.map((e) => ({
              id: e.id,
              type: e.type as ExceptionType,
              state: e.state as ExceptionState,
              resolutionType: e.resolutionType,
              affectedLineIds: parseJsonArray<number>(e.affectedLineIdsJson, []),
            })),
          },
        });

        const nextAwb = String(body.masterAwb || '').trim() || batch.masterAwb;
        const nextEntryNum =
          String(body.customsEntryNumber || '').trim() || batch.customsEntryNumber;
        const nextReleaseText =
          body.expectedReleaseText !== undefined
            ? String(body.expectedReleaseText).trim()
            : batch.expectedReleaseText;

        await db
          .update(batches)
          .set({
            state: transitionRecord.toState,
            masterAwb: nextAwb,
            customsEntryNumber: nextEntryNum,
            customsEntryFiledAt:
              toStateRaw === 'entry_filed' && !batch.customsEntryFiledAt
                ? new Date().toISOString().slice(0, 10)
                : batch.customsEntryFiledAt,
            expectedReleaseText: nextReleaseText,
            stageEnteredAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(batches.id, batch.id));

        let firedAny = false;
        if (transitionRecord.notificationEventKey) {
          for (const participant of participants) {
            const msg = renderStateNotification(transitionRecord.toState, {
              participantName: participant.name,
              institution: participant.institution,
              batchRef: batch.batchRef,
              destinationCity: batch.destinationCity,
              carrier: batch.carrier,
              masterAwb: nextAwb,
              entryNumber: nextEntryNum,
              expectedReleaseText: nextReleaseText,
            });
            if (msg) {
              await dispatchParticipantNotification({
                batchId: batch.id,
                participantId: participant.id,
                eventKey: transitionRecord.notificationEventKey,
                messageBody: msg,
              });
              firedAny = true;
            }
          }
        }

        const [insertedTransition] = await db
          .insert(stateTransitions)
          .values({
            batchId: batch.id,
            fromState: transitionRecord.fromState,
            toState: transitionRecord.toState,
            actor: transitionRecord.actor,
            note: transitionRecord.note,
            notificationFired: firedAny,
          })
          .returning();

        res.json({
          transition: insertedTransition,
          newState: transitionRecord.toState,
          notificationFired: firedAny,
        });
      } catch (err) {
        if (err instanceof IllegalStateTransitionError) {
          res.status(400).json({ error: err.message });
          return;
        }
        console.error('Error transitioning batch:', err);
        res.status(500).json({ error: 'Failed to advance batch state.' });
      }
    }
  );

  app.patch(
    '/api/admin/parcels/:parcelId/substate',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const parcelId = Number(req.params.parcelId);
        if (!Number.isInteger(parcelId) || parcelId <= 0) {
          res.status(400).json({ error: 'Invalid parcel ID.' });
          return;
        }
        const toSubStateRaw = String((req.body as { toSubState?: unknown })?.toSubState || '').trim();
        if (!isValidParcelState(toSubStateRaw)) {
          res.status(400).json({ error: `Invalid parcel sub-state "${toSubStateRaw}".` });
          return;
        }

        const [parcel] = await db
          .select()
          .from(inboundParcels)
          .where(eq(inboundParcels.id, parcelId))
          .limit(1);
        if (!parcel) {
          res.status(404).json({ error: 'Parcel not found.' });
          return;
        }

        const nextSubState = transitionParcelSubState(
          parcel.subState as InboundParcelState,
          toSubStateRaw
        );

        const updates: Partial<typeof inboundParcels.$inferInsert> = { subState: nextSubState };
        if (nextSubState === 'received_at_consolidator') updates.receivedAt = new Date();
        if (nextSubState === 'checked') updates.checkedAt = new Date();
        if (nextSubState === 'packed') updates.packedAt = new Date();

        const [updated] = await db
          .update(inboundParcels)
          .set(updates)
          .where(eq(inboundParcels.id, parcel.id))
          .returning();

        res.json({ parcel: updated });
      } catch (err) {
        if (err instanceof IllegalParcelTransitionError) {
          res.status(400).json({ error: err.message });
          return;
        }
        console.error('Error advancing parcel:', err);
        res.status(500).json({ error: 'Failed to advance parcel.' });
      }
    }
  );

  app.patch(
    '/api/admin/participants/:participantId/payment',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const participantId = Number(req.params.participantId);
        const collectedUsd = Number((req.body as { collectedUsd?: unknown })?.collectedUsd);
        if (!Number.isInteger(participantId) || !Number.isFinite(collectedUsd) || collectedUsd < 0) {
          res.status(400).json({ error: 'Valid participant ID and non-negative amount required.' });
          return;
        }
        const [updated] = await db
          .update(batchParticipants)
          .set({ collectedUsd: round2(collectedUsd) })
          .where(eq(batchParticipants.id, participantId))
          .returning();

        if (!updated) {
          res.status(404).json({ error: 'Participant not found.' });
          return;
        }
        res.json({ participant: updated });
      } catch (err) {
        console.error('Error recording payment:', err);
        res.status(500).json({ error: 'Failed to update collected payment.' });
      }
    }
  );

  app.post(
    '/api/admin/batches/:id/exceptions',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const batchId = Number(req.params.id);
        if (!Number.isInteger(batchId) || batchId <= 0) {
          res.status(400).json({ error: 'Invalid batch ID.' });
          return;
        }

        const [batch] = await db.select().from(batches).where(eq(batches.id, batchId)).limit(1);
        if (!batch) {
          res.status(404).json({ error: 'Batch not found.' });
          return;
        }

        const body = (req.body || {}) as {
          type?: unknown;
          plainLanguageSummary?: unknown;
          actualBilledChargeableWtKg?: unknown;
          actualAirFreightUsd?: unknown;
          maxTempC?: unknown;
          durationMinutes?: unknown;
        };

        const exType = String(body.type || '').trim() as ExceptionType;
        if (!(EXCEPTION_TYPES as readonly string[]).includes(exType)) {
          res.status(400).json({ error: `Unsupported exception type "${exType}".` });
          return;
        }

        const [parcels, participants] = await Promise.all([
          db.select().from(inboundParcels).where(eq(inboundParcels.batchId, batch.id)),
          db.select().from(batchParticipants).where(eq(batchParticipants.batchId, batch.id)),
        ]);

        if (exType === 'FREIGHT_VARIANCE') {
          const actWt = Number(body.actualBilledChargeableWtKg);
          const actFreight = Number(body.actualAirFreightUsd);
          if (!Number.isFinite(actWt) || actWt <= 0 || !Number.isFinite(actFreight) || actFreight < 0) {
            res.status(400).json({
              error: 'Actual billed weight and air freight must be valid positive numbers.',
            });
            return;
          }

          await db
            .update(batches)
            .set({
              actualBilledChargeableWtKg: actWt,
              actualAirFreightUsd: actFreight,
              updatedAt: new Date(),
            })
            .where(eq(batches.id, batch.id));

          const variance = calculateFreightVariance({
            estimatedChargeableWtKg: batch.estimatedChargeableWtKg,
            actualBilledChargeableWtKg: actWt,
            freightEstimateUsd: batch.freightEstimateUsd,
            actualAirFreightUsd: actFreight,
            bandPct: batch.freightVarianceBandPct,
            participants: participants.map((p) => ({
              participantId: p.id,
              name: p.name,
              institution: p.institution,
              chargeableWtKg: p.chargeableWtKg,
            })),
          });

          if (!variance.exceededBand) {
            res.json({
              absorbedWithinBand: true,
              variance,
              message: `Variance (${variance.variancePct}%) is within the ±${batch.freightVarianceBandPct}% band and was absorbed.`,
            });
            return;
          }

          const [createdEx] = await db
            .insert(fulfilmentExceptions)
            .values({
              batchId: batch.id,
              type: 'FREIGHT_VARIANCE',
              state: 'resolved',
              affectedLineIdsJson: JSON.stringify(parcels.map((p) => p.id)),
              affectedParticipantIdsJson: JSON.stringify(participants.map((p) => p.id)),
              openedBy: 'staff',
              resolutionType: variance.resolutionType,
              financialImpactUsd: variance.totalAdjustmentUsd,
              resolutionNote: `Actual freight $${actFreight.toFixed(2)} vs estimate $${batch.freightEstimateUsd.toFixed(2)}.`,
              resolvedAt: new Date(),
              plainLanguageSummary:
                String(body.plainLanguageSummary || '').trim() ||
                'The airline charged more than expected for this flight. A small adjustment will be applied to your next order.',
            })
            .returning();

          for (const creditDraft of variance.credits) {
            await db.insert(participantCredits).values({
              batchId: batch.id,
              participantId: creditDraft.participantId,
              exceptionId: createdEx.id,
              amountUsd: creditDraft.amountUsd,
              reason: creditDraft.reason,
              status: creditDraft.status,
            });
          }

          res.status(201).json({ absorbedWithinBand: false, exception: createdEx, variance });
          return;
        }

        const lineIds = parcels.map((p) => p.id);
        const affectedPids = deriveAffectedParticipantIds(lineIds, parcels);
        const targetPids = affectedPids.length > 0 ? affectedPids : participants.map((p) => p.id);

        const summary =
          String(body.plainLanguageSummary || '').trim() ||
          'An issue was reported on this shipment and our team is following up.';

        const [created] = await db
          .insert(fulfilmentExceptions)
          .values({
            batchId: batch.id,
            type: exType,
            state: 'open',
            affectedLineIdsJson: JSON.stringify(lineIds),
            affectedParticipantIdsJson: JSON.stringify(targetPids),
            openedBy: 'staff',
            plainLanguageSummary: summary,
          })
          .returning();

        for (const pid of targetPids) {
          const p = participants.find((item) => item.id === pid);
          if (!p) continue;
          await dispatchParticipantNotification({
            batchId: batch.id,
            participantId: p.id,
            exceptionId: created.id,
            eventKey: `exception_${exType.toLowerCase()}`,
            messageBody: renderExceptionNotification(exType, {
              participantName: p.name,
              institution: p.institution,
              batchRef: batch.batchRef,
              destinationCity: batch.destinationCity,
            }),
          });
        }

        res.status(201).json({ exception: created });
      } catch (err) {
        console.error('Error creating exception:', err);
        res.status(500).json({ error: 'Failed to open issue.' });
      }
    }
  );

  app.post(
    '/api/admin/exceptions/:id/resolve',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const exId = Number(req.params.id);
        if (!Number.isInteger(exId) || exId <= 0) {
          res.status(400).json({ error: 'Invalid exception ID.' });
          return;
        }

        const [ex] = await db
          .select()
          .from(fulfilmentExceptions)
          .where(eq(fulfilmentExceptions.id, exId))
          .limit(1);
        if (!ex) {
          res.status(404).json({ error: 'Issue not found.' });
          return;
        }

        const body = (req.body || {}) as {
          resolutionType?: unknown;
          resolutionNote?: unknown;
          financialImpactUsd?: unknown;
        };

        const resolutionType = String(body.resolutionType || '').trim();
        const resolutionNote = String(body.resolutionNote || '').trim();
        const financialImpactUsd = Number(body.financialImpactUsd ?? 0);

        const [batch] = await db.select().from(batches).where(eq(batches.id, ex.batchId)).limit(1);
        if (!batch) {
          res.status(404).json({ error: 'Parent batch not found.' });
          return;
        }

        const participants = await db
          .select()
          .from(batchParticipants)
          .where(eq(batchParticipants.batchId, batch.id));

        const affectedPids = parseJsonArray<number>(ex.affectedParticipantIdsJson, []);
        const targetCreditPids =
          affectedPids.length > 0 ? affectedPids : participants.map((p) => p.id);

        const creditDrafts = buildCreditsForExceptionResolution({
          type: ex.type as ExceptionType,
          resolutionType,
          resolutionNote,
          financialImpactUsd,
          affectedParticipantIds: targetCreditPids,
        });

        const [updated] = await db
          .update(fulfilmentExceptions)
          .set({
            state: 'resolved',
            resolutionType,
            financialImpactUsd,
            resolutionNote,
            resolvedAt: new Date(),
          })
          .where(eq(fulfilmentExceptions.id, ex.id))
          .returning();

        for (const draft of creditDrafts) {
          await db.insert(participantCredits).values({
            batchId: batch.id,
            participantId: draft.participantId,
            exceptionId: ex.id,
            amountUsd: draft.amountUsd,
            reason: draft.reason,
            status: draft.status,
          });
        }

        const notifyPids =
          ex.type === 'LATE_SUPPLIER_ITEM' && resolutionType === 'hold_batch'
            ? participants.map((p) => p.id)
            : targetCreditPids;

        for (const pid of notifyPids) {
          const p = participants.find((item) => item.id === pid);
          if (!p) continue;
          await dispatchParticipantNotification({
            batchId: batch.id,
            participantId: p.id,
            exceptionId: ex.id,
            eventKey: `exception_resolved_${ex.type.toLowerCase()}`,
            messageBody: `Update on order ${batch.batchRef}: ${
              resolutionNote || resolutionType.replace(/_/g, ' ')
            }.`,
          });
        }

        res.json({
          exception: updated,
          creditsCreated: creditDrafts.length,
          notifiedParticipants: notifyPids.length,
        });
      } catch (err) {
        if (err instanceof ExceptionResolutionError) {
          res.status(400).json({ error: err.message });
          return;
        }
        console.error('Error resolving exception:', err);
        res.status(500).json({ error: 'Failed to resolve issue.' });
      }
    }
  );

  app.post(
    '/api/admin/batches/:id/documents',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const batchId = Number(req.params.id);
        const [batch] = await db.select().from(batches).where(eq(batches.id, batchId)).limit(1);
        if (!batch) {
          res.status(404).json({ error: 'Batch not found.' });
          return;
        }

        const body = (req.body || {}) as {
          docType?: unknown;
          title?: unknown;
          fileName?: unknown;
          mimeType?: unknown;
          contentBase64?: unknown;
          participantId?: unknown;
        };

        const docType = String(body.docType || 'customs_entry').trim();
        const title = String(body.title || '').trim();
        const fileName = sanitizeFileName(String(body.fileName || 'document.pdf'));
        const mimeType = String(body.mimeType || 'application/pdf').toLowerCase();
        const rawBase64 = String(body.contentBase64 || '').trim();

        if (!title || !rawBase64) {
          res.status(400).json({ error: 'Document title and file are required.' });
          return;
        }
        if (!ALLOWED_UPLOAD_MIMES[mimeType]) {
          res.status(400).json({ error: 'Allowed formats: PDF, PNG, JPEG, WebP, or TXT.' });
          return;
        }

        const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');
        const buf = Buffer.from(cleanBase64, 'base64');
        if (buf.length === 0 || buf.length > 4 * 1024 * 1024) {
          res.status(400).json({ error: 'File must be under 4 MB.' });
          return;
        }

        const participantId =
          body.participantId !== null &&
          body.participantId !== undefined &&
          Number.isInteger(Number(body.participantId))
            ? Number(body.participantId)
            : null;

        const storageKey = `${batch.batchRef}/ops-${Date.now()}-${fileName}`;
        const sizeBytes = storeDocumentObject(storageKey, buf);

        const [doc] = await db
          .insert(batchDocuments)
          .values({
            batchId: batch.id,
            participantId,
            docType,
            title,
            fileName,
            mimeType,
            storageKey,
            sizeBytes,
            immutablePayloadJson: '{}',
            retentionUntil: fiveYearsFromNow(),
            uploadedBy: 'ops@helixpool',
          })
          .returning();

        res.status(201).json({
          document: {
            ...doc,
            signedUrl: signDocumentDownloadUrl({ docId: doc.id, batchRef: batch.batchRef }),
          },
        });
      } catch (err) {
        console.error('Error uploading admin document:', err);
        res.status(500).json({ error: 'Failed to store document.' });
      }
    }
  );

  // Recalculate & save cost splits on an existing batch (Cost Allocation Calculator)
  app.post(
    '/api/admin/batches/:id/recalculate-costs',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const batchId = Number(req.params.id);
        const [batch] = await db.select().from(batches).where(eq(batches.id, batchId)).limit(1);
        if (!batch) {
          res.status(404).json({ error: 'Batch not found.' });
          return;
        }

        const body = (req.body || {}) as {
          freightEstimateUsd?: unknown;
          customsEntryFeeUsd?: unknown;
          clearingAgentFeeUsd?: unknown;
          perLineCustomsUsd?: unknown;
          consolidatorHandlingUsd?: unknown;
          serviceFeePerParticipantUsd?: unknown;
          specialChargesUsd?: unknown;
        };

        const freightEstimateUsd = Math.max(
          0,
          Number(body.freightEstimateUsd ?? batch.freightEstimateUsd)
        );
        const customsEntryFeeUsd = Math.max(
          0,
          Number(body.customsEntryFeeUsd ?? batch.customsEntryFeeUsd)
        );
        const clearingAgentFeeUsd = Math.max(
          0,
          Number(body.clearingAgentFeeUsd ?? batch.clearingAgentFeeUsd)
        );
        const perLineCustomsUsd = Math.max(
          0,
          Number(body.perLineCustomsUsd ?? batch.perLineCustomsUsd)
        );
        const consolidatorHandlingUsd = Math.max(
          0,
          Number(body.consolidatorHandlingUsd ?? batch.consolidatorHandlingUsd)
        );
        const serviceFeePerParticipantUsd = Math.max(
          0,
          Number(body.serviceFeePerParticipantUsd ?? batch.serviceFeePerParticipantUsd)
        );
        const specialChargesUsd = Math.max(0, Number(body.specialChargesUsd ?? 0));

        await db
          .update(batches)
          .set({
            freightEstimateUsd,
            customsEntryFeeUsd,
            clearingAgentFeeUsd,
            perLineCustomsUsd,
            consolidatorHandlingUsd,
            serviceFeePerParticipantUsd,
            updatedAt: new Date(),
          })
          .where(eq(batches.id, batch.id));

        const parts = await db
          .select()
          .from(batchParticipants)
          .where(eq(batchParticipants.batchId, batch.id))
          .orderBy(asc(batchParticipants.id));

        const splits = calculateParticipantSplits(
          parts.map((p) => ({
            key: String(p.id),
            name: p.name,
            institution: p.institution,
            chargeableWtKg: p.chargeableWtKg,
            lineCount: Math.max(1, p.lineCount),
          })),
          {
            freightEstimateUsd,
            customsEntryFeeUsd,
            clearingAgentFeeUsd,
            perLineCustomsUsd,
            consolidatorHandlingUsd,
            serviceFeePerParticipantUsd,
            specialChargesUsd,
          }
        );

        for (const sp of splits) {
          const p = parts.find((item) => String(item.id) === sp.key);
          if (!p) continue;
          const components: ImmutableAllocationComponents = {
            participantRef: p.participantRef,
            institution: p.institution,
            name: p.name,
            batchRef: batch.batchRef,
            chargeableWtKg: sp.chargeableWtKg,
            lineCount: sp.lineCount,
            freightShareUsd: sp.freightShareUsd,
            fixedShareUsd: sp.fixedShareUsd,
            perLineShareUsd: sp.perLineShareUsd,
            specialChargesUsd: sp.specialChargesUsd,
            specialChargesNote: specialChargesUsd > 0 ? 'Special handling / temperature fee' : '',
            serviceFeeUsd: sp.serviceFeeUsd,
            creditsAppliedUsd: sp.creditsAppliedUsd,
            netPayableUsd: sp.netPayableUsd,
            generatedAtIso: new Date().toISOString(),
          };
          await db
            .update(batchParticipants)
            .set({
              allocationComponentsJson: JSON.stringify(components),
              totalOwedUsd: sp.netPayableUsd,
            })
            .where(eq(batchParticipants.id, p.id));
        }

        res.json({ splits });
      } catch (err) {
        console.error('Error recalculating batch costs:', err);
        res.status(500).json({ error: 'Failed to recalculate cost split.' });
      }
    }
  );

  // ===========================================================================
  // RESTORED PHASE 1: AI ORDER PARSING, INTAKE REVIEW QUEUE, GROUPING & SEALING
  // ===========================================================================

  app.post('/api/admin/parse-order', requireAdmin, async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error:
          'AI parsing requires GEMINI_API_KEY in Settings > Secrets. You can still add line items manually.',
      });
      return;
    }

    const body = (req.body || {}) as {
      rawText?: unknown;
      institution?: unknown;
      deliveryCity?: unknown;
      file?: {
        name?: unknown;
        mimeType?: unknown;
        dataBase64?: unknown;
      } | null;
    };

    const rawText = String(body.rawText || '').trim().slice(0, 60000);
    const institution = String(body.institution || '').trim().slice(0, 140);
    const deliveryCity = String(body.deliveryCity || '').trim().slice(0, 80);

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    if (body.file && typeof body.file === 'object') {
      const fileName = String(body.file.name || 'upload').slice(0, 180);
      const mimeType = String(body.file.mimeType || '').toLowerCase();
      const dataBase64 = String(body.file.dataBase64 || '');

      if (dataBase64.length > 8_000_000) {
        res.status(413).json({ error: 'Uploaded file is too large (max 5 MB).' });
        return;
      }

      const ext = path.extname(fileName).toLowerCase();
      if (dataBase64) {
        const buf = Buffer.from(dataBase64, 'base64');
        if (ext === '.pdf' || mimeType === 'application/pdf') {
          parts.push({ inlineData: { mimeType: 'application/pdf', data: dataBase64 } });
        } else if (
          ext === '.xlsx' ||
          mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        ) {
          try {
            const sheetText = await extractTextFromXlsxBuffer(buf);
            parts.push({ text: `Spreadsheet file "${fileName}":\n${sheetText.slice(0, 45000)}` });
          } catch (err) {
            res.status(400).json({
              error: err instanceof Error ? err.message : 'Could not read Excel workbook.',
            });
            return;
          }
        } else if (ext === '.csv' || ext === '.txt' || mimeType.startsWith('text/')) {
          parts.push({ text: `Text file "${fileName}":\n${buf.toString('utf8').slice(0, 45000)}` });
        } else {
          res.status(400).json({ error: 'Upload PDF, .csv, .xlsx, or .txt.' });
          return;
        }
      }
    }

    if (!rawText && parts.length === 0) {
      res.status(400).json({ error: 'Paste order text or attach a file.' });
      return;
    }

    parts.push({
      text: [
        institution ? `Lab institution: ${institution}` : '',
        deliveryCity ? `Delivery city: ${deliveryCity}` : '',
        rawText ? `User pasted text:\n${rawText}` : 'Parse all reagent line items from the file.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    });

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const lineItemSchema = {
      type: Type.OBJECT,
      properties: {
        supplier: { type: Type.STRING },
        supplier_sku: { type: Type.STRING, nullable: true },
        description: { type: Type.STRING },
        product_category: {
          type: Type.STRING,
          enum: [
            'standard_oligo',
            'modified_oligo',
            'gene_fragment',
            'enzyme',
            'kit',
            'plasticware',
            'chemical',
            'antibody',
            'other',
          ],
        },
        quantity: { type: Type.NUMBER },
        unit_price_usd: { type: Type.NUMBER, nullable: true },
        temperature_regime: {
          type: Type.STRING,
          enum: ['ambient', '4C', 'minus20', 'minus80', 'dry_ice', 'unknown'],
        },
        hazard_class: { type: Type.STRING, nullable: true },
        est_weight_g: { type: Type.NUMBER },
        est_dims_cm: {
          type: Type.OBJECT,
          properties: {
            l: { type: Type.NUMBER },
            w: { type: Type.NUMBER },
            h: { type: Type.NUMBER },
          },
          required: ['l', 'w', 'h'],
        },
        est_vendor_lead_time_days: { type: Type.NUMBER },
        permit_likely: { type: Type.BOOLEAN },
        confidence: { type: Type.NUMBER },
        ambiguities: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'supplier',
        'supplier_sku',
        'description',
        'product_category',
        'quantity',
        'unit_price_usd',
        'temperature_regime',
        'hazard_class',
        'est_weight_g',
        'est_dims_cm',
        'est_vendor_lead_time_days',
        'permit_likely',
        'confidence',
        'ambiguities',
      ],
    };

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction: PARSER_SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: { type: Type.ARRAY, items: lineItemSchema },
        },
      });
      const parsed = JSON.parse((response.text ?? '[]').trim()) as unknown;
      res.json({ items: sanitizeParsedItems(parsed) });
    } catch (err) {
      console.error('Gemini order parsing failed:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Order parsing request failed.',
      });
    }
  });

  app.get('/api/admin/intake', requireAdmin, async (_req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const [reqs, items] = await Promise.all([
        db.select().from(intakeRequests).orderBy(desc(intakeRequests.id)),
        db.select().from(intakeLineItems).orderBy(asc(intakeLineItems.id)),
      ]);

      res.json({
        requests: reqs.map((r) => ({
          ...r,
          lineItems: items
            .filter((i) => i.requestId === r.id)
            .map((i) => ({
              ...i,
              dimsCm: parseJsonObject(i.estDimsCmJson, { l: 15, w: 10, h: 5 }),
              ambiguities: parseJsonArray<string>(i.ambiguitiesJson, []),
              shipFromRegion: inferShipFromRegion(i.supplier),
            })),
        })),
      });
    } catch (err) {
      console.error('Error loading intake queue:', err);
      res.status(500).json({ error: 'Unable to load intake review queue.' });
    }
  });

  app.post('/api/admin/intake', requireAdmin, async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const body = (req.body || {}) as {
        name?: unknown;
        email?: unknown;
        whatsapp?: unknown;
        institution?: unknown;
        deliveryCity?: unknown;
        neededByDate?: unknown;
        flexibleCheapest?: unknown;
        rawText?: unknown;
        items?: Array<Record<string, unknown>>;
      };

      const name = String(body.name || '').trim();
      const whatsapp = String(body.whatsapp || '').trim();
      const institution = String(body.institution || '').trim();
      const deliveryCity = String(body.deliveryCity || 'Kampala').trim();
      const items = Array.isArray(body.items) ? body.items : [];

      if (!name || !whatsapp || !institution || items.length === 0) {
        res.status(400).json({
          error: 'Researcher name, WhatsApp, institution, and at least 1 line item are required.',
        });
        return;
      }

      const [createdReq] = await db
        .insert(intakeRequests)
        .values({
          name,
          email: String(body.email || '').trim(),
          whatsapp,
          institution,
          deliveryCity,
          neededByDate: String(body.neededByDate || '').trim(),
          flexibleCheapest: Boolean(body.flexibleCheapest ?? true),
          rawText: String(body.rawText || '').trim(),
          status: 'pending_review',
          isDemo: false,
        })
        .returning();

      for (const rawItem of items) {
        const dims = (rawItem.est_dims_cm || rawItem.dimsCm || { l: 15, w: 10, h: 5 }) as {
          l?: number;
          w?: number;
          h?: number;
        };
        await db.insert(intakeLineItems).values({
          requestId: createdReq.id,
          supplier: String(rawItem.supplier || 'IDT').trim(),
          supplierSku: String(rawItem.supplier_sku || rawItem.supplierSku || '').trim(),
          description: String(rawItem.description || 'Laboratory reagent').trim(),
          productCategory: String(rawItem.product_category || rawItem.productCategory || 'other'),
          quantity: Math.max(1, Math.round(Number(rawItem.quantity || 1))),
          unitPriceUsd:
            rawItem.unit_price_usd !== null && rawItem.unit_price_usd !== undefined
              ? Number(rawItem.unit_price_usd)
              : null,
          temperatureRegime: String(
            rawItem.temperature_regime || rawItem.temperatureRegime || 'unknown'
          ),
          hazardClass: String(rawItem.hazard_class || rawItem.hazardClass || 'standard'),
          estWeightG: Math.max(10, Math.round(Number(rawItem.est_weight_g || rawItem.estWeightG || 100))),
          estDimsCmJson: JSON.stringify({
            l: Number(dims.l || 15),
            w: Number(dims.w || 10),
            h: Number(dims.h || 5),
          }),
          estVendorLeadTimeDays: Math.max(
            1,
            Math.round(Number(rawItem.est_vendor_lead_time_days || 5))
          ),
          permitLikely: Boolean(rawItem.permit_likely ?? rawItem.permitLikely ?? false),
          confidence: Math.max(0, Math.min(1, Number(rawItem.confidence ?? 0.85))),
          ambiguitiesJson: JSON.stringify(
            Array.isArray(rawItem.ambiguities) ? rawItem.ambiguities : []
          ),
          approved: false,
        });
      }

      res.status(201).json({ requestId: createdReq.id });
    } catch (err) {
      console.error('Error creating intake request:', err);
      res.status(500).json({ error: 'Failed to save intake order.' });
    }
  });

  app.patch('/api/admin/intake/items/:itemId', requireAdmin, async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const itemId = Number(req.params.itemId);
      if (!Number.isInteger(itemId) || itemId <= 0) {
        res.status(400).json({ error: 'Invalid line item ID.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const updates: Partial<typeof intakeLineItems.$inferInsert> = {};

      if (body.supplier !== undefined) updates.supplier = String(body.supplier).trim();
      if (body.supplierSku !== undefined) updates.supplierSku = String(body.supplierSku).trim();
      if (body.description !== undefined) updates.description = String(body.description).trim();
      if (body.quantity !== undefined) updates.quantity = Math.max(1, Math.round(Number(body.quantity)));
      if (body.unitPriceUsd !== undefined) {
        updates.unitPriceUsd = body.unitPriceUsd === null ? null : Number(body.unitPriceUsd);
      }
      if (body.temperatureRegime !== undefined) {
        updates.temperatureRegime = String(body.temperatureRegime);
      }
      if (body.hazardClass !== undefined) updates.hazardClass = String(body.hazardClass);
      if (body.estWeightG !== undefined) {
        updates.estWeightG = Math.max(10, Math.round(Number(body.estWeightG)));
      }
      if (body.approved !== undefined) updates.approved = Boolean(body.approved);

      const [updated] = await db
        .update(intakeLineItems)
        .set(updates)
        .where(eq(intakeLineItems.id, itemId))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Line item not found.' });
        return;
      }

      if (body.approved !== undefined) {
        const siblings = await db
          .select()
          .from(intakeLineItems)
          .where(eq(intakeLineItems.requestId, updated.requestId));
        const anyApproved = siblings.some((s) => s.approved);
        await db
          .update(intakeRequests)
          .set({ status: anyApproved ? 'approved' : 'pending_review' })
          .where(eq(intakeRequests.id, updated.requestId));
      }

      res.json({ item: updated });
    } catch (err) {
      console.error('Error updating intake line item:', err);
      res.status(500).json({ error: 'Failed to update line item.' });
    }
  });

  app.delete('/api/admin/intake/:requestId', requireAdmin, async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const requestId = Number(req.params.requestId);
      await db.delete(intakeRequests).where(eq(intakeRequests.id, requestId));
      res.json({ ok: true });
    } catch (err) {
      console.error('Error removing intake request:', err);
      res.status(500).json({ error: 'Failed to delete intake request.' });
    }
  });

  // Seal selected approved intake lines into a new batch
  app.post('/api/admin/batches/seal', requireAdmin, async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const body = (req.body || {}) as {
        lineItemIds?: unknown;
        departureDate?: unknown;
        carrier?: unknown;
        freightEstimateUsd?: unknown;
        customsEntryFeeUsd?: unknown;
        clearingAgentFeeUsd?: unknown;
        perLineCustomsUsd?: unknown;
        consolidatorHandlingUsd?: unknown;
        serviceFeePerParticipantUsd?: unknown;
        specialChargesUsd?: unknown;
      };

      const lineItemIds = Array.isArray(body.lineItemIds)
        ? body.lineItemIds.map(Number).filter(Number.isInteger)
        : [];

      if (lineItemIds.length === 0) {
        res.status(400).json({ error: 'Select at least 1 approved line item to seal a batch.' });
        return;
      }

      const items = await db
        .select()
        .from(intakeLineItems)
        .where(
          and(inArray(intakeLineItems.id, lineItemIds), isNull(intakeLineItems.sealedBatchId))
        );

      if (items.length === 0) {
        res.status(400).json({ error: 'No unsealed approved line items found.' });
        return;
      }

      const reqIds = Array.from(new Set(items.map((i) => i.requestId)));
      const reqs = await db
        .select()
        .from(intakeRequests)
        .where(inArray(intakeRequests.id, reqIds));
      const reqMap = new Map(reqs.map((r) => [r.id, r]));

      const firstItem = items[0];
      const firstReq = reqMap.get(firstItem.requestId)!;

      // Validate temperature & partition uniformity
      for (const item of items) {
        const parent = reqMap.get(item.requestId);
        if (
          item.supplier !== firstItem.supplier ||
          item.temperatureRegime !== firstItem.temperatureRegime ||
          (parent?.deliveryCity || '') !== firstReq.deliveryCity
        ) {
          res.status(400).json({
            error:
              'All items in a sealed batch must share the same supplier, temperature regime, and destination city.',
          });
          return;
        }
      }

      const batchNum = Math.floor(100 + Math.random() * 900);
      const batchRef = `HPB-${new Date().toISOString().slice(2, 7).replace('-', '')}-${batchNum}`;
      const departureDate =
        String(body.departureDate || '').trim() ||
        new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      // Group lines by customer request
      const groupedByReq = new Map<number, typeof items>();
      for (const it of items) {
        const arr = groupedByReq.get(it.requestId) || [];
        arr.push(it);
        groupedByReq.set(it.requestId, arr);
      }

      const calcInputs = Array.from(groupedByReq.entries()).map(([rId, rItems]) => {
        const r = reqMap.get(rId)!;
        const wtKg = rItems.reduce((sum, li) => {
          const dims = parseJsonObject(li.estDimsCmJson, { l: 15, w: 10, h: 5 });
          return (
            sum +
            computeLineChargeableWeightKg({
              estWeightG: li.estWeightG,
              dimsCm: dims,
              quantity: li.quantity,
            })
          );
        }, 0);
        return {
          key: String(rId),
          name: r.name,
          institution: r.institution,
          chargeableWtKg: round2(wtKg),
          lineCount: rItems.length,
        };
      });

      const totalEstWt = round2(calcInputs.reduce((s, p) => s + p.chargeableWtKg, 0));
      const freightEstimateUsd = Math.max(
        0,
        Number(body.freightEstimateUsd ?? Math.max(120, Math.round(totalEstWt * 32)))
      );
      const customsEntryFeeUsd = Math.max(0, Number(body.customsEntryFeeUsd ?? 45));
      const clearingAgentFeeUsd = Math.max(0, Number(body.clearingAgentFeeUsd ?? 55));
      const perLineCustomsUsd = Math.max(0, Number(body.perLineCustomsUsd ?? 5));
      const consolidatorHandlingUsd = Math.max(0, Number(body.consolidatorHandlingUsd ?? 20));
      const serviceFeePerParticipantUsd = Math.max(
        0,
        Number(body.serviceFeePerParticipantUsd ?? 15)
      );
      const specialChargesUsd = Math.max(0, Number(body.specialChargesUsd ?? 0));

      const splits = calculateParticipantSplits(calcInputs, {
        freightEstimateUsd,
        customsEntryFeeUsd,
        clearingAgentFeeUsd,
        perLineCustomsUsd,
        consolidatorHandlingUsd,
        serviceFeePerParticipantUsd,
        specialChargesUsd,
      });

      const [newBatch] = await db
        .insert(batches)
        .values({
          batchRef,
          supplier: firstItem.supplier,
          shipFromRegion: inferShipFromRegion(firstItem.supplier),
          temperatureRegime: firstItem.temperatureRegime,
          destinationCity: firstReq.deliveryCity,
          hazardClass: firstItem.hazardClass || 'standard',
          state: 'awaiting_funds',
          departureDate,
          carrier: String(body.carrier || 'DHL'),
          estimatedChargeableWtKg: totalEstWt,
          freightEstimateUsd,
          customsEntryFeeUsd,
          clearingAgentFeeUsd,
          perLineCustomsUsd,
          consolidatorHandlingUsd,
          serviceFeePerParticipantUsd,
          expectedReleaseText: new Date(Date.parse(departureDate) + 8 * 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10),
          isDemo: reqs.every((r) => r.isDemo),
        })
        .returning();

      for (let idx = 0; idx < splits.length; idx += 1) {
        const sp = splits[idx];
        const rId = Number(sp.key);
        const r = reqMap.get(rId)!;
        const rItems = groupedByReq.get(rId) || [];
        const pRef = `HP-${batchNum}-${idx + 1}`;
        const token = `tok_${batchRef.toLowerCase()}_${crypto.randomBytes(4).toString('hex')}`;

        const immutableComponents: ImmutableAllocationComponents = {
          participantRef: pRef,
          institution: r.institution,
          name: r.name,
          batchRef,
          chargeableWtKg: sp.chargeableWtKg,
          lineCount: sp.lineCount,
          freightShareUsd: sp.freightShareUsd,
          fixedShareUsd: sp.fixedShareUsd,
          perLineShareUsd: sp.perLineShareUsd,
          specialChargesUsd: sp.specialChargesUsd,
          specialChargesNote: specialChargesUsd > 0 ? 'Special handling fee' : '',
          serviceFeeUsd: sp.serviceFeeUsd,
          creditsAppliedUsd: sp.creditsAppliedUsd,
          netPayableUsd: sp.netPayableUsd,
          generatedAtIso: new Date().toISOString(),
        };

        const [createdParticipant] = await db
          .insert(batchParticipants)
          .values({
            batchId: newBatch.id,
            participantRef: pRef,
            name: r.name,
            institution: r.institution,
            email: r.email,
            whatsapp: r.whatsapp,
            trackingToken: token,
            chargeableWtKg: sp.chargeableWtKg,
            lineCount: sp.lineCount,
            allocationComponentsJson: JSON.stringify(immutableComponents),
            totalOwedUsd: sp.netPayableUsd,
            collectedUsd: 0,
          })
          .returning();

        for (let lIdx = 0; lIdx < rItems.length; lIdx += 1) {
          const li = rItems[lIdx];
          await db.insert(inboundParcels).values({
            batchId: newBatch.id,
            participantId: createdParticipant.id,
            lineRef: `L-${batchNum}-${idx + 1}${String.fromCharCode(65 + lIdx)}`,
            supplier: li.supplier,
            supplierSku: li.supplierSku,
            description: li.description,
            productCategory: li.productCategory,
            quantity: li.quantity,
            unitPriceUsd: li.unitPriceUsd,
            temperatureRegime: li.temperatureRegime,
            estWeightG: li.estWeightG,
            estDimsCmJson: li.estDimsCmJson,
            subState: 'expected',
          });
        }

        const receiptText = renderImmutableAllocationReceiptText(immutableComponents);
        const allocKey = `${batchRef}/allocation-${pRef}.txt`;
        await db.insert(batchDocuments).values({
          batchId: newBatch.id,
          participantId: createdParticipant.id,
          docType: 'allocation_breakdown',
          title: 'Cost breakdown',
          fileName: `${batchRef}-${pRef}-cost-breakdown.txt`,
          mimeType: 'text/plain',
          storageKey: allocKey,
          sizeBytes: storeDocumentObject(allocKey, Buffer.from(receiptText, 'utf8')),
          immutablePayloadJson: JSON.stringify(immutableComponents),
          retentionUntil: fiveYearsFromNow(),
          uploadedBy: 'ops@helixpool',
        });
      }

      await db
        .update(intakeLineItems)
        .set({ sealedBatchId: newBatch.id })
        .where(inArray(intakeLineItems.id, items.map((i) => i.id)));

      for (const rId of reqIds) {
        const remaining = await db
          .select()
          .from(intakeLineItems)
          .where(and(eq(intakeLineItems.requestId, rId), isNull(intakeLineItems.sealedBatchId)));
        if (remaining.length === 0) {
          await db
            .update(intakeRequests)
            .set({ status: 'batched' })
            .where(eq(intakeRequests.id, rId));
        }
      }

      res.status(201).json({ batch: newBatch, splits });
    } catch (err) {
      console.error('Error sealing batch:', err);
      res.status(500).json({ error: 'Failed to seal batch.' });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HelixPool Fulfilment server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start HelixPool server:', err);
  process.exit(1);
});
