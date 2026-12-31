import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Condition, Contact, Currency, DistributorStatus, InviteStatus, OrderStatus, Quote, RequestItem } from '../lib/market.ts';
import type { Approval } from '../lib/controlled.ts';
import type { Batch, Claim, ColdRecord, Promised, StoredFile } from '../lib/trust.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull().default('Staff Operator'),
  role: text('role').notNull().default('staff'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminCredentials = pgTable('admin_credentials', {
  id: serial('id').primaryKey(),
  salt: text('salt').notNull(),
  hash: text('hash').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const batches = pgTable('batches', {
  id: serial('id').primaryKey(),
  batchRef: text('batch_ref').notNull().unique(),
  supplier: text('supplier').notNull(),
  shipFromRegion: text('ship_from_region').notNull(),
  temperatureRegime: text('temperature_regime').notNull(),
  destinationCity: text('destination_city').notNull(),
  hazardClass: text('hazard_class').notNull().default('standard'),
  state: text('state').notNull().default('awaiting_funds'),
  departureDate: text('departure_date').notNull(),
  carrier: text('carrier').notNull().default('DHL'),
  masterAwb: text('master_awb').notNull().default(''),
  estimatedChargeableWtKg: doublePrecision('estimated_chargeable_wt_kg').notNull().default(0),
  actualBilledChargeableWtKg: doublePrecision('actual_billed_chargeable_wt_kg'),
  freightEstimateUsd: doublePrecision('freight_estimate_usd').notNull().default(0),
  actualAirFreightUsd: doublePrecision('actual_air_freight_usd'),
  customsEntryFeeUsd: doublePrecision('customs_entry_fee_usd').notNull().default(45),
  clearingAgentFeeUsd: doublePrecision('clearing_agent_fee_usd').notNull().default(55),
  perLineCustomsUsd: doublePrecision('per_line_customs_usd').notNull().default(5),
  consolidatorHandlingUsd: doublePrecision('consolidator_handling_usd').notNull().default(20),
  serviceFeePerParticipantUsd: doublePrecision('service_fee_per_participant_usd')
    .notNull()
    .default(15),
  customsEntryNumber: text('customs_entry_number').notNull().default(''),
  customsEntryFiledAt: text('customs_entry_filed_at').notNull().default(''),
  customsDocsSubmittedJson: text('customs_docs_submitted_json').notNull().default('[]'),
  customsPendingAction: text('customs_pending_action').notNull().default(''),
  expectedReleaseText: text('expected_release_text').notNull().default(''),
  customsHoldThresholdDays: integer('customs_hold_threshold_days').notNull().default(5),
  freightVarianceBandPct: doublePrecision('freight_variance_band_pct').notNull().default(15),
  isDemo: boolean('is_demo').notNull().default(false),
  stageEnteredAt: timestamp('stage_entered_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const batchParticipants = pgTable('batch_participants', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  participantRef: text('participant_ref').notNull(),
  name: text('name').notNull(),
  institution: text('institution').notNull(),
  email: text('email').notNull().default(''),
  whatsapp: text('whatsapp').notNull(),
  trackingToken: text('tracking_token').notNull().unique(),
  chargeableWtKg: doublePrecision('chargeable_wt_kg').notNull().default(0),
  lineCount: integer('line_count').notNull().default(0),
  allocationComponentsJson: text('allocation_components_json').notNull().default('{}'),
  totalOwedUsd: doublePrecision('total_owed_usd').notNull().default(0),
  collectedUsd: doublePrecision('collected_usd').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const inboundParcels = pgTable('inbound_parcels', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  participantId: integer('participant_id')
    .references(() => batchParticipants.id, { onDelete: 'cascade' })
    .notNull(),
  lineRef: text('line_ref').notNull(),
  supplier: text('supplier').notNull(),
  supplierSku: text('supplier_sku').notNull().default(''),
  description: text('description').notNull(),
  productCategory: text('product_category').notNull(),
  quantity: integer('quantity').notNull().default(1),
  unitPriceUsd: doublePrecision('unit_price_usd'),
  temperatureRegime: text('temperature_regime').notNull(),
  estWeightG: integer('est_weight_g').notNull().default(100),
  estDimsCmJson: text('est_dims_cm_json').notNull().default('{"l":15,"w":10,"h":5}'),
  actualWeightG: integer('actual_weight_g'),
  subState: text('sub_state').notNull().default('expected'),
  carrierTrackingNumber: text('carrier_tracking_number').notNull().default(''),
  expectedNotes: text('expected_notes').notNull().default(''),
  receivedNotes: text('received_notes').notNull().default(''),
  receivedAt: timestamp('received_at'),
  checkedAt: timestamp('checked_at'),
  packedAt: timestamp('packed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const stateTransitions = pgTable('state_transitions', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  fromState: text('from_state').notNull(),
  toState: text('to_state').notNull(),
  actor: text('actor').notNull(),
  note: text('note').notNull().default(''),
  notificationFired: boolean('notification_fired').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const fulfilmentExceptions = pgTable('fulfilment_exceptions', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(),
  state: text('state').notNull().default('open'),
  affectedLineIdsJson: text('affected_line_ids_json').notNull().default('[]'),
  affectedParticipantIdsJson: text('affected_participant_ids_json').notNull().default('[]'),
  openedBy: text('opened_by').notNull().default('system'),
  openedAt: timestamp('opened_at').defaultNow().notNull(),
  resolutionType: text('resolution_type'),
  financialImpactUsd: doublePrecision('financial_impact_usd').notNull().default(0),
  resolutionNote: text('resolution_note').notNull().default(''),
  resolvedAt: timestamp('resolved_at'),
  metadataJson: text('metadata_json').notNull().default('{}'),
  plainLanguageSummary: text('plain_language_summary').notNull().default(''),
  lastEscalatedAt: timestamp('last_escalated_at'),
});

export const participantCredits = pgTable('participant_credits', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  participantId: integer('participant_id')
    .references(() => batchParticipants.id, { onDelete: 'cascade' })
    .notNull(),
  exceptionId: integer('exception_id').references(() => fulfilmentExceptions.id, {
    onDelete: 'set null',
  }),
  amountUsd: doublePrecision('amount_usd').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('available'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const temperatureLogs = pgTable('temperature_logs', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  recordedAt: timestamp('recorded_at').notNull(),
  tempC: doublePrecision('temp_c').notNull(),
  sensorId: text('sensor_id').notNull().default('LOG-EBB-01'),
  isExcursion: boolean('is_excursion').notNull().default(false),
});

export const notificationLogs = pgTable('notification_logs', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  participantId: integer('participant_id')
    .references(() => batchParticipants.id, { onDelete: 'cascade' })
    .notNull(),
  exceptionId: integer('exception_id').references(() => fulfilmentExceptions.id, {
    onDelete: 'set null',
  }),
  eventKey: text('event_key').notNull(),
  channel: text('channel').notNull(),
  recipient: text('recipient').notNull(),
  messageBody: text('message_body').notNull(),
  deliveryStatus: text('delivery_status').notNull(),
  providerMessageId: text('provider_message_id').notNull().default(''),
  digestGroupId: text('digest_group_id').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const batchDocuments = pgTable('batch_documents', {
  id: serial('id').primaryKey(),
  batchId: integer('batch_id')
    .references(() => batches.id, { onDelete: 'cascade' })
    .notNull(),
  participantId: integer('participant_id').references(() => batchParticipants.id, {
    onDelete: 'cascade',
  }),
  docType: text('doc_type').notNull(),
  title: text('title').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull().default('application/pdf'),
  storageKey: text('storage_key').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  immutablePayloadJson: text('immutable_payload_json').notNull().default('{}'),
  retentionUntil: timestamp('retention_until').notNull(),
  uploadedBy: text('uploaded_by').notNull().default('system'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const backgroundJobs = pgTable('background_jobs', {
  id: serial('id').primaryKey(),
  jobType: text('job_type').notNull(),
  status: text('status').notNull().default('completed'),
  summaryJson: text('summary_json').notNull().default('{}'),
  runAt: timestamp('run_at').defaultNow().notNull(),
});

export const intakeRequests = pgTable('intake_requests', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().default(''),
  whatsapp: text('whatsapp').notNull(),
  institution: text('institution').notNull(),
  deliveryCity: text('delivery_city').notNull(),
  neededByDate: text('needed_by_date').notNull().default(''),
  flexibleCheapest: boolean('flexible_cheapest').notNull().default(true),
  rawText: text('raw_text').notNull().default(''),
  status: text('status').notNull().default('pending_review'), // pending_review | approved | rejected | batched
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const intakeLineItems = pgTable('intake_line_items', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id')
    .references(() => intakeRequests.id, { onDelete: 'cascade' })
    .notNull(),
  supplier: text('supplier').notNull(),
  supplierSku: text('supplier_sku').notNull().default(''),
  description: text('description').notNull(),
  productCategory: text('product_category').notNull().default('other'),
  quantity: integer('quantity').notNull().default(1),
  unitPriceUsd: doublePrecision('unit_price_usd'),
  temperatureRegime: text('temperature_regime').notNull().default('unknown'),
  hazardClass: text('hazard_class').notNull().default('standard'),
  estWeightG: integer('est_weight_g').notNull().default(100),
  estDimsCmJson: text('est_dims_cm_json').notNull().default('{"l":15,"w":10,"h":5}'),
  estVendorLeadTimeDays: integer('est_vendor_lead_time_days').notNull().default(5),
  permitLikely: boolean('permit_likely').notNull().default(false),
  confidence: doublePrecision('confidence').notNull().default(0.8),
  ambiguitiesJson: text('ambiguities_json').notNull().default('[]'),
  approved: boolean('approved').notNull().default(false),
  sealedBatchId: integer('sealed_batch_id').references(() => batches.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ============================================================================
// POOLEDPAY ARCHITECTURE TABLES (Auth, Suppliers, Catalog, Pools, Risk ML)
// ============================================================================

export const merchantUsers = pgTable('merchant_users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordSalt: text('password_salt').notNull(),
  passwordHash: text('password_hash').notNull(),
  fullName: text('full_name').notNull(),
  businessName: text('business_name').notNull(),
  institutionType: text('institution_type').notNull().default('research_lab'),
  phone: text('phone').notNull().default(''),
  role: text('role').notNull().default('merchant'), // merchant | buyer | admin
  tin: text('tin').notNull().default(''),
  withholdingExempt: boolean('withholding_exempt').notNull().default(false),
  deliveryCity: text('delivery_city').notNull().default(''),
  maxFreightUsd: doublePrecision('max_freight_usd'),
  /** When the lab proved it can read its email or phone, or staff confirmed it by calling. */
  contactVerifiedAt: timestamp('contact_verified_at', { withTimezone: true }),
  acceptedTermsAt: timestamp('accepted_terms_at', { withTimezone: true }),
  /** Raised when the password changes, which signs out every older session. */
  sessionVersion: integer('session_version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const suppliers = pgTable('suppliers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  region: text('region').notNull().default('US'),
  category: text('category').notNull().default('Reagents'),
  leadTimeDays: integer('lead_time_days').notNull().default(7),
  reliabilityScore: doublePrecision('reliability_score').notNull().default(95),
  minOrderUsd: doublePrecision('min_order_usd').notNull().default(250),
  contactEmail: text('contact_email').notNull().default(''),
  contactPhone: text('contact_phone').notNull().default(''),
  verified: boolean('verified').notNull().default(true),
  description: text('description').notNull().default(''),
  isDemo: boolean('is_demo').notNull().default(false),
  /** False while a supplier is only a lab's suggestion. Hidden from other labs until staff approve. */
  approved: boolean('approved').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const catalogProducts = pgTable('catalog_products', {
  id: serial('id').primaryKey(),
  supplierId: integer('supplier_id')
    .references(() => suppliers.id, { onDelete: 'cascade' })
    .notNull(),
  sku: text('sku').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull().default('Reagents'),
  description: text('description').notNull().default(''),
  temperatureRegime: text('temperature_regime').notNull().default('ambient'),
  unitPriceUsd: doublePrecision('unit_price_usd').notNull(),
  bulkPriceUsd: doublePrecision('bulk_price_usd').notNull(),
  minPoolQty: integer('min_pool_qty').notNull().default(10),
  unitLabel: text('unit_label').notNull().default('unit'),
  inStock: boolean('in_stock').notNull().default(true),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const buyingPools = pgTable('buying_pools', {
  id: serial('id').primaryKey(),
  poolCode: text('pool_code').notNull().unique(),
  productId: integer('product_id')
    .references(() => catalogProducts.id, { onDelete: 'cascade' })
    .notNull(),
  createdByUserId: integer('created_by_user_id').references(() => merchantUsers.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  targetQty: integer('target_qty').notNull(),
  currentQty: integer('current_qty').notNull().default(0),
  unitPriceUsd: doublePrecision('unit_price_usd').notNull(),
  bulkPriceUsd: doublePrecision('bulk_price_usd').notNull(),
  targetAmountUsd: doublePrecision('target_amount_usd').notNull(),
  fundedAmountUsd: doublePrecision('funded_amount_usd').notNull().default(0),
  deadlineDate: text('deadline_date').notNull(),
  status: text('status').notNull().default('open'), // open | funded | locked | fulfilled
  notes: text('notes').notNull().default(''),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const poolMembers = pgTable('pool_members', {
  id: serial('id').primaryKey(),
  poolId: integer('pool_id')
    .references(() => buyingPools.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => merchantUsers.id, { onDelete: 'cascade' })
    .notNull(),
  qtyCommitted: integer('qty_committed').notNull(),
  amountCommittedUsd: doublePrecision('amount_committed_usd').notNull(),
  paymentStatus: text('payment_status').notNull().default('pledged'), // pledged | paid
  joinedAt: timestamp('joined_at').defaultNow().notNull(),
});

export const riskAssessments = pgTable('risk_assessments', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => merchantUsers.id, { onDelete: 'cascade' })
    .notNull(),
  businessName: text('business_name').notNull(),
  monthlyRevenueUsd: doublePrecision('monthly_revenue_usd').notNull(),
  monthlyExpensesUsd: doublePrecision('monthly_expenses_usd').notNull(),
  currentCashBalanceUsd: doublePrecision('current_cash_balance_usd').notNull(),
  requestedPoolAmountUsd: doublePrecision('requested_pool_amount_usd').notNull(),
  existingDebtUsd: doublePrecision('existing_debt_usd').notNull().default(0),
  monthsInOperation: integer('months_in_operation').notNull().default(12),
  pastOrdersCompleted: integer('past_orders_completed').notNull().default(0),
  pastLatePayments: integer('past_late_payments').notNull().default(0),
  paymentChannel: text('payment_channel').notNull().default('bank_transfer'),
  riskScore: integer('risk_score').notNull(), // 0–100 (higher = higher risk)
  riskTier: text('risk_tier').notNull(), // low | moderate | elevated | high
  defaultProbabilityPct: doublePrecision('default_probability_pct').notNull(),
  cashflowRunwayMonths: doublePrecision('cashflow_runway_months').notNull(),
  netCashflowUsd: doublePrecision('net_cashflow_usd').notNull(),
  debtToIncomeRatio: doublePrecision('debt_to_income_ratio').notNull(),
  recommendedMaxLimitUsd: doublePrecision('recommended_max_limit_usd').notNull(),
  recommendedTerms: text('recommended_terms').notNull(),
  summary: text('summary').notNull(),
  factorsJson: text('factors_json').notNull().default('[]'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});


// ============================================================================
// WEEKLY SUPPLIER POOLS (one open pool per supplier, closing on schedule)
// Keep in step with src/db/ensureWeeklyPoolTables.ts, which creates these tables.
// ============================================================================

const moment = (name: string) => timestamp(name, { withTimezone: true });

export const poolingSettings = pgTable('pooling_settings', {
  id: integer('id').primaryKey(),
  cycleDays: integer('cycle_days').notNull().default(7),
  shareBy: text('share_by').notNull().default('packed'), // item | packed
  configJson: text('config_json').notNull().default('{}'), // src/lib/business.ts
});

/** A supplier name that an admin merged into another supplier. */
export const supplierAliases = pgTable('supplier_aliases', {
  aliasKey: text('alias_key').primaryKey(),
  supplierId: integer('supplier_id')
    .references(() => suppliers.id, { onDelete: 'cascade' })
    .notNull(),
});

export const weeklyPools = pgTable(
  'weekly_pools',
  {
    id: serial('id').primaryKey(),
    poolCode: text('pool_code').notNull().unique(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id, { onDelete: 'restrict' })
      .notNull(),
    stage: text('stage').notNull().default('open'),
    opensAt: moment('opens_at').notNull(),
    closesAt: moment('closes_at').notNull(),
    closedAt: moment('closed_at'),
    shareBy: text('share_by').notNull().default('packed'),
    freightQuoteUsd: doublePrecision('freight_quote_usd'),
    supplierOrderRef: text('supplier_order_ref').notNull().default(''),
    paymentInstructions: text('payment_instructions').notNull().default(''), // no longer used
    localCostUsd: doublePrecision('local_cost_usd'),
    stockConfirmed: boolean('stock_confirmed').notNull().default(false),
    readyDate: text('ready_date').notNull().default(''),
    paymentDueAt: moment('payment_due_at'),
    clearingJson: text('clearing_json').notNull().default('[]'),
    carrier: text('carrier').notNull().default(''),
    trackingNumber: text('tracking_number').notNull().default(''),
    createdAt: moment('created_at').defaultNow().notNull(),
    updatedAt: moment('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('weekly_pools_one_open_per_supplier')
      .on(t.supplierId)
      .where(sql`stage = 'open'`),
  ]
);

export const weeklyPoolMembers = pgTable(
  'weekly_pool_members',
  {
    id: serial('id').primaryKey(),
    poolId: integer('pool_id')
      .references(() => weeklyPools.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => merchantUsers.id, { onDelete: 'set null' }),
    contactKey: text('contact_key').notNull(),
    name: text('name').notNull(),
    institution: text('institution').notNull(),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    deliveryCity: text('delivery_city').notNull().default(''),
    tin: text('tin').notNull().default(''),
    withholdingExempt: boolean('withholding_exempt').notNull().default(false),
    maxFreightUsd: doublePrecision('max_freight_usd'),
    contactVerified: boolean('contact_verified').notNull().default(false),
    quoteJson: text('quote_json'),
    createdAt: moment('created_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('weekly_pool_members_contact').on(t.poolId, t.contactKey)]
);

export const weeklyPoolItems = pgTable(
  'weekly_pool_items',
  {
    id: serial('id').primaryKey(),
    poolId: integer('pool_id')
      .references(() => weeklyPools.id, { onDelete: 'cascade' })
      .notNull(),
    memberId: integer('member_id')
      .references(() => weeklyPoolMembers.id, { onDelete: 'cascade' })
      .notNull(),
    productName: text('product_name').notNull(),
    sku: text('sku').notNull().default(''),
    quantity: integer('quantity').notNull(),
    unitPriceUsd: doublePrecision('unit_price_usd'),
    unitWeightG: integer('unit_weight_g').notNull(),
    weightEstimated: boolean('weight_estimated').notNull().default(false),
    dimsJson: text('dims_json'),
    temperature: text('temperature').notNull(),
    hazard: text('hazard').notNull(),
    needsReview: boolean('needs_review').notNull().default(false),
    reviewReasonsJson: text('review_reasons_json').notNull().default('[]'),
    reasonsJson: text('reasons_json').notNull().default('[]'),
    careJson: text('care_json').notNull().default('[]'),
    packageKey: text('package_key').notNull().default(''),
    note: text('note').notNull().default(''),
    priceConfirmed: boolean('price_confirmed').notNull().default(false),
    endUse: text('end_use').notNull().default('unknown'),
    hsCode: text('hs_code').notNull().default(''),
    dutyPct: doublePrecision('duty_pct').notNull().default(0),
    vatExempt: boolean('vat_exempt').notNull().default(false),
    levyExempt: boolean('levy_exempt').notNull().default(false),
    taxConfirmed: boolean('tax_confirmed').notNull().default(false),
    permitsJson: text('permits_json').notNull().default('{}'),
    status: text('status').notNull().default('active'), // active | removed
    intakeLineItemId: integer('intake_line_item_id').references(() => intakeLineItems.id, {
      onDelete: 'set null',
    }),
    createdAt: moment('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('weekly_pool_items_pool').on(t.poolId),
    uniqueIndex('weekly_pool_items_intake_line').on(t.intakeLineItemId),
  ]
);

/** Proof that a member paid the supplier. The file lives in the database so restarts keep it. */
export const weeklyPoolReceipts = pgTable(
  'weekly_pool_receipts',
  {
    id: serial('id').primaryKey(),
    poolId: integer('pool_id')
      .references(() => weeklyPools.id, { onDelete: 'cascade' })
      .notNull(),
    memberId: integer('member_id')
      .references(() => weeklyPoolMembers.id, { onDelete: 'cascade' })
      .notNull(),
    amountUsd: doublePrecision('amount_usd').notNull(),
    reference: text('reference').notNull().default(''),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    contentBase64: text('content_base64').notNull(),
    status: text('status').notNull().default('submitted'), // submitted | verified | rejected
    adminNote: text('admin_note').notNull().default(''),
    createdAt: moment('created_at').defaultNow().notNull(),
  },
  (t) => [index('weekly_pool_receipts_pool').on(t.poolId)]
);

export const weeklyPoolEvents = pgTable(
  'weekly_pool_events',
  {
    id: serial('id').primaryKey(),
    poolId: integer('pool_id')
      .references(() => weeklyPools.id, { onDelete: 'cascade' })
      .notNull(),
    kind: text('kind').notNull(), // order | packing | stage | payment | message
    message: text('message').notNull(),
    createdAt: moment('created_at').defaultNow().notNull(),
  },
  (t) => [index('weekly_pool_events_pool').on(t.poolId)]
);

/** A problem with a delivery, or money to return. */
export const orderIssues = pgTable('order_issues', {
  id: serial('id').primaryKey(),
  poolId: integer('pool_id').references(() => weeklyPools.id, { onDelete: 'cascade' }).notNull(),
  memberId: integer('member_id').references(() => weeklyPoolMembers.id, { onDelete: 'cascade' }).notNull(),
  kind: text('kind').notNull(), // missing | damaged | warm | wrong | other | refund
  details: text('details').notNull().default(''),
  status: text('status').notNull().default('open'), // open | resolved
  resolution: text('resolution').notNull().default(''),
  refundUsd: doublePrecision('refund_usd').notNull().default(0),
  createdAt: moment('created_at').defaultNow().notNull(),
});

/** A private link for one supplier to answer one order. Only the hash of the link is kept. */
export const supplierLinks = pgTable('supplier_links', {
  id: serial('id').primaryKey(),
  poolId: integer('pool_id').references(() => weeklyPools.id, { onDelete: 'cascade' }).notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: moment('expires_at').notNull(),
  replyJson: text('reply_json'),
  repliedAt: moment('replied_at'),
  createdAt: moment('created_at').defaultNow().notNull(),
});

// ============================================================================
// STAFF, SECURITY AND PAYMENT DETAILS
// ============================================================================

export const staffUsers = pgTable('staff_users', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordSalt: text('password_salt').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('staff'), // owner | staff
  totpSecret: text('totp_secret').notNull().default(''),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: moment('created_at').defaultNow().notNull(),
});

export const staffSessions = pgTable('staff_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  staffId: integer('staff_id').references(() => staffUsers.id, { onDelete: 'cascade' }).notNull(),
  expiresAt: moment('expires_at').notNull(),
});

export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  staffName: text('staff_name').notNull(),
  action: text('action').notNull(),
  detail: text('detail').notNull().default(''),
  createdAt: moment('created_at').defaultNow().notNull(),
});

/** Bank details labs are asked to pay. A change is only used after a second person approves it. */
export const paymentAccounts = pgTable('payment_accounts', {
  id: serial('id').primaryKey(),
  payee: text('payee').notNull(), // importer | helixpool | supplier:<id>
  details: text('details').notNull(),
  status: text('status').notNull().default('pending'), // pending | approved | retired
  createdBy: integer('created_by').references(() => staffUsers.id, { onDelete: 'set null' }),
  createdByName: text('created_by_name').notNull(),
  approvedByName: text('approved_by_name').notNull().default(''),
  createdAt: moment('created_at').defaultNow().notNull(),
});

export const userCodes = pgTable('user_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => merchantUsers.id, { onDelete: 'cascade' }).notNull(),
  kind: text('kind').notNull(), // verify | reset
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: moment('expires_at').notNull(),
});

export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  resetAt: moment('reset_at').notNull(),
});

export const appSecrets = pgTable('app_secrets', { name: text('name').primaryKey(), value: text('value').notNull() });

// ============================================================================
// QUOTES: one list from a lab, many distributors, comparable answers.
// Shapes are in src/lib/market.ts. Dates people type stay as text, YYYY-MM-DD.
// ============================================================================
const words = (name: string) => text(name).notNull().default('');

export const mkDistributors = pgTable('mk_distributors', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(), city: words('city'), countries: jsonb('countries').$type<string[]>().notNull(), contactName: words('contact_name'),
  email: words('email'), phone: words('phone'), website: words('website'), about: words('about'), generalSupplies: boolean('general_supplies').notNull().default(false),
  status: text('status').$type<DistributorStatus>().notNull(), agreedOn: words('agreed_on'), planFeeUsd: doublePrecision('plan_fee_usd').notNull().default(0), planUntil: words('plan_until'),
  notes: words('notes'), accessVersion: integer('access_version').notNull().default(1), createdAt: words('created_at'), promise: jsonb('promise').$type<Promised | null>(),
});
export const mkBrands = pgTable('mk_brands', {
  id: serial('id').primaryKey(), distributorId: integer('distributor_id').references(() => mkDistributors.id, { onDelete: 'cascade' }).notNull(),
  brand: text('brand').notNull(), brandKey: text('brand_key').notNull(), proof: words('proof'), checkedOn: words('checked_on'),
  expiresOn: words('expires_on'), fileId: integer('file_id').notNull().default(0), remindedAt: words('reminded_at'),
});
export const mkPrices = pgTable('mk_prices', {
  id: serial('id').primaryKey(), distributorId: integer('distributor_id').references(() => mkDistributors.id, { onDelete: 'cascade' }).notNull(),
  brand: words('brand'), brandKey: words('brand_key'), productName: text('product_name').notNull(), sku: words('sku'), skuKey: words('sku_key'), packSize: words('pack_size'),
  price: doublePrecision('price').notNull(), currency: text('currency').$type<Currency>().notNull(), temperature: words('temperature'), search: words('search'), listedOn: words('listed_on'),
}, (t) => [index('mk_prices_sku').on(t.skuKey), index('mk_prices_distributor').on(t.distributorId)]);
export const mkRequests = pgTable('mk_requests', {
  id: serial('id').primaryKey(), code: words('code'), userId: integer('user_id').references(() => merchantUsers.id, { onDelete: 'cascade' }).notNull(),
  status: text('status').$type<'open' | 'closed'>().notNull(), contact: jsonb('contact').$type<Contact>().notNull(), country: text('country').notNull(), city: words('city'),
  neededBy: words('needed_by'), replyBy: words('reply_by'), note: words('note'), items: jsonb('items').$type<RequestItem[]>().notNull(),
  allowMore: boolean('allow_more').notNull().default(false), publicBuyer: boolean('public_buyer').notNull().default(false), createdAt: words('created_at'),
  widenedAt: words('widened_at'), repeatOf: integer('repeat_of').notNull().default(0), heldReason: words('held_reason'),
}, (t) => [index('mk_requests_user').on(t.userId)]);
export const mkInvites = pgTable('mk_invites', {
  id: serial('id').primaryKey(), requestId: integer('request_id').references(() => mkRequests.id, { onDelete: 'cascade' }).notNull(),
  distributorId: integer('distributor_id').notNull().default(0), sellerName: text('seller_name').notNull(), sellerEmail: words('seller_email'), itemIds: jsonb('item_ids').$type<number[]>().notNull(),
  status: text('status').$type<InviteStatus>().notNull(), channel: words('channel'), linkVersion: integer('link_version').notNull().default(1), sentAt: words('sent_at'), viewedAt: words('viewed_at'),
  repliedAt: words('replied_at'), remindedAt: words('reminded_at'), declineReason: words('decline_reason'), referral: words('referral'), quote: jsonb('quote').$type<Quote | null>(),
  history: jsonb('history').$type<Quote[]>().notNull(), createdAt: words('created_at'), reminders: integer('reminders').notNull().default(0),
}, (t) => [index('mk_invites_request').on(t.requestId), index('mk_invites_distributor').on(t.distributorId)]);
/** Items staff added to the marketplace, or built-in ones they hid. */
export const mkShelf = pgTable('mk_shelf', {
  id: serial('id').primaryKey(), hides: words('hides'), itemGroup: words('item_group'), name: words('name'), packs: jsonb('packs').$type<string[]>().notNull(), makers: jsonb('makers').$type<string[]>().notNull(),
  temperature: words('temperature'), use: words('use'),
});
export const mkOrders = pgTable('mk_orders', {
  id: serial('id').primaryKey(), code: words('code'), requestId: integer('request_id').references(() => mkRequests.id, { onDelete: 'cascade' }).notNull(),
  inviteId: integer('invite_id').references(() => mkInvites.id, { onDelete: 'cascade' }).notNull(), userId: integer('user_id').notNull(), distributorId: integer('distributor_id').notNull().default(0),
  sellerName: text('seller_name').notNull(), status: text('status').$type<OrderStatus>().notNull(), itemIds: jsonb('item_ids').$type<number[]>().notNull(), quote: jsonb('quote').$type<Quote>().notNull(),
  poNumber: words('po_number'), promisedOn: words('promised_on'), tracking: words('tracking'), lots: words('lots'), deliveredOn: words('delivered_on'), condition: text('condition').$type<Condition | ''>().notNull().default(''),
  problem: words('problem'), problemReply: words('problem_reply'), problemSettled: boolean('problem_settled').notNull().default(false), remindedAt: words('reminded_at'), createdAt: words('created_at'),
  events: jsonb('events').$type<Array<{ at: string; text: string }>>().notNull(), placedAt: words('placed_at'), batches: jsonb('batches').$type<Batch[]>().notNull().default([]),
  cold: jsonb('cold').$type<ColdRecord | null>(), claim: jsonb('claim').$type<Claim | null>(), repeatOf: integer('repeat_of').notNull().default(0), chased: jsonb('chased').$type<Record<string, string>>().notNull().default({}),
}, (t) => [index('mk_orders_request').on(t.requestId), index('mk_orders_distributor').on(t.distributorId)]);
/** Letters, temperature records and photos. The content is kept apart, so lists stay fast. */
export const mkFiles = pgTable('mk_files', {
  id: serial('id').primaryKey(), kind: text('kind').$type<StoredFile['kind']>().notNull(), refId: integer('ref_id').notNull(), label: words('label'), by: text('by').$type<StoredFile['by']>().notNull(),
  fileName: words('file_name'), mimeType: words('mime_type'), createdAt: words('created_at'),
}, (t) => [index('mk_files_ref').on(t.kind, t.refId)]);
export const mkBlobs = pgTable('mk_blobs', {
  id: serial('id').primaryKey(), fileId: integer('file_id').references(() => mkFiles.id, { onDelete: 'cascade' }).notNull(), content: text('content').notNull(),
}, (t) => [index('mk_blobs_file').on(t.fileId)]);
/** Approvals an institution or a seller holds for controlled material, as our staff recorded them. */
export const mkApprovals = pgTable('mk_approvals', {
  id: serial('id').primaryKey(), holder: text('holder').$type<Approval['holder']>().notNull(), holderId: integer('holder_id').notNull(), kind: text('kind').$type<Approval['kind']>().notNull(),
  person: words('person'), role: words('role'), authority: words('authority'), reference: words('reference'), expiresOn: words('expires_on'), fileId: integer('file_id').notNull().default(0),
  status: text('status').$type<Approval['status']>().notNull(), note: words('note'), checkedOn: words('checked_on'), remindedAt: words('reminded_at'), createdAt: words('created_at'),
}, (t) => [index('mk_approvals_holder').on(t.holder, t.holderId)]);
/** When a lab wants to hear that a routine order runs out. */
export const mkReminders = pgTable('mk_reminders', {
  id: serial('id').primaryKey(), userId: integer('user_id').references(() => merchantUsers.id, { onDelete: 'cascade' }).notNull(), orderId: integer('order_id').references(() => mkOrders.id, { onDelete: 'cascade' }).notNull(),
  name: words('name'), lastsDays: integer('lasts_days').notNull(), runsOutOn: words('runs_out_on'), remindOn: words('remind_on'), sentAt: words('sent_at'),
}, (t) => [index('mk_reminders_user').on(t.userId)]);
