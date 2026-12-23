import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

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

