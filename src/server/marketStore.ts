/** Keeps the quote service's records in PostgreSQL. */
import { and, eq, getTableColumns, ilike, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { db } from '../db/index.ts';
import { mkApprovals, mkBlobs, mkBrands, mkDistributors, mkFiles, mkInvites, mkOrders, mkPrices, mkReminders, mkRequests, mkShelf } from '../db/schema.ts';
import type { Store } from '../lib/marketService.ts';

const TABLES = { approvals: mkApprovals, distributors: mkDistributors, brands: mkBrands, prices: mkPrices, requests: mkRequests, invites: mkInvites, orders: mkOrders, shelf: mkShelf, files: mkFiles, blobs: mkBlobs, reminders: mkReminders };
type Db = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

function matching(table: PgTable, where: object = {}): SQL | undefined {
  const columns = getTableColumns(table);
  return and(...Object.entries(where).map(([key, value]) => (Array.isArray(value) ? inArray(columns[key], value) : eq(columns[key], value))));
}

function storeOn(tx: Db): Store {
  const store = {
    find: (name: keyof typeof TABLES, where?: object) => tx.select().from(TABLES[name] as PgTable).where(matching(TABLES[name], where)),
    add: (name: keyof typeof TABLES, rows: object[]) => tx.insert(TABLES[name] as PgTable).values(rows as never).returning(),
    set: async (name: keyof typeof TABLES, id: number, patch: object) => void (await tx.update(TABLES[name] as PgTable).set(patch as never).where(matching(TABLES[name], { id }))),
    remove: async (name: keyof typeof TABLES, where: object) => {
      if (Object.keys(where).length === 0) throw new Error('Refusing to delete a whole table.');
      await tx.delete(TABLES[name] as PgTable).where(matching(TABLES[name], where));
    },
    searchPrices: (words: string[], distributorIds: number[], limit: number) =>
      tx.select().from(mkPrices).where(and(inArray(mkPrices.distributorId, distributorIds), ...words.map((w) => ilike(mkPrices.search, `%${w.replace(/[\\%_]/g, '\\$&')}%`)))).orderBy(mkPrices.productName).limit(limit),
    alone: <R>(key: string, fn: (s: Store) => Promise<R>) => db.transaction(async (inner) => {
      await inner.execute(sql`select pg_advisory_xact_lock(726002, hashtext(${key}))`);
      return fn(storeOn(inner));
    }),
  };
  // Each table's rows have the shape named in src/lib/market.ts; the schema is typed with the same types.
  return store as unknown as Store;
}
export const pgStore = storeOn(db);
