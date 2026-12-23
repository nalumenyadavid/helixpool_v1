import { Router, type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  buyingPools,
  catalogProducts,
  merchantUsers,
  poolMembers,
  riskAssessments,
  suppliers,
} from '../db/schema.ts';
import {
  hashPassword,
  loadUserById,
  loadUserRecordByEmail,
  signJwtToken,
  toPublicUser,
  verifyJwtToken,
  verifyPassword,
  type PublicUserDto,
} from '../lib/jwtAuth.ts';
import {
  RISK_MODEL_METADATA,
  runRiskAssessmentModel,
  type PaymentChannel,
} from '../lib/riskEngine.ts';

interface AuthedRequest extends Request {
  authUser?: PublicUserDto;
}

const ALLOWED_PAYMENT_CHANNELS = new Set<PaymentChannel>([
  'cash',
  'bank_transfer',
  'mobile_money',
  'lpo_credit',
]);

const ALLOWED_POOL_STATUSES = new Set(['open', 'funded', 'locked', 'fulfilled']);

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

// JwtAuthenticationFilter + CustomUserDetailsService equivalent
async function optionalJwtUser(req: AuthedRequest, _res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (token) {
    const claims = verifyJwtToken(token);
    if (claims) {
      const user = await loadUserById(claims.sub);
      if (user) req.authUser = user;
    }
  }
  next();
}

async function requireJwtUser(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const claims = verifyJwtToken(token);
    if (!claims) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    const user = await loadUserById(claims.sub);
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('JWT middleware error:', err);
    res.status(500).json({ error: 'Unable to verify session.' });
  }
}

function formatAssessmentRow(row: typeof riskAssessments.$inferSelect) {
  return {
    id: row.id,
    userId: row.userId,
    businessName: row.businessName,
    monthlyRevenueUsd: row.monthlyRevenueUsd,
    monthlyExpensesUsd: row.monthlyExpensesUsd,
    currentCashBalanceUsd: row.currentCashBalanceUsd,
    requestedPoolAmountUsd: row.requestedPoolAmountUsd,
    existingDebtUsd: row.existingDebtUsd,
    monthsInOperation: row.monthsInOperation,
    pastOrdersCompleted: row.pastOrdersCompleted,
    pastLatePayments: row.pastLatePayments,
    paymentChannel: row.paymentChannel,
    riskScore: row.riskScore,
    riskTier: row.riskTier,
    defaultProbabilityPct: row.defaultProbabilityPct,
    cashflowRunwayMonths: row.cashflowRunwayMonths,
    netCashflowUsd: row.netCashflowUsd,
    debtToIncomeRatio: row.debtToIncomeRatio,
    recommendedMaxLimitUsd: row.recommendedMaxLimitUsd,
    recommendedTerms: row.recommendedTerms,
    summary: row.summary,
    factors: safeJsonParse(row.factorsJson, []),
    modelVersion: RISK_MODEL_METADATA.version,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createPooledPayRouter(ensureSeeded: () => Promise<void>) {
  const router = Router();

  // ===========================================================================
  // 1. AUTHENTICATION API (AuthController)
  // ===========================================================================

  router.post('/auth/register', async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const body = (req.body || {}) as {
        email?: unknown;
        password?: unknown;
        fullName?: unknown;
        businessName?: unknown;
        institutionType?: unknown;
        phone?: unknown;
        role?: unknown;
      };

      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const fullName = String(body.fullName || '').trim().slice(0, 120);
      const businessName = String(body.businessName || '').trim().slice(0, 160);
      const institutionType = String(body.institutionType || 'research_lab').trim().slice(0, 60);
      const phone = String(body.phone || '').trim().slice(0, 40);
      const requestedRole = String(body.role || 'merchant').trim();
      const role = requestedRole === 'buyer' ? 'buyer' : 'merchant'; // never allow self-assigning admin

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }
      if (!fullName || !businessName) {
        res.status(400).json({ error: 'Full name and business or lab name are required.' });
        return;
      }

      const existing = await loadUserRecordByEmail(email);
      if (existing) {
        res.status(409).json({ error: 'An account with that email already exists.' });
        return;
      }

      const { salt, hash } = hashPassword(password);
      const [created] = await db
        .insert(merchantUsers)
        .values({
          email,
          passwordSalt: salt,
          passwordHash: hash,
          fullName,
          businessName,
          institutionType,
          phone,
          role,
        })
        .returning();

      const token = signJwtToken({
        userId: created.id,
        email: created.email,
        role: created.role,
      });

      res.status(201).json({
        token,
        user: toPublicUser(created),
      });
    } catch (err) {
      console.error('Register error:', err);
      res.status(500).json({ error: 'Unable to create account right now.' });
    }
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const body = (req.body || {}) as { email?: unknown; password?: unknown };
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const record = await loadUserRecordByEmail(email);
      if (!record || !verifyPassword(password, record.passwordSalt, record.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = signJwtToken({
        userId: record.id,
        email: record.email,
        role: record.role,
      });

      res.json({
        token,
        user: toPublicUser(record),
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Unable to sign in right now.' });
    }
  });

  router.get('/auth/me', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      const [myMemberships, myAssessments] = await Promise.all([
        db.select().from(poolMembers).where(eq(poolMembers.userId, user.id)),
        db
          .select()
          .from(riskAssessments)
          .where(eq(riskAssessments.userId, user.id))
          .orderBy(desc(riskAssessments.createdAt)),
      ]);

      res.json({
        user,
        stats: {
          poolsJoined: myMemberships.length,
          totalCommittedUsd: round2(
            myMemberships.reduce((sum, m) => sum + m.amountCommittedUsd, 0)
          ),
          assessmentsCount: myAssessments.length,
          latestRiskScore: myAssessments[0]?.riskScore ?? null,
          latestRiskTier: myAssessments[0]?.riskTier ?? null,
        },
      });
    } catch (err) {
      console.error('Auth me error:', err);
      res.status(500).json({ error: 'Unable to load profile.' });
    }
  });

  router.post('/auth/logout', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // ===========================================================================
  // 2. RISK & CASHFLOW ASSESSMENT API (AiController -> ML Inference)
  // ===========================================================================

  router.get('/risk/model-info', (_req: Request, res: Response) => {
    res.json(RISK_MODEL_METADATA);
  });

  router.post('/risk/assess', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      const body = (req.body || {}) as Record<string, unknown>;

      const businessName =
        String(body.businessName || user.businessName || '').trim().slice(0, 160) ||
        user.businessName;
      const monthlyRevenueUsd = Number(body.monthlyRevenueUsd);
      const monthlyExpensesUsd = Number(body.monthlyExpensesUsd);
      const currentCashBalanceUsd = Number(body.currentCashBalanceUsd);
      const requestedPoolAmountUsd = Number(body.requestedPoolAmountUsd);
      const existingDebtUsd = Number(body.existingDebtUsd ?? 0);
      const monthsInOperation = Math.round(Number(body.monthsInOperation ?? 12));
      const pastOrdersCompleted = Math.round(Number(body.pastOrdersCompleted ?? 0));
      const pastLatePayments = Math.round(Number(body.pastLatePayments ?? 0));
      const rawChannel = String(body.paymentChannel || 'bank_transfer').trim() as PaymentChannel;
      const paymentChannel: PaymentChannel = ALLOWED_PAYMENT_CHANNELS.has(rawChannel)
        ? rawChannel
        : 'bank_transfer';

      if (
        !Number.isFinite(monthlyRevenueUsd) ||
        monthlyRevenueUsd <= 0 ||
        !Number.isFinite(monthlyExpensesUsd) ||
        monthlyExpensesUsd < 0 ||
        !Number.isFinite(currentCashBalanceUsd) ||
        currentCashBalanceUsd < 0 ||
        !Number.isFinite(requestedPoolAmountUsd) ||
        requestedPoolAmountUsd <= 0 ||
        !Number.isFinite(existingDebtUsd) ||
        existingDebtUsd < 0
      ) {
        res.status(400).json({
          error: 'Enter valid positive numbers for revenue and pool amount, and non-negative values for expenses, cash, and debt.',
        });
        return;
      }

      if (
        !Number.isFinite(monthsInOperation) ||
        monthsInOperation < 0 ||
        !Number.isFinite(pastOrdersCompleted) ||
        pastOrdersCompleted < 0 ||
        !Number.isFinite(pastLatePayments) ||
        pastLatePayments < 0
      ) {
        res.status(400).json({ error: 'Operating months and order counts must be zero or greater.' });
        return;
      }

      // Invoke ML inference classifier
      const output = runRiskAssessmentModel({
        businessName,
        monthlyRevenueUsd,
        monthlyExpensesUsd,
        currentCashBalanceUsd,
        requestedPoolAmountUsd,
        existingDebtUsd,
        monthsInOperation,
        pastOrdersCompleted,
        pastLatePayments,
        paymentChannel,
      });

      const [saved] = await db
        .insert(riskAssessments)
        .values({
          userId: user.id,
          businessName,
          monthlyRevenueUsd,
          monthlyExpensesUsd,
          currentCashBalanceUsd,
          requestedPoolAmountUsd,
          existingDebtUsd,
          monthsInOperation,
          pastOrdersCompleted,
          pastLatePayments,
          paymentChannel,
          riskScore: output.riskScore,
          riskTier: output.riskTier,
          defaultProbabilityPct: output.defaultProbabilityPct,
          cashflowRunwayMonths: output.cashflowRunwayMonths,
          netCashflowUsd: output.netCashflowUsd,
          debtToIncomeRatio: output.debtToIncomeRatio,
          recommendedMaxLimitUsd: output.recommendedMaxLimitUsd,
          recommendedTerms: output.recommendedTerms,
          summary: output.summary,
          factorsJson: JSON.stringify(output.factors),
        })
        .returning();

      res.status(201).json({ assessment: formatAssessmentRow(saved) });
    } catch (err) {
      console.error('Risk assess error:', err);
      res.status(500).json({ error: 'Failed to run risk assessment.' });
    }
  });

  router.get('/risk/history', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      const rows = await db
        .select()
        .from(riskAssessments)
        .where(eq(riskAssessments.userId, user.id))
        .orderBy(desc(riskAssessments.createdAt));

      res.json({ assessments: rows.map(formatAssessmentRow) });
    } catch (err) {
      console.error('Risk history error:', err);
      res.status(500).json({ error: 'Unable to load risk assessment history.' });
    }
  });

  router.delete('/risk/history/:id', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid assessment ID.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(riskAssessments)
        .where(eq(riskAssessments.id, id))
        .limit(1);

      if (!existing || existing.userId !== user.id) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }

      await db.delete(riskAssessments).where(eq(riskAssessments.id, id));
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete assessment error:', err);
      res.status(500).json({ error: 'Unable to delete assessment.' });
    }
  });

  // ===========================================================================
  // 3. SUPPLIER APIs (SupplierController)
  // ===========================================================================

  router.get('/suppliers', async (_req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const [allSuppliers, allProducts] = await Promise.all([
        db.select().from(suppliers).orderBy(desc(suppliers.reliabilityScore)),
        db.select().from(catalogProducts),
      ]);

      const countBySup = new Map<number, number>();
      for (const p of allProducts) {
        countBySup.set(p.supplierId, (countBySup.get(p.supplierId) || 0) + 1);
      }

      res.json({
        suppliers: allSuppliers.map((s) => ({
          ...s,
          productCount: countBySup.get(s.id) || 0,
          createdAt: s.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      console.error('List suppliers error:', err);
      res.status(500).json({ error: 'Unable to load suppliers.' });
    }
  });

  router.post('/suppliers', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const body = (req.body || {}) as Record<string, unknown>;
      const name = String(body.name || '').trim().slice(0, 160);
      const region = String(body.region || 'US').trim().slice(0, 40);
      const category = String(body.category || 'Reagents').trim().slice(0, 100);
      const leadTimeDays = Math.max(1, Math.round(Number(body.leadTimeDays ?? 7)));
      const reliabilityScore = Math.max(0, Math.min(100, Number(body.reliabilityScore ?? 92)));
      const minOrderUsd = Math.max(0, Number(body.minOrderUsd ?? 200));
      const contactEmail = String(body.contactEmail || '').trim().slice(0, 140);
      const contactPhone = String(body.contactPhone || '').trim().slice(0, 40);
      const description = String(body.description || '').trim().slice(0, 400);

      if (!name) {
        res.status(400).json({ error: 'Supplier name is required.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.name, name))
        .limit(1);
      if (existing) {
        res.status(409).json({ error: 'A supplier with that name already exists.' });
        return;
      }

      const [created] = await db
        .insert(suppliers)
        .values({
          name,
          region,
          category,
          leadTimeDays,
          reliabilityScore: round2(reliabilityScore),
          minOrderUsd: round2(minOrderUsd),
          contactEmail,
          contactPhone,
          verified: false,
          description,
          isDemo: false,
        })
        .returning();

      res.status(201).json({
        supplier: {
          ...created,
          productCount: 0,
          createdAt: created.createdAt.toISOString(),
        },
      });
    } catch (err) {
      console.error('Create supplier error:', err);
      res.status(500).json({ error: 'Unable to create supplier.' });
    }
  });

  // ===========================================================================
  // 4. PRODUCT CATALOG APIs (ProductController)
  // ===========================================================================

  router.get('/products', async (req: Request, res: Response) => {
    try {
      await ensureSeeded();
      const q = String(req.query.q || '').trim().toLowerCase();
      const categoryFilter = String(req.query.category || '').trim().toLowerCase();

      const [allProducts, allSuppliers] = await Promise.all([
        db.select().from(catalogProducts).orderBy(desc(catalogProducts.id)),
        db.select().from(suppliers),
      ]);
      const supMap = new Map(allSuppliers.map((s) => [s.id, s]));

      const enriched = allProducts
        .map((p) => {
          const sup = supMap.get(p.supplierId);
          const savingsPct =
            p.unitPriceUsd > 0
              ? round2(((p.unitPriceUsd - p.bulkPriceUsd) / p.unitPriceUsd) * 100)
              : 0;
          return {
            ...p,
            supplierName: sup?.name || 'Unknown Supplier',
            supplierRegion: sup?.region || 'US',
            leadTimeDays: sup?.leadTimeDays || 7,
            savingsPct,
            createdAt: p.createdAt.toISOString(),
          };
        })
        .filter((p) => {
          if (categoryFilter && categoryFilter !== 'all' && p.category.toLowerCase() !== categoryFilter) {
            return false;
          }
          if (!q) return true;
          return (
            p.name.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            p.supplierName.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q)
          );
        });

      res.json({ products: enriched });
    } catch (err) {
      console.error('List products error:', err);
      res.status(500).json({ error: 'Unable to load product catalog.' });
    }
  });

  router.post('/products', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const body = (req.body || {}) as Record<string, unknown>;
      const supplierId = Number(body.supplierId);
      const sku = String(body.sku || '').trim().toUpperCase().slice(0, 60);
      const name = String(body.name || '').trim().slice(0, 180);
      const category = String(body.category || 'Reagents').trim().slice(0, 100);
      const description = String(body.description || '').trim().slice(0, 400);
      const temperatureRegime = String(body.temperatureRegime || 'ambient').trim().slice(0, 30);
      const unitPriceUsd = Number(body.unitPriceUsd);
      const bulkPriceUsd = Number(body.bulkPriceUsd);
      const minPoolQty = Math.max(2, Math.round(Number(body.minPoolQty ?? 10)));
      const unitLabel = String(body.unitLabel || 'unit').trim().slice(0, 30);

      if (!Number.isInteger(supplierId) || supplierId <= 0 || !sku || !name) {
        res.status(400).json({ error: 'Supplier, SKU, and product name are required.' });
        return;
      }
      if (!Number.isFinite(unitPriceUsd) || unitPriceUsd <= 0 || !Number.isFinite(bulkPriceUsd) || bulkPriceUsd <= 0) {
        res.status(400).json({ error: 'Unit and bulk prices must be positive numbers.' });
        return;
      }
      if (bulkPriceUsd > unitPriceUsd) {
        res.status(400).json({ error: 'Bulk pool price cannot exceed standard unit price.' });
        return;
      }

      const [sup] = await db.select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1);
      if (!sup) {
        res.status(404).json({ error: 'Selected supplier not found.' });
        return;
      }

      const [dup] = await db
        .select()
        .from(catalogProducts)
        .where(eq(catalogProducts.sku, sku))
        .limit(1);
      if (dup) {
        res.status(409).json({ error: 'A product with that SKU already exists.' });
        return;
      }

      const [created] = await db
        .insert(catalogProducts)
        .values({
          supplierId,
          sku,
          name,
          category,
          description,
          temperatureRegime,
          unitPriceUsd: round2(unitPriceUsd),
          bulkPriceUsd: round2(bulkPriceUsd),
          minPoolQty,
          unitLabel,
          inStock: true,
          isDemo: false,
        })
        .returning();

      res.status(201).json({
        product: {
          ...created,
          supplierName: sup.name,
          supplierRegion: sup.region,
          leadTimeDays: sup.leadTimeDays,
          savingsPct: round2(((created.unitPriceUsd - created.bulkPriceUsd) / created.unitPriceUsd) * 100),
          createdAt: created.createdAt.toISOString(),
        },
      });
    } catch (err) {
      console.error('Create product error:', err);
      res.status(500).json({ error: 'Unable to create product.' });
    }
  });

  // ===========================================================================
  // 5. GROUP PURCHASING POOL APIs (PoolController)
  // ===========================================================================

  router.get('/pools', optionalJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser;

      const [allPools, allProducts, allSuppliers, allMembers] = await Promise.all([
        db.select().from(buyingPools).orderBy(desc(buyingPools.id)),
        db.select().from(catalogProducts),
        db.select().from(suppliers),
        db.select().from(poolMembers),
      ]);

      const prodMap = new Map(allProducts.map((p) => [p.id, p]));
      const supMap = new Map(allSuppliers.map((s) => [s.id, s]));

      const enriched = allPools.map((pool) => {
        const prod = prodMap.get(pool.productId);
        const sup = prod ? supMap.get(prod.supplierId) : undefined;
        const members = allMembers.filter((m) => m.poolId === pool.id);
        const myQty = user
          ? members.filter((m) => m.userId === user.id).reduce((s, m) => s + m.qtyCommitted, 0)
          : 0;
        const progressPct =
          pool.targetQty > 0 ? Math.min(100, Math.round((pool.currentQty / pool.targetQty) * 100)) : 0;
        const savingsPerUnitUsd = round2(Math.max(0, pool.unitPriceUsd - pool.bulkPriceUsd));
        const savingsPct =
          pool.unitPriceUsd > 0 ? round2((savingsPerUnitUsd / pool.unitPriceUsd) * 100) : 0;

        return {
          ...pool,
          productName: prod?.name || 'Catalog Item',
          productSku: prod?.sku || '',
          unitLabel: prod?.unitLabel || 'unit',
          temperatureRegime: prod?.temperatureRegime || 'ambient',
          category: prod?.category || 'Reagents',
          supplierName: sup?.name || 'Supplier',
          supplierRegion: sup?.region || 'US',
          leadTimeDays: sup?.leadTimeDays || 7,
          memberCount: new Set(members.map((m) => m.userId)).size,
          myCommittedQty: myQty,
          joinedByMe: myQty > 0,
          progressPct,
          savingsPerUnitUsd,
          savingsPct,
          createdAt: pool.createdAt.toISOString(),
          updatedAt: pool.updatedAt.toISOString(),
        };
      });

      res.json({ pools: enriched });
    } catch (err) {
      console.error('List pools error:', err);
      res.status(500).json({ error: 'Unable to load buying pools.' });
    }
  });

  router.post('/pools', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      const body = (req.body || {}) as Record<string, unknown>;
      const productId = Number(body.productId);
      const title = String(body.title || '').trim().slice(0, 180);
      const targetQty = Math.round(Number(body.targetQty ?? 0));
      const initialCommitQty = Math.max(0, Math.round(Number(body.initialCommitQty ?? 0)));
      const deadlineDate =
        String(body.deadlineDate || '').trim() ||
        new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const notes = String(body.notes || '').trim().slice(0, 400);

      if (!Number.isInteger(productId) || productId <= 0) {
        res.status(400).json({ error: 'Select a valid catalog product.' });
        return;
      }

      const [prod] = await db
        .select()
        .from(catalogProducts)
        .where(eq(catalogProducts.id, productId))
        .limit(1);
      if (!prod) {
        res.status(404).json({ error: 'Catalog product not found.' });
        return;
      }

      const resolvedTargetQty = Math.max(prod.minPoolQty, targetQty || prod.minPoolQty);
      const clampedInitQty = Math.min(resolvedTargetQty * 2, initialCommitQty);
      const poolCode = `POOL-${prod.sku.split('-')[0] || 'HP'}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const status = clampedInitQty >= resolvedTargetQty ? 'funded' : 'open';

      const [created] = await db
        .insert(buyingPools)
        .values({
          poolCode,
          productId: prod.id,
          createdByUserId: user.id,
          title: title || `${prod.name} Group Pool`,
          targetQty: resolvedTargetQty,
          currentQty: clampedInitQty,
          unitPriceUsd: prod.unitPriceUsd,
          bulkPriceUsd: prod.bulkPriceUsd,
          targetAmountUsd: round2(resolvedTargetQty * prod.bulkPriceUsd),
          fundedAmountUsd: round2(clampedInitQty * prod.bulkPriceUsd),
          deadlineDate,
          status,
          notes,
          isDemo: false,
        })
        .returning();

      if (clampedInitQty > 0) {
        await db.insert(poolMembers).values({
          poolId: created.id,
          userId: user.id,
          qtyCommitted: clampedInitQty,
          amountCommittedUsd: round2(clampedInitQty * prod.bulkPriceUsd),
          paymentStatus: 'pledged',
        });
      }

      res.status(201).json({ pool: created });
    } catch (err) {
      console.error('Create pool error:', err);
      res.status(500).json({ error: 'Unable to create buying pool.' });
    }
  });

  router.post('/pools/:id/join', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      const poolId = Number(req.params.id);
      const qty = Math.round(Number((req.body as { qty?: unknown })?.qty ?? 0));

      if (!Number.isInteger(poolId) || poolId <= 0 || !Number.isInteger(qty) || qty <= 0) {
        res.status(400).json({ error: 'Enter a valid quantity of at least 1.' });
        return;
      }

      const [pool] = await db
        .select()
        .from(buyingPools)
        .where(eq(buyingPools.id, poolId))
        .limit(1);

      if (!pool) {
        res.status(404).json({ error: 'Buying pool not found.' });
        return;
      }
      if (pool.status === 'locked' || pool.status === 'fulfilled') {
        res.status(409).json({ error: 'This pool is already locked and cannot accept new commitments.' });
        return;
      }

      const amountUsd = round2(qty * pool.bulkPriceUsd);
      await db.insert(poolMembers).values({
        poolId: pool.id,
        userId: user.id,
        qtyCommitted: qty,
        amountCommittedUsd: amountUsd,
        paymentStatus: 'pledged',
      });

      const allPoolMembers = await db
        .select()
        .from(poolMembers)
        .where(eq(poolMembers.poolId, pool.id));

      const memberQtySum = allPoolMembers.reduce((s, m) => s + m.qtyCommitted, 0);
      const nextQty = pool.isDemo ? pool.currentQty + qty : memberQtySum;
      const nextFunded = pool.isDemo
        ? round2(pool.fundedAmountUsd + amountUsd)
        : round2(allPoolMembers.reduce((s, m) => s + m.amountCommittedUsd, 0));
      const nextStatus =
        nextQty >= pool.targetQty && pool.status === 'open' ? 'funded' : pool.status;

      const [updated] = await db
        .update(buyingPools)
        .set({
          currentQty: nextQty,
          fundedAmountUsd: nextFunded,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(buyingPools.id, pool.id))
        .returning();

      res.json({
        pool: updated,
        commitment: { qty, amountCommittedUsd: amountUsd },
        savingsUsd: round2(qty * Math.max(0, pool.unitPriceUsd - pool.bulkPriceUsd)),
      });
    } catch (err) {
      console.error('Join pool error:', err);
      res.status(500).json({ error: 'Unable to join buying pool.' });
    }
  });

  router.patch('/pools/:id/status', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      const poolId = Number(req.params.id);
      const nextStatus = String((req.body as { status?: unknown })?.status || '').trim();

      if (!ALLOWED_POOL_STATUSES.has(nextStatus)) {
        res.status(400).json({ error: 'Invalid pool status.' });
        return;
      }

      const [pool] = await db
        .select()
        .from(buyingPools)
        .where(eq(buyingPools.id, poolId))
        .limit(1);
      if (!pool) {
        res.status(404).json({ error: 'Buying pool not found.' });
        return;
      }

      const isOwner = pool.createdByUserId === user.id;
      const isAdmin = user.role === 'admin';
      if (!isOwner && !isAdmin) {
        res.status(403).json({ error: 'Only the pool organizer can update pool status.' });
        return;
      }

      const [updated] = await db
        .update(buyingPools)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(buyingPools.id, pool.id))
        .returning();

      res.json({ pool: updated });
    } catch (err) {
      console.error('Update pool status error:', err);
      res.status(500).json({ error: 'Unable to update pool status.' });
    }
  });

  router.get('/pools/:id/members', requireJwtUser, async (req: AuthedRequest, res: Response) => {
    try {
      await ensureSeeded();
      const poolId = Number(req.params.id);
      if (!Number.isInteger(poolId) || poolId <= 0) {
        res.status(400).json({ error: 'Invalid pool ID.' });
        return;
      }

      const rows = await db
        .select({
          id: poolMembers.id,
          businessName: merchantUsers.businessName,
          qtyCommitted: poolMembers.qtyCommitted,
          amountCommittedUsd: poolMembers.amountCommittedUsd,
          paymentStatus: poolMembers.paymentStatus,
          joinedAt: poolMembers.joinedAt,
          isMe: eq(poolMembers.userId, req.authUser!.id),
        })
        .from(poolMembers)
        .innerJoin(merchantUsers, eq(poolMembers.userId, merchantUsers.id))
        .where(and(eq(poolMembers.poolId, poolId)))
        .orderBy(desc(poolMembers.joinedAt));

      res.json({ members: rows });
    } catch (err) {
      console.error('Pool members error:', err);
      res.status(500).json({ error: 'Unable to load pool members.' });
    }
  });

  return router;
}
