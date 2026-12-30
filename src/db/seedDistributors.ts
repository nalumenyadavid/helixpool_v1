import { db } from './index.ts';
import { mkBrands, mkDistributors } from './schema.ts';
import { STARTER_DISTRIBUTORS } from '../lib/starterDistributors.ts';
import { supplierKey } from '../lib/supplierMatching.ts';

/** Gives a new installation two companies to contact. They get no requests until staff approve them. */
export async function seedDistributors(): Promise<void> {
  if ((await db.select({ id: mkDistributors.id }).from(mkDistributors).limit(1)).length) return;
  for (const { brands, ...d } of STARTER_DISTRIBUTORS) {
    const [row] = await db.insert(mkDistributors).values({ ...d, status: 'to_contact', createdAt: new Date().toISOString() }).returning();
    await db.insert(mkBrands).values(brands.map((b) => ({ ...b, distributorId: row.id, brandKey: supplierKey(b.brand) })));
  }
}
