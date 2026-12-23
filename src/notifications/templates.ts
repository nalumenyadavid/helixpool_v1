import type { BatchState, ExceptionType } from '../lib/stateMachine.ts';

export interface NotificationTemplateContext {
  participantName: string;
  institution: string;
  batchRef: string;
  destinationCity: string;
  carrier?: string;
  masterAwb?: string;
  entryNumber?: string;
  expectedReleaseText?: string;
  itemSummary?: string;
  creditAmountUsd?: number;
  maxTempC?: number;
  durationMinutes?: number;
  daysInClearance?: number;
}

export function renderStateNotification(
  state: BatchState,
  ctx: NotificationTemplateContext
): string | null {
  switch (state) {
    case 'awaiting_funds':
      return `Hello ${ctx.participantName} (${ctx.institution}): Your consolidated batch ${ctx.batchRef} to ${ctx.destinationCity} is open for funding. Please complete your PO or deposit so supplier orders can proceed.`;
    case 'funds_cleared':
      return `Hello ${ctx.participantName}: Payment clearance is confirmed for batch ${ctx.batchRef}. We are ready to place supplier orders.`;
    case 'orders_placed':
      return `Hello ${ctx.participantName}: Orders for batch ${ctx.batchRef} are now placed. Please reply with your supplier tracking number once your parcel ships to our hub.`;
    case 'awaiting_inbound':
      return null;
    case 'consolidated':
      return `Hello ${ctx.participantName}: All reagents for batch ${ctx.batchRef} have been checked and packed into one temperature-controlled consignment for ${ctx.destinationCity}.`;
    case 'dispatched':
      return `Hello ${ctx.participantName}: Batch ${ctx.batchRef} has departed on ${
        ctx.carrier || 'air freight'
      }${ctx.masterAwb ? ` (waybill ${ctx.masterAwb})` : ''}.`;
    case 'in_transit':
      return null;
    case 'landed':
      return `Hello ${ctx.participantName}: Batch ${ctx.batchRef} has landed safely at Entebbe Airport and is queued for customs filing.`;
    case 'entry_filed':
      return `Hello ${ctx.participantName}: Customs entry${
        ctx.entryNumber ? ` (${ctx.entryNumber})` : ''
      } has been filed for batch ${ctx.batchRef}.`;
    case 'in_clearance':
      return `Hello ${ctx.participantName}: Your shipment (${ctx.batchRef}) is being cleared at Entebbe${
        ctx.expectedReleaseText ? `, we expect release ${ctx.expectedReleaseText}` : ''
      }.`;
    case 'released':
      return `Hello ${ctx.participantName}: Good news — customs has released batch ${ctx.batchRef}. It is moving to our Kampala hub for sorting.`;
    case 'splitting':
      return null;
    case 'out_for_delivery':
      return `Hello ${ctx.participantName}: Our courier is on the way to ${ctx.institution} (${ctx.destinationCity}) with your items from batch ${ctx.batchRef}.`;
    case 'delivered':
      return `Hello ${ctx.participantName}: Your items from batch ${ctx.batchRef} have been delivered and signed for. Your grant-audit documents are ready in your tracking link.`;
    case 'closed':
      return `Hello ${ctx.participantName}: Batch ${ctx.batchRef} is now closed and final freight reconciliation is complete. Thank you for shipping with HelixPool.`;
  }
}

export function renderExceptionNotification(
  type: ExceptionType,
  ctx: NotificationTemplateContext
): string {
  switch (type) {
    case 'LATE_SUPPLIER_ITEM':
      return `Update on batch ${ctx.batchRef} (${ctx.institution}): One expected supplier parcel (${
        ctx.itemSummary || 'reagent item'
      }) has not reached our hub before the departure cutoff. Our team is reviewing whether to ship the rest of the batch on schedule and roll this item to the next run.`;
    case 'SHORT_SHIPMENT':
      return `Update on batch ${ctx.batchRef} (${ctx.institution}): During hub inspection, fewer units arrived than expected for ${
        ctx.itemSummary || 'your order'
      }. We are confirming next steps with you.`;
    case 'WRONG_ITEM':
      return `Update on batch ${ctx.batchRef} (${ctx.institution}): The supplier delivered an item that differs from your order specification (${
        ctx.itemSummary || 'checked parcel'
      }). Please check your tracking link for resolution options.`;
    case 'CUSTOMS_HOLD':
      return `Customs update for batch ${ctx.batchRef}: Your shipment has been in customs review at Entebbe for ${
        ctx.daysInClearance ?? 5
      } days${
        ctx.entryNumber ? ` (entry ${ctx.entryNumber})` : ''
      }. Our clearing agent is following up daily and we will update you as soon as it clears.`;
    case 'TEMPERATURE_EXCURSION':
      return `Cold-chain alert for batch ${ctx.batchRef}: Temperature monitoring recorded ${
        ctx.maxTempC !== undefined ? `a peak of ${ctx.maxTempC.toFixed(1)}°C` : 'a warm excursion'
      }${
        ctx.durationMinutes ? ` for ${ctx.durationMinutes} minutes` : ''
      }. We are reviewing reagent stability before closing this alert.`;
    case 'DAMAGE_CLAIM':
      return `Update on batch ${ctx.batchRef}: We have received your damage report and photos. Our team is reviewing it and will confirm your credit or replacement shortly.`;
    case 'FREIGHT_VARIANCE': {
      const amt = ctx.creditAmountUsd ?? 0;
      if (amt >= 0) {
        return `Final freight update for batch ${ctx.batchRef}: Actual billed weight was lower than estimated. A credit of $${amt.toFixed(
          2
        )} has been added to your account for your next batch.`;
      }
      return `Final freight update for batch ${ctx.batchRef}: Actual airline billed weight exceeded the estimate by more than 15%. An adjustment of $${Math.abs(
        amt
      ).toFixed(2)} has been recorded against your next batch.`;
    }
  }
}

export function renderDigestMessage(
  participantName: string,
  batchRef: string,
  messages: string[]
): string {
  return [
    `HelixPool summary for ${participantName} (Batch ${batchRef}):`,
    ...messages.map((m, idx) => `${idx + 1}. ${m}`),
  ].join('\n');
}
