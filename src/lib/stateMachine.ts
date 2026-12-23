export const BATCH_STATES = [
  'awaiting_funds',
  'funds_cleared',
  'orders_placed',
  'awaiting_inbound',
  'consolidated',
  'dispatched',
  'in_transit',
  'landed',
  'entry_filed',
  'in_clearance',
  'released',
  'splitting',
  'out_for_delivery',
  'delivered',
  'closed',
] as const;

export type BatchState = (typeof BATCH_STATES)[number];

export const INBOUND_PARCEL_STATES = [
  'expected',
  'shipped_by_supplier',
  'received_at_consolidator',
  'checked',
  'packed',
] as const;

export type InboundParcelState = (typeof INBOUND_PARCEL_STATES)[number];

export const EXCEPTION_TYPES = [
  'LATE_SUPPLIER_ITEM',
  'SHORT_SHIPMENT',
  'WRONG_ITEM',
  'CUSTOMS_HOLD',
  'DAMAGE_CLAIM',
  'TEMPERATURE_EXCURSION',
  'FREIGHT_VARIANCE',
] as const;

export type ExceptionType = (typeof EXCEPTION_TYPES)[number];

export const EXCEPTION_STATES = ['open', 'investigating', 'resolved'] as const;
export type ExceptionState = (typeof EXCEPTION_STATES)[number];

/**
 * Declares which participant notification event key fires upon entering each state.
 * null means silent transition (avoiding alert fatigue).
 */
export const STATE_ENTRY_NOTIFICATIONS: Record<BatchState, string | null> = {
  awaiting_funds: 'state_awaiting_funds',
  funds_cleared: 'state_funds_cleared',
  orders_placed: 'state_orders_placed',
  awaiting_inbound: null,
  consolidated: 'state_consolidated',
  dispatched: 'state_dispatched',
  in_transit: null,
  landed: 'state_landed',
  entry_filed: 'state_entry_filed',
  in_clearance: 'state_in_clearance',
  released: 'state_released',
  splitting: null,
  out_for_delivery: 'state_out_for_delivery',
  delivered: 'state_delivered',
  closed: 'state_closed',
};

export class IllegalStateTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IllegalStateTransitionError';
  }
}

export class IllegalParcelTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IllegalParcelTransitionError';
  }
}

export interface ParcelGateSnapshot {
  id: number;
  lineRef: string;
  description: string;
  subState: InboundParcelState;
}

export interface ExceptionGateSnapshot {
  id: number;
  type: ExceptionType;
  state: ExceptionState;
  resolutionType: string | null;
  affectedLineIds: number[];
}

export interface BatchTransitionContext {
  parcels: ParcelGateSnapshot[];
  exceptions: ExceptionGateSnapshot[];
}

export interface BatchTransitionRecord {
  fromState: BatchState;
  toState: BatchState;
  actor: string;
  timestampIso: string;
  note: string;
  notificationEventKey: string | null;
}

export function isValidBatchState(value: string): value is BatchState {
  return (BATCH_STATES as readonly string[]).includes(value);
}

export function isValidParcelState(value: string): value is InboundParcelState {
  return (INBOUND_PARCEL_STATES as readonly string[]).includes(value);
}

export function getNextBatchState(currentState: BatchState): BatchState | null {
  const idx = BATCH_STATES.indexOf(currentState);
  if (idx < 0 || idx >= BATCH_STATES.length - 1) return null;
  return BATCH_STATES[idx + 1];
}

export function getNextParcelState(currentState: InboundParcelState): InboundParcelState | null {
  const idx = INBOUND_PARCEL_STATES.indexOf(currentState);
  if (idx < 0 || idx >= INBOUND_PARCEL_STATES.length - 1) return null;
  return INBOUND_PARCEL_STATES[idx + 1];
}

export function assertCanTransitionBatch(
  fromState: BatchState,
  toState: BatchState,
  context: BatchTransitionContext
): void {
  const fromIdx = BATCH_STATES.indexOf(fromState);
  const toIdx = BATCH_STATES.indexOf(toState);

  if (fromIdx === -1 || toIdx === -1) {
    throw new IllegalStateTransitionError(`Unknown batch state transition: ${fromState} -> ${toState}.`);
  }

  if (toIdx !== fromIdx + 1) {
    throw new IllegalStateTransitionError(
      `Illegal batch state jump from "${fromState}" to "${toState}". Expected next state "${
        BATCH_STATES[fromIdx + 1] ?? 'none (already closed)'
      }".`
    );
  }

  if (toState === 'consolidated') {
    const blockingParcels: string[] = [];

    for (const parcel of context.parcels) {
      if (parcel.subState === 'packed') continue;

      const hasProceedWithout = context.exceptions.some(
        (ex) =>
          ex.type === 'LATE_SUPPLIER_ITEM' &&
          ex.resolutionType === 'proceed_without' &&
          ex.affectedLineIds.includes(parcel.id)
      );

      if (!hasProceedWithout) {
        blockingParcels.push(`${parcel.lineRef} (${parcel.subState})`);
      }
    }

    if (blockingParcels.length > 0) {
      throw new IllegalStateTransitionError(
        `Cannot consolidate batch: parcels not packed and not resolved with proceed_without: ${blockingParcels.join(
          ', '
        )}.`
      );
    }
  }
}

export function transitionBatchState(params: {
  fromState: BatchState;
  toState: BatchState;
  actor: string;
  note?: string;
  nowIso?: string;
  context: BatchTransitionContext;
}): BatchTransitionRecord {
  assertCanTransitionBatch(params.fromState, params.toState, params.context);

  const actor = params.actor.trim();
  if (!actor) {
    throw new IllegalStateTransitionError('Actor is required to record a state transition.');
  }

  return {
    fromState: params.fromState,
    toState: params.toState,
    actor,
    timestampIso: params.nowIso || new Date().toISOString(),
    note: (params.note || '').trim(),
    notificationEventKey: STATE_ENTRY_NOTIFICATIONS[params.toState],
  };
}

export function transitionParcelSubState(
  fromSubState: InboundParcelState,
  toSubState: InboundParcelState
): InboundParcelState {
  const fromIdx = INBOUND_PARCEL_STATES.indexOf(fromSubState);
  const toIdx = INBOUND_PARCEL_STATES.indexOf(toSubState);

  if (fromIdx === -1 || toIdx === -1 || toIdx !== fromIdx + 1) {
    throw new IllegalParcelTransitionError(
      `Illegal parcel sub-state transition from "${fromSubState}" to "${toSubState}".`
    );
  }

  return toSubState;
}

export function isParcelLateForCutoff(params: {
  departureDateIso: string; // YYYY-MM-DD
  parcelSubState: InboundParcelState;
  nowMs?: number;
}): boolean {
  const receivedOrLater: InboundParcelState[] = [
    'received_at_consolidator',
    'checked',
    'packed',
  ];
  if (receivedOrLater.includes(params.parcelSubState)) return false;

  const depMs = Date.parse(`${params.departureDateIso}T23:59:59Z`);
  if (!Number.isFinite(depMs)) return false;

  const cutoffMs = depMs - 2 * 24 * 60 * 60 * 1000;
  const now = params.nowMs ?? Date.now();
  return now >= cutoffMs;
}

export function isBatchInCustomsHold(params: {
  batchState: BatchState;
  inClearanceSinceIso: string | null;
  thresholdDays: number;
  nowMs?: number;
}): { overdue: boolean; daysInClearance: number } {
  if (params.batchState !== 'in_clearance' || !params.inClearanceSinceIso) {
    return { overdue: false, daysInClearance: 0 };
  }
  const enteredMs = Date.parse(params.inClearanceSinceIso);
  if (!Number.isFinite(enteredMs)) {
    return { overdue: false, daysInClearance: 0 };
  }
  const now = params.nowMs ?? Date.now();
  const elapsedDays = Math.max(0, (now - enteredMs) / (24 * 60 * 60 * 1000));
  return {
    overdue: elapsedDays > params.thresholdDays,
    daysInClearance: Math.floor(elapsedDays),
  };
}
