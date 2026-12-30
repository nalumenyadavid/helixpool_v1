import { eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import { SUPPLIER_DIRECTORY, SUPPLIER_TYPES } from '../lib/supplierDirectory.ts';
import { findSupplier } from '../lib/supplierMatching.ts';
import {
  buyingPools,
  catalogProducts,
  poolMembers,
  supplierAliases,
  suppliers,
  weeklyPoolMembers,
  weeklyPools,
} from './schema.ts';

/** Sold in Africa too, and added before the directory existed. No agreement with them is implied. */
const FIRST_SUPPLIERS = [
  { name: 'Integrated DNA Technologies (IDT)', region: 'US', category: 'Primers & DNA synthesis', description: 'Custom primers, probes and gene fragments.' },
  { name: 'New England Biolabs (NEB)', region: 'US', category: 'Reagents & kits', description: 'Polymerases, restriction enzymes and library prep kits.' },
  { name: 'Thermo Fisher Scientific', region: 'US', category: 'Reagents & kits', description: 'Enzymes, primers, chemicals, plastics and extraction kits.' },
];
const UNKNOWN = { verified: false, leadTimeDays: 0, reliabilityScore: 0, minOrderUsd: 0 };

const RETIRED_DEMO_SUPPLIERS = ['Eurofins Genomics EU', 'Twist Bioscience'];

/** Remove companies that were taken off the list, but never one that somebody has ordered from. */
async function removeDelistedSuppliers(): Promise<void> {
  const listed = new Set([...SUPPLIER_DIRECTORY, ...FIRST_SUPPLIERS].map((s) => s.name));
  const delisted = (await db.select().from(suppliers)).filter((s) =>
    s.isDemo
      ? RETIRED_DEMO_SUPPLIERS.includes(s.name)
      : // Only the list creates suppliers of these types with no delivery time.
        s.leadTimeDays === 0 && (SUPPLIER_TYPES as readonly string[]).includes(s.category) && !listed.has(s.name)
  );
  if (delisted.length === 0) return;
  const ids = delisted.map((s) => s.id);

  await db.transaction(async (tx) => {
    const inUse = new Set<number>();
    const keep = (rows: Array<{ id: number }>) => rows.forEach((r) => inUse.add(r.id));
    keep(
      await tx
        .select({ id: weeklyPools.supplierId })
        .from(weeklyPools)
        .innerJoin(weeklyPoolMembers, eq(weeklyPoolMembers.poolId, weeklyPools.id))
    );
    keep(await tx.select({ id: supplierAliases.supplierId }).from(supplierAliases));
    keep(
      await tx.select({ id: catalogProducts.supplierId }).from(catalogProducts).where(eq(catalogProducts.isDemo, false))
    );
    keep(
      await tx
        .select({ id: catalogProducts.supplierId })
        .from(catalogProducts)
        .innerJoin(buyingPools, eq(buyingPools.productId, catalogProducts.id))
        .innerJoin(poolMembers, eq(poolMembers.poolId, buyingPools.id))
    );
    const unused = ids.filter((id) => !inUse.has(id));
    if (unused.length === 0) return;
    await tx.delete(weeklyPools).where(inArray(weeklyPools.supplierId, unused));
    await tx.delete(suppliers).where(inArray(suppliers.id, unused));
  });
}

/** Add listed companies that are missing, leaving suppliers already known under any spelling alone. */
async function addDirectorySuppliers(): Promise<void> {
  const [known, aliases] = await Promise.all([db.select().from(suppliers), db.select().from(supplierAliases)]);
  const names = new Set(known.map((s) => s.name));
  const missing = SUPPLIER_DIRECTORY.filter((s) => !names.has(s.name) && !findSupplier(s.name, known, aliases));
  if (missing.length === 0) return;
  await db
    .insert(suppliers)
    .values(
      missing.map((s) => ({
        name: s.name,
        region: s.country,
        category: s.type,
        description: s.sells,
        contactEmail: s.email,
        // Not known until the team has spoken to them; the Suppliers page hides these.
        verified: false,
        leadTimeDays: 0,
        reliabilityScore: 0,
        minOrderUsd: 0,
      }))
    )
    .onConflictDoNothing();
}

/**
 * Earlier versions shipped sample products and invented supplier ratings, "verified" marks and contacts.
 * Remove them, keeping anything a real order points to.
 */
async function removeSampleData(): Promise<void> {
  const joined = new Set((await db.select({ id: poolMembers.poolId }).from(poolMembers)).map((r) => r.id));
  const samplePools = await db.select({ id: buyingPools.id }).from(buyingPools).where(eq(buyingPools.isDemo, true));
  const empty = samplePools.map((p) => p.id).filter((id) => !joined.has(id));
  if (empty.length > 0) await db.delete(buyingPools).where(inArray(buyingPools.id, empty));
  const used = new Set((await db.select({ id: buyingPools.productId }).from(buyingPools)).map((r) => r.id));
  const samples = await db.select({ id: catalogProducts.id }).from(catalogProducts).where(eq(catalogProducts.isDemo, true));
  const unused = samples.map((p) => p.id).filter((id) => !used.has(id));
  if (unused.length > 0) await db.delete(catalogProducts).where(inArray(catalogProducts.id, unused));
  await db
    .update(suppliers)
    .set({ ...UNKNOWN, isDemo: false, contactEmail: '', contactPhone: '' })
    .where(eq(suppliers.isDemo, true));
}

export async function seedPooledPayData(): Promise<void> {
  await removeDelistedSuppliers();
  await removeSampleData();
  const [known, aliases] = await Promise.all([db.select().from(suppliers), db.select().from(supplierAliases)]);
  const missing = FIRST_SUPPLIERS.filter((s) => !findSupplier(s.name, known, aliases));
  if (missing.length > 0) await db.insert(suppliers).values(missing.map((s) => ({ ...s, ...UNKNOWN }))).onConflictDoNothing();
  await addDirectorySuppliers();
}
