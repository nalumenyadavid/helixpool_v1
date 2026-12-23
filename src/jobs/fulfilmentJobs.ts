import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  backgroundJobs,
  batches,
  fulfilmentExceptions,
  inboundParcels,
  stateTransitions,
} from '../db/schema.ts';
import {
  isBatchInCustomsHold,
  isParcelLateForCutoff,
  type BatchState,
  type InboundParcelState,
} from '../lib/stateMachine.ts';
import {
  dispatchParticipantNotification,
  flushPendingNotificationDigests,
} from '../notifications/service.ts';
import { renderExceptionNotification } from '../notifications/templates.ts';

export async function runLateParcelSweep(): Promise<{
  checkedBatches: number;
  exceptionsOpened: number;
}> {
  const activeBatches = await db
    .select()
    .from(batches)
    .where(inArray(batches.state, ['orders_placed', 'awaiting_inbound']));

  let exceptionsOpened = 0;

  for (const batch of activeBatches) {
    const parcels = await db
      .select()
      .from(inboundParcels)
      .where(eq(inboundParcels.batchId, batch.id));

    const existingLate = await db
      .select()
      .from(fulfilmentExceptions)
      .where(
        and(
          eq(fulfilmentExceptions.batchId, batch.id),
          eq(fulfilmentExceptions.type, 'LATE_SUPPLIER_ITEM')
        )
      );

    const alreadyCoveredLineIds = new Set<number>();
    for (const ex of existingLate) {
      try {
        const ids = JSON.parse(ex.affectedLineIdsJson) as number[];
        ids.forEach((id) => alreadyCoveredLineIds.add(id));
      } catch {
        // ignore
      }
    }

    for (const parcel of parcels) {
      if (alreadyCoveredLineIds.has(parcel.id)) continue;
      const isLate = isParcelLateForCutoff({
        departureDateIso: batch.departureDate,
        parcelSubState: parcel.subState as InboundParcelState,
      });
      if (!isLate) continue;

      const summary = `Expected parcel "${parcel.description}" from ${parcel.supplier} has not arrived at our consolidation hub within 2 days of scheduled departure (${batch.departureDate}). Recommended action: ship the rest of the batch on schedule and roll this item to the next run.`;

      const [inserted] = await db
        .insert(fulfilmentExceptions)
        .values({
          batchId: batch.id,
          type: 'LATE_SUPPLIER_ITEM',
          state: 'open',
          affectedLineIdsJson: JSON.stringify([parcel.id]),
          affectedParticipantIdsJson: JSON.stringify([parcel.participantId]),
          openedBy: 'system',
          resolutionType: null,
          financialImpactUsd: 0,
          resolutionNote: '',
          metadataJson: JSON.stringify({
            departureDate: batch.departureDate,
            subStateAtDetection: parcel.subState,
            recommendedResolution: 'proceed_without',
          }),
          plainLanguageSummary: summary,
        })
        .returning();

      exceptionsOpened += 1;

      await dispatchParticipantNotification({
        batchId: batch.id,
        participantId: parcel.participantId,
        exceptionId: inserted.id,
        eventKey: 'exception_late_supplier_item',
        messageBody: renderExceptionNotification('LATE_SUPPLIER_ITEM', {
          participantName: 'Lab Contact',
          institution: 'Your Laboratory',
          batchRef: batch.batchRef,
          destinationCity: batch.destinationCity,
          itemSummary: parcel.description,
        }),
      });
    }
  }

  await db.insert(backgroundJobs).values({
    jobType: 'late_parcel_sweep',
    status: 'completed',
    summaryJson: JSON.stringify({ checkedBatches: activeBatches.length, exceptionsOpened }),
  });

  return { checkedBatches: activeBatches.length, exceptionsOpened };
}

export async function runCustomsHoldSweep(): Promise<{
  checkedBatches: number;
  holdsOpened: number;
  escalationsSent: number;
}> {
  const clearanceBatches = await db
    .select()
    .from(batches)
    .where(eq(batches.state, 'in_clearance'));

  let holdsOpened = 0;
  let escalationsSent = 0;
  const oneDayAgoMs = Date.now() - 24 * 60 * 60 * 1000;

  for (const batch of clearanceBatches) {
    const transitions = await db
      .select()
      .from(stateTransitions)
      .where(
        and(
          eq(stateTransitions.batchId, batch.id),
          eq(stateTransitions.toState, 'in_clearance')
        )
      );
    const enteredAt = transitions[0]?.createdAt?.toISOString() || batch.createdAt.toISOString();

    const holdStatus = isBatchInCustomsHold({
      batchState: batch.state as BatchState,
      inClearanceSinceIso: enteredAt,
      thresholdDays: batch.customsHoldThresholdDays,
    });

    if (!holdStatus.overdue) continue;

    const existingHolds = await db
      .select()
      .from(fulfilmentExceptions)
      .where(
        and(
          eq(fulfilmentExceptions.batchId, batch.id),
          eq(fulfilmentExceptions.type, 'CUSTOMS_HOLD')
        )
      );

    const openHold = existingHolds.find((h) => h.state !== 'resolved');
    const parcels = await db
      .select()
      .from(inboundParcels)
      .where(eq(inboundParcels.batchId, batch.id));
    const participantIds = Array.from(new Set(parcels.map((p) => p.participantId)));

    if (!openHold) {
      const [inserted] = await db
        .insert(fulfilmentExceptions)
        .values({
          batchId: batch.id,
          type: 'CUSTOMS_HOLD',
          state: 'open',
          affectedLineIdsJson: JSON.stringify(parcels.map((p) => p.id)),
          affectedParticipantIdsJson: JSON.stringify(participantIds),
          openedBy: 'system',
          metadataJson: JSON.stringify({
            daysInClearance: holdStatus.daysInClearance,
            entryNumber: batch.customsEntryNumber,
            pendingAction: batch.customsPendingAction,
          }),
          plainLanguageSummary: `Your shipment has been in customs review at Entebbe for ${holdStatus.daysInClearance} days. Our clearing agent is following up daily on: ${
            batch.customsPendingAction || 'customs release inspection'
          }.`,
          lastEscalatedAt: new Date(),
        })
        .returning();

      holdsOpened += 1;
      for (const pid of participantIds) {
        await dispatchParticipantNotification({
          batchId: batch.id,
          participantId: pid,
          exceptionId: inserted.id,
          eventKey: 'exception_customs_hold',
          messageBody: renderExceptionNotification('CUSTOMS_HOLD', {
            participantName: 'Lab Contact',
            institution: 'Your Laboratory',
            batchRef: batch.batchRef,
            destinationCity: batch.destinationCity,
            daysInClearance: holdStatus.daysInClearance,
            entryNumber: batch.customsEntryNumber,
          }),
        });
        escalationsSent += 1;
      }
    } else {
      const lastEscMs = openHold.lastEscalatedAt?.getTime() || 0;
      if (lastEscMs < oneDayAgoMs) {
        await db
          .update(fulfilmentExceptions)
          .set({ lastEscalatedAt: new Date() })
          .where(eq(fulfilmentExceptions.id, openHold.id));

        for (const pid of participantIds) {
          await dispatchParticipantNotification({
            batchId: batch.id,
            participantId: pid,
            exceptionId: openHold.id,
            eventKey: 'exception_customs_hold_daily',
            messageBody: renderExceptionNotification('CUSTOMS_HOLD', {
              participantName: 'Lab Contact',
              institution: 'Your Laboratory',
              batchRef: batch.batchRef,
              destinationCity: batch.destinationCity,
              daysInClearance: holdStatus.daysInClearance,
              entryNumber: batch.customsEntryNumber,
            }),
          });
          escalationsSent += 1;
        }
      }
    }
  }

  await db.insert(backgroundJobs).values({
    jobType: 'customs_hold_sweep',
    status: 'completed',
    summaryJson: JSON.stringify({
      checkedBatches: clearanceBatches.length,
      holdsOpened,
      escalationsSent,
    }),
  });

  return {
    checkedBatches: clearanceBatches.length,
    holdsOpened,
    escalationsSent,
  };
}

export async function runAllScheduledSweeps() {
  const late = await runLateParcelSweep();
  const customs = await runCustomsHoldSweep();
  const digest = await flushPendingNotificationDigests();

  await db.insert(backgroundJobs).values({
    jobType: 'notification_digest_flush',
    status: 'completed',
    summaryJson: JSON.stringify(digest),
  });

  return { late, customs, digest };
}
