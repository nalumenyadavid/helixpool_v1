import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { db } from './index.ts';
import * as schema from './schema.ts';

/**
 * Creates missing tables and columns at start-up, so a plain redeploy is enough.
 * It never removes anything. Must match src/db/schema.ts exactly: publishing in AI Studio removes live tables and
 * columns that schema.ts does not list, so never take one out of that file while its data matters.
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "pooling_settings" (
    "id" integer PRIMARY KEY NOT NULL,
    "cycle_days" integer DEFAULT 7 NOT NULL,
    "share_by" text DEFAULT 'packed' NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "supplier_aliases" (
    "alias_key" text PRIMARY KEY NOT NULL,
    "supplier_id" integer NOT NULL,
    CONSTRAINT "supplier_aliases_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS "weekly_pools" (
    "id" serial PRIMARY KEY NOT NULL,
    "pool_code" text NOT NULL,
    "supplier_id" integer NOT NULL,
    "stage" text DEFAULT 'open' NOT NULL,
    "opens_at" timestamp with time zone NOT NULL,
    "closes_at" timestamp with time zone NOT NULL,
    "closed_at" timestamp with time zone,
    "share_by" text DEFAULT 'packed' NOT NULL,
    "freight_quote_usd" double precision,
    "supplier_order_ref" text DEFAULT '' NOT NULL,
    "payment_instructions" text DEFAULT '' NOT NULL,
    "carrier" text DEFAULT '' NOT NULL,
    "tracking_number" text DEFAULT '' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "weekly_pools_pool_code_unique" UNIQUE("pool_code"),
    CONSTRAINT "weekly_pools_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE restrict
  )`,
  `CREATE TABLE IF NOT EXISTS "weekly_pool_members" (
    "id" serial PRIMARY KEY NOT NULL,
    "pool_id" integer NOT NULL,
    "user_id" integer,
    "contact_key" text NOT NULL,
    "name" text NOT NULL,
    "institution" text NOT NULL,
    "email" text DEFAULT '' NOT NULL,
    "phone" text DEFAULT '' NOT NULL,
    "delivery_city" text DEFAULT '' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "weekly_pool_members_pool_id_weekly_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "weekly_pools"("id") ON DELETE cascade,
    CONSTRAINT "weekly_pool_members_user_id_merchant_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "merchant_users"("id") ON DELETE set null
  )`,
  `CREATE TABLE IF NOT EXISTS "weekly_pool_items" (
    "id" serial PRIMARY KEY NOT NULL,
    "pool_id" integer NOT NULL,
    "member_id" integer NOT NULL,
    "product_name" text NOT NULL,
    "sku" text DEFAULT '' NOT NULL,
    "quantity" integer NOT NULL,
    "unit_price_usd" double precision,
    "unit_weight_g" integer NOT NULL,
    "weight_estimated" boolean DEFAULT false NOT NULL,
    "dims_json" text,
    "temperature" text NOT NULL,
    "hazard" text NOT NULL,
    "needs_review" boolean DEFAULT false NOT NULL,
    "review_reasons_json" text DEFAULT '[]' NOT NULL,
    "reasons_json" text DEFAULT '[]' NOT NULL,
    "care_json" text DEFAULT '[]' NOT NULL,
    "package_key" text DEFAULT '' NOT NULL,
    "note" text DEFAULT '' NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "intake_line_item_id" integer,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "weekly_pool_items_pool_id_weekly_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "weekly_pools"("id") ON DELETE cascade,
    CONSTRAINT "weekly_pool_items_member_id_weekly_pool_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "weekly_pool_members"("id") ON DELETE cascade,
    CONSTRAINT "weekly_pool_items_intake_line_item_id_intake_line_items_id_fk" FOREIGN KEY ("intake_line_item_id") REFERENCES "intake_line_items"("id") ON DELETE set null
  )`,
  `CREATE TABLE IF NOT EXISTS "weekly_pool_receipts" (
    "id" serial PRIMARY KEY NOT NULL,
    "pool_id" integer NOT NULL,
    "member_id" integer NOT NULL,
    "amount_usd" double precision NOT NULL,
    "reference" text DEFAULT '' NOT NULL,
    "file_name" text NOT NULL,
    "mime_type" text NOT NULL,
    "content_base64" text NOT NULL,
    "status" text DEFAULT 'submitted' NOT NULL,
    "admin_note" text DEFAULT '' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "weekly_pool_receipts_pool_id_weekly_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "weekly_pools"("id") ON DELETE cascade,
    CONSTRAINT "weekly_pool_receipts_member_id_weekly_pool_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "weekly_pool_members"("id") ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS "weekly_pool_events" (
    "id" serial PRIMARY KEY NOT NULL,
    "pool_id" integer NOT NULL,
    "kind" text NOT NULL,
    "message" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "weekly_pool_events_pool_id_weekly_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "weekly_pools"("id") ON DELETE cascade
  )`,
  `CREATE INDEX IF NOT EXISTS "weekly_pool_events_pool" ON "weekly_pool_events" ("pool_id")`,
  `CREATE INDEX IF NOT EXISTS "weekly_pool_items_pool" ON "weekly_pool_items" ("pool_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "weekly_pool_items_intake_line" ON "weekly_pool_items" ("intake_line_item_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "weekly_pool_members_contact" ON "weekly_pool_members" ("pool_id","contact_key")`,
  `CREATE INDEX IF NOT EXISTS "weekly_pool_receipts_pool" ON "weekly_pool_receipts" ("pool_id")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "weekly_pools_one_open_per_supplier" ON "weekly_pools" ("supplier_id") WHERE stage = 'open'`,
];

const col = (table: string, definition: string) => `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS ${definition}`;
const TS = 'timestamp with time zone';

/** Version 3: quotes, permits, staff accounts. Adds columns and tables only. */
const V3 = [
  ...[
    `"tin" text DEFAULT '' NOT NULL`, `"withholding_exempt" boolean DEFAULT false NOT NULL`, `"delivery_city" text DEFAULT '' NOT NULL`,
    `"max_freight_usd" double precision`, `"contact_verified_at" ${TS}`, `"accepted_terms_at" ${TS}`,
    `"session_version" integer DEFAULT 1 NOT NULL`,
  ].map((c) => col('merchant_users', c)),
  col('suppliers', `"approved" boolean DEFAULT true NOT NULL`),
  // Any buyer could add a supplier before this version, so those wait for staff to approve them.
  `UPDATE "suppliers" SET "approved" = false WHERE NOT "is_demo" AND "lead_time_days" > 0`,
  col('pooling_settings', `"config_json" text DEFAULT '{}' NOT NULL`),
  ...[
    `"local_cost_usd" double precision`, `"stock_confirmed" boolean DEFAULT false NOT NULL`, `"ready_date" text DEFAULT '' NOT NULL`,
    `"payment_due_at" ${TS}`, `"clearing_json" text DEFAULT '[]' NOT NULL`,
  ].map((c) => col('weekly_pools', c)),
  ...[
    `"tin" text DEFAULT '' NOT NULL`, `"withholding_exempt" boolean DEFAULT false NOT NULL`, `"max_freight_usd" double precision`,
    `"contact_verified" boolean DEFAULT false NOT NULL`, `"quote_json" text`,
  ].map((c) => col('weekly_pool_members', c)),
  ...[
    `"price_confirmed" boolean DEFAULT false NOT NULL`, `"end_use" text DEFAULT 'unknown' NOT NULL`, `"hs_code" text DEFAULT '' NOT NULL`,
    `"duty_pct" double precision DEFAULT 0 NOT NULL`, `"vat_exempt" boolean DEFAULT false NOT NULL`,
    `"levy_exempt" boolean DEFAULT false NOT NULL`, `"tax_confirmed" boolean DEFAULT false NOT NULL`,
    `"permits_json" text DEFAULT '{}' NOT NULL`,
  ].map((c) => col('weekly_pool_items', c)),
  `CREATE TABLE IF NOT EXISTS "supplier_links" (
    "id" serial PRIMARY KEY NOT NULL,
    "pool_id" integer NOT NULL REFERENCES "weekly_pools"("id") ON DELETE cascade,
    "token_hash" text NOT NULL CONSTRAINT "supplier_links_token_hash_unique" UNIQUE,
    "expires_at" ${TS} NOT NULL,
    "reply_json" text,
    "replied_at" ${TS},
    "created_at" ${TS} DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "staff_users" (
    "id" serial PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "email" text NOT NULL CONSTRAINT "staff_users_email_unique" UNIQUE,
    "password_salt" text NOT NULL,
    "password_hash" text NOT NULL,
    "role" text DEFAULT 'staff' NOT NULL,
    "totp_secret" text DEFAULT '' NOT NULL,
    "totp_enabled" boolean DEFAULT false NOT NULL,
    "must_change_password" boolean DEFAULT false NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" ${TS} DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "staff_sessions" (
    "token_hash" text PRIMARY KEY NOT NULL,
    "staff_id" integer NOT NULL REFERENCES "staff_users"("id") ON DELETE cascade,
    "expires_at" ${TS} NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "audit_log" (
    "id" serial PRIMARY KEY NOT NULL,
    "staff_name" text NOT NULL,
    "action" text NOT NULL,
    "detail" text DEFAULT '' NOT NULL,
    "created_at" ${TS} DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "payment_accounts" (
    "id" serial PRIMARY KEY NOT NULL,
    "payee" text NOT NULL,
    "details" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "created_by" integer REFERENCES "staff_users"("id") ON DELETE set null,
    "created_by_name" text NOT NULL,
    "approved_by_name" text DEFAULT '' NOT NULL,
    "created_at" ${TS} DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "user_codes" (
    "id" serial PRIMARY KEY NOT NULL,
    "user_id" integer NOT NULL REFERENCES "merchant_users"("id") ON DELETE cascade,
    "kind" text NOT NULL,
    "code_hash" text NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "expires_at" ${TS} NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "rate_limits" ("key" text PRIMARY KEY NOT NULL, "count" integer NOT NULL, "reset_at" ${TS} NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS "app_secrets" ("name" text PRIMARY KEY NOT NULL, "value" text NOT NULL)`,
  // Last, because its presence means all of the above ran.
  `CREATE TABLE IF NOT EXISTS "order_issues" (
    "id" serial PRIMARY KEY NOT NULL,
    "pool_id" integer NOT NULL REFERENCES "weekly_pools"("id") ON DELETE cascade,
    "member_id" integer NOT NULL REFERENCES "weekly_pool_members"("id") ON DELETE cascade,
    "kind" text NOT NULL,
    "details" text DEFAULT '' NOT NULL,
    "status" text DEFAULT 'open' NOT NULL,
    "resolution" text DEFAULT '' NOT NULL,
    "refund_usd" double precision DEFAULT 0 NOT NULL,
    "created_at" ${TS} DEFAULT now() NOT NULL
  )`,
];

const W = (names: string) => names.split(' ').map((n) => `"${n}" text DEFAULT '' NOT NULL`).join(', ');
const ID = '"id" serial PRIMARY KEY NOT NULL';
const REF = (column: string, table: string) => `"${column}" integer NOT NULL REFERENCES "${table}"("id") ON DELETE cascade`;
/** Version 4: quotes from distributors. */
const V4 = [
  `CREATE TABLE IF NOT EXISTS "mk_distributors" (${ID}, "name" text NOT NULL, ${W('city contact_name email phone website about agreed_on plan_until notes created_at')},
    "countries" jsonb NOT NULL, "general_supplies" boolean DEFAULT false NOT NULL, "status" text NOT NULL, "plan_fee_usd" double precision DEFAULT 0 NOT NULL, "access_version" integer DEFAULT 1 NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS "mk_brands" (${ID}, ${REF('distributor_id', 'mk_distributors')}, "brand" text NOT NULL, "brand_key" text NOT NULL, ${W('proof checked_on')})`,
  `CREATE TABLE IF NOT EXISTS "mk_prices" (${ID}, ${REF('distributor_id', 'mk_distributors')}, "product_name" text NOT NULL, "price" double precision NOT NULL, "currency" text NOT NULL,
    ${W('brand brand_key sku sku_key pack_size temperature search listed_on')})`,
  `CREATE INDEX IF NOT EXISTS "mk_prices_sku" ON "mk_prices" ("sku_key")`,
  `CREATE INDEX IF NOT EXISTS "mk_prices_distributor" ON "mk_prices" ("distributor_id")`,
  `CREATE TABLE IF NOT EXISTS "mk_requests" (${ID}, ${REF('user_id', 'merchant_users')}, "status" text NOT NULL, "contact" jsonb NOT NULL, "country" text NOT NULL, "items" jsonb NOT NULL,
    "allow_more" boolean DEFAULT false NOT NULL, "public_buyer" boolean DEFAULT false NOT NULL, ${W('code city needed_by reply_by note created_at')})`,
  `CREATE INDEX IF NOT EXISTS "mk_requests_user" ON "mk_requests" ("user_id")`,
  `CREATE TABLE IF NOT EXISTS "mk_invites" (${ID}, ${REF('request_id', 'mk_requests')}, "distributor_id" integer DEFAULT 0 NOT NULL, "seller_name" text NOT NULL, "item_ids" jsonb NOT NULL,
    "status" text NOT NULL, "link_version" integer DEFAULT 1 NOT NULL, "quote" jsonb, "history" jsonb NOT NULL,
    ${W('seller_email channel sent_at viewed_at replied_at reminded_at decline_reason referral created_at')})`,
  `CREATE INDEX IF NOT EXISTS "mk_invites_request" ON "mk_invites" ("request_id")`,
  `CREATE INDEX IF NOT EXISTS "mk_invites_distributor" ON "mk_invites" ("distributor_id")`,
  `CREATE TABLE IF NOT EXISTS "mk_orders" (${ID}, ${REF('request_id', 'mk_requests')}, ${REF('invite_id', 'mk_invites')}, "user_id" integer NOT NULL, "distributor_id" integer DEFAULT 0 NOT NULL,
    "seller_name" text NOT NULL, "status" text NOT NULL, "item_ids" jsonb NOT NULL, "quote" jsonb NOT NULL, "problem_settled" boolean DEFAULT false NOT NULL, "events" jsonb NOT NULL,
    ${W('code po_number promised_on tracking lots delivered_on condition problem problem_reply reminded_at created_at')})`,
  `CREATE INDEX IF NOT EXISTS "mk_orders_request" ON "mk_orders" ("request_id")`,
  `CREATE INDEX IF NOT EXISTS "mk_orders_distributor" ON "mk_orders" ("distributor_id")`,
];

const V41 = [`CREATE TABLE IF NOT EXISTS "mk_shelf" (${ID}, ${W('hides item_group name temperature use')}, "packs" jsonb NOT NULL, "makers" jsonb NOT NULL)`];

/** Version 4.2: proof with end dates, written promises, delivery records and repeat orders. */
const ADD = (table: string, columns: string[]) => columns.map((c) => `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS ${c}`);
const T = (name: string) => `"${name}" text DEFAULT '' NOT NULL`;
const N = (name: string) => `"${name}" integer DEFAULT 0 NOT NULL`;
const V42 = [
  ...ADD('mk_distributors', ['"promise" jsonb']),
  ...ADD('mk_brands', [T('expires_on'), N('file_id'), T('reminded_at')]),
  ...ADD('mk_requests', [T('widened_at'), N('repeat_of')]),
  ...ADD('mk_invites', [N('reminders')]),
  ...ADD('mk_orders', [T('placed_at'), `"batches" jsonb DEFAULT '[]' NOT NULL`, '"cold" jsonb', '"claim" jsonb', N('repeat_of'), `"chased" jsonb DEFAULT '{}' NOT NULL`]),
  `UPDATE "mk_orders" SET "placed_at" = "created_at" WHERE "placed_at" = '' AND "status" <> 'with_office'`,
  `CREATE TABLE IF NOT EXISTS "mk_reminders" (${ID}, ${REF('user_id', 'merchant_users')}, ${REF('order_id', 'mk_orders')}, "lasts_days" integer NOT NULL, ${W('name runs_out_on remind_on sent_at')})`,
  `CREATE INDEX IF NOT EXISTS "mk_reminders_user" ON "mk_reminders" ("user_id")`,
  `CREATE TABLE IF NOT EXISTS "mk_files" (${ID}, "kind" text NOT NULL, "ref_id" integer NOT NULL, "by" text NOT NULL, ${W('label file_name mime_type created_at')})`,
  `CREATE INDEX IF NOT EXISTS "mk_files_ref" ON "mk_files" ("kind", "ref_id")`,
  `CREATE TABLE IF NOT EXISTS "mk_blobs" (${ID}, ${REF('file_id', 'mk_files')}, "content" text NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS "mk_blobs_file" ON "mk_blobs" ("file_id")`,
];

/**
 * AI Studio gives the app a database user that may not create tables. When the app is published, AI Studio brings the
 * live database in line with schema.ts by itself. The preview has its own database and gets no such step, so there the
 * tables are made with the admin user, if AI Studio offers one, and the app's own user is given access to them.
 */
async function changeTables(work: (on: typeof db) => Promise<void>): Promise<void> {
  const { SQL_ADMIN_USER: user, SQL_ADMIN_PASSWORD: password, SQL_USER: appUser } = process.env;
  if (process.env.NODE_ENV === 'production' || !user || !password) return work(db);
  const admin = new Pool({
    host: process.env.SQL_HOST, database: process.env.SQL_DB_NAME, user, password, max: 1, connectionTimeoutMillis: 15000,
  });
  try {
    const on = drizzle(admin, { schema });
    await work(on);
    if (appUser && appUser !== user) {
      await on.execute(sql`grant select, insert, update, delete on all tables in schema public to ${sql.identifier(appUser)}`);
      await on.execute(sql`grant usage, select on all sequences in schema public to ${sql.identifier(appUser)}`);
    }
  } finally {
    await admin.end();
  }
}

async function runOnce(marker: string, statements: string[]) {
  const ready = async (tx: Pick<typeof db, 'execute'>) =>
    (await tx.execute<{ ready: boolean }>(sql`select to_regclass(${`public.${marker}`}) is not null as ready`)).rows[0]?.ready;
  if (await ready(db)) return;
  await changeTables((on) => on.transaction(async (tx) => {
    // One server instance changes the database while any others wait.
    await tx.execute(sql`select pg_advisory_xact_lock(726001)`);
    if (await ready(tx)) return;
    for (const statement of statements) await tx.execute(sql.raw(statement));
  }));
}

/** Version 4.4: approvals for controlled material, and requests held for a check. */
const V44 = [
  `CREATE TABLE IF NOT EXISTS "mk_approvals" (${ID}, "holder" text NOT NULL, "holder_id" integer NOT NULL, "kind" text NOT NULL, "status" text NOT NULL, ${N('file_id')},
    ${W('person role authority reference expires_on note checked_on reminded_at created_at')})`,
  `CREATE INDEX IF NOT EXISTS "mk_approvals_holder" ON "mk_approvals" ("holder", "holder_id")`,
  ...ADD('mk_requests', [T('held_reason')]),
];

export async function ensureWeeklyPoolTables(): Promise<void> {
  await runOnce('weekly_pool_events', STATEMENTS);
  await runOnce('order_issues', V3);
  await runOnce('mk_orders', V4);
  await runOnce('mk_shelf', V41);
  await runOnce('mk_blobs', V42);
  await runOnce('mk_approvals', V44);
  await db.execute(sql`insert into pooling_settings (id) values (1) on conflict do nothing`);
}
