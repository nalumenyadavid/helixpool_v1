import assert from 'node:assert/strict';
import {
  assertCanTransitionBatch,
  IllegalParcelTransitionError,
  IllegalStateTransitionError,
  isBatchInCustomsHold,
  isParcelLateForCutoff,
  STATE_ENTRY_NOTIFICATIONS,
  transitionBatchState,
  transitionParcelSubState,
} from './stateMachine.ts';
import {
  buildCreditsForExceptionResolution,
  calculateFreightVariance,
  deriveAffectedParticipantIds,
  ExceptionResolutionError,
} from './creditCalculation.ts';

function runFulfilmentUnitTests(): void {
  // 1. State machine sequential progression and illegal jump blocking
  assert.throws(
    () =>
      transitionBatchState({
        fromState: 'awaiting_funds',
        toState: 'orders_placed',
        actor: 'staff@helixpool',
        context: { parcels: [], exceptions: [] },
      }),
    IllegalStateTransitionError
  );

  const t1 = transitionBatchState({
    fromState: 'awaiting_funds',
    toState: 'funds_cleared',
    actor: 'staff@helixpool',
    note: 'All PO deposits confirmed',
    context: { parcels: [], exceptions: [] },
  });
  assert.equal(t1.toState, 'funds_cleared');
  assert.equal(t1.notificationEventKey, STATE_ENTRY_NOTIFICATIONS.funds_cleared);

  // 2. Consolidation guard: cannot consolidate until every parcel is packed OR LATE_SUPPLIER_ITEM proceed_without
  assert.throws(
    () =>
      assertCanTransitionBatch('awaiting_inbound', 'consolidated', {
        parcels: [
          { id: 1, lineRef: 'L-1', description: 'Primers', subState: 'packed' },
          { id: 2, lineRef: 'L-2', description: 'Polymerase', subState: 'shipped_by_supplier' },
        ],
        exceptions: [],
      }),
    IllegalStateTransitionError
  );

  // Still blocked if resolution is hold_batch
  assert.throws(
    () =>
      assertCanTransitionBatch('awaiting_inbound', 'consolidated', {
        parcels: [
          { id: 1, lineRef: 'L-1', description: 'Primers', subState: 'packed' },
          { id: 2, lineRef: 'L-2', description: 'Polymerase', subState: 'shipped_by_supplier' },
        ],
        exceptions: [
          {
            id: 10,
            type: 'LATE_SUPPLIER_ITEM',
            state: 'resolved',
            resolutionType: 'hold_batch',
            affectedLineIds: [2],
          },
        ],
      }),
    IllegalStateTransitionError
  );

  // Allowed when parcel 2 has proceed_without
  assertCanTransitionBatch('awaiting_inbound', 'consolidated', {
    parcels: [
      { id: 1, lineRef: 'L-1', description: 'Primers', subState: 'packed' },
      { id: 2, lineRef: 'L-2', description: 'Polymerase', subState: 'shipped_by_supplier' },
    ],
    exceptions: [
      {
        id: 10,
        type: 'LATE_SUPPLIER_ITEM',
        state: 'resolved',
        resolutionType: 'proceed_without',
        affectedLineIds: [2],
      },
    ],
  });

  // 3. Parcel sub-state transitions
  assert.equal(transitionParcelSubState('expected', 'shipped_by_supplier'), 'shipped_by_supplier');
  assert.throws(
    () => transitionParcelSubState('expected', 'packed'),
    IllegalParcelTransitionError
  );

  // 4. Late supplier cutoff (departure_date - 2 days) & customs hold threshold (5 days)
  const dep = '2026-12-12';
  const oneDayBefore = Date.parse('2026-12-11T10:00:00Z');
  assert.equal(
    isParcelLateForCutoff({
      departureDateIso: dep,
      parcelSubState: 'shipped_by_supplier',
      nowMs: oneDayBefore,
    }),
    true
  );
  assert.equal(
    isParcelLateForCutoff({
      departureDateIso: dep,
      parcelSubState: 'received_at_consolidator',
      nowMs: oneDayBefore,
    }),
    false
  );

  const sixDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString();
  const hold = isBatchInCustomsHold({
    batchState: 'in_clearance',
    inClearanceSinceIso: sixDaysAgo,
    thresholdDays: 5,
  });
  assert.equal(hold.overdue, true);
  assert.equal(hold.daysInClearance, 6);

  // 5. TEMPERATURE_EXCURSION cannot be silently closed without a note
  assert.throws(
    () =>
      buildCreditsForExceptionResolution({
        type: 'TEMPERATURE_EXCURSION',
        resolutionType: 'credit',
        resolutionNote: '   ',
        financialImpactUsd: 120,
        affectedParticipantIds: [1],
      }),
    ExceptionResolutionError
  );

  const tempCredits = buildCreditsForExceptionResolution({
    type: 'TEMPERATURE_EXCURSION',
    resolutionType: 'credit',
    resolutionNote: 'Gel packs thawed for 45 min at Brussels hub; vendor verified enzyme stability.',
    financialImpactUsd: 80,
    affectedParticipantIds: [11, 12],
  });
  assert.equal(tempCredits.length, 2);
  assert.equal(tempCredits[0].amountUsd + tempCredits[1].amountUsd, 80);

  // 6. FREIGHT_VARIANCE absorbed within ±15%, proportional credit/debit beyond ±15%
  const withinBand = calculateFreightVariance({
    estimatedChargeableWtKg: 10,
    actualBilledChargeableWtKg: 11.2, // +12%
    freightEstimateUsd: 300,
    actualAirFreightUsd: 336,
    bandPct: 15,
    participants: [
      { participantId: 1, name: 'Grace', institution: 'IDI', chargeableWtKg: 4 },
      { participantId: 2, name: 'Esther', institution: 'Makerere', chargeableWtKg: 6 },
    ],
  });
  assert.equal(withinBand.exceededBand, false);
  assert.equal(withinBand.resolutionType, 'absorbed_within_band');
  assert.equal(withinBand.credits.length, 0);

  const overBand = calculateFreightVariance({
    estimatedChargeableWtKg: 10,
    actualBilledChargeableWtKg: 12.5, // +25% > 15%
    freightEstimateUsd: 300,
    actualAirFreightUsd: 375, // -$75 debit against next batch
    bandPct: 15,
    participants: [
      { participantId: 1, name: 'Grace', institution: 'IDI', chargeableWtKg: 4 },
      { participantId: 2, name: 'Esther', institution: 'Makerere', chargeableWtKg: 6 },
    ],
  });
  assert.equal(overBand.exceededBand, true);
  assert.equal(overBand.resolutionType, 'debit_applied');
  assert.equal(overBand.credits[0].amountUsd, -30); // 40% of -75
  assert.equal(overBand.credits[1].amountUsd, -45); // 60% of -75

  // 7. Derived participants from line IDs
  const derived = deriveAffectedParticipantIds(
    [101, 103],
    [
      { id: 101, participantId: 5 },
      { id: 102, participantId: 6 },
      { id: 103, participantId: 5 },
    ]
  );
  assert.deepEqual(derived, [5]);

  console.log('All HelixPool fulfilment state machine & credit tests passed (7 suites).');
}

runFulfilmentUnitTests();
