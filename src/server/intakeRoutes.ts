/** Orders that arrived by message or email, waiting for staff to check them. */
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { intakeLineItems, intakeRequests } from '../db/schema.ts';
import { pooledIntakeLines } from './weeklyPools.ts';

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

export function createIntakeRouter(guard: RequestHandler) {
  const router = Router();
  router.use(guard);

  router.get('/', async (_req: Request, res: Response) => {
    try {
            const [reqs, items, pooled] = await Promise.all([
        db.select().from(intakeRequests).orderBy(desc(intakeRequests.id)),
        db.select().from(intakeLineItems).orderBy(asc(intakeLineItems.id)),
        pooledIntakeLines(),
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
              pooledInto: pooled.get(i.id) ?? null,
            })),
        })),
      });
    } catch (err) {
      console.error('Error loading intake queue:', err);
      res.status(500).json({ error: 'Unable to load intake review queue.' });
    }
  });

  router.post('/', async (req: Request, res: Response) => {
    try {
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

  router.patch('/items/:itemId', async (req: Request, res: Response) => {
    try {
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

  router.delete('/:requestId', async (req: Request, res: Response) => {
    try {
            const requestId = Number(req.params.requestId);
      await db.delete(intakeRequests).where(eq(intakeRequests.id, requestId));
      res.json({ ok: true });
    } catch (err) {
      console.error('Error removing intake request:', err);
      res.status(500).json({ error: 'Failed to delete intake request.' });
    }
  });

  return router;
}
