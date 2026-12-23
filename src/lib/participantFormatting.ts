import type { BatchState, ExceptionType } from './stateMachine.ts';

export interface FiveStepProgressItem {
  key: 'ordered' | 'collected' | 'flying' | 'customs' | 'delivered';
  label: string;
  status: 'completed' | 'current' | 'upcoming';
  detail: string;
}

const STEP_DEFINITIONS: Array<{
  key: FiveStepProgressItem['key'];
  label: string;
  states: BatchState[];
  defaultDetail: string;
}> = [
  {
    key: 'ordered',
    label: 'Order received',
    states: ['awaiting_funds', 'funds_cleared', 'orders_placed'],
    defaultDetail: 'We have your order and are placing it with the supplier.',
  },
  {
    key: 'collected',
    label: 'Collected abroad',
    states: ['awaiting_inbound', 'consolidated'],
    defaultDetail: 'Your items are being packed together for the flight.',
  },
  {
    key: 'flying',
    label: 'Flying',
    states: ['dispatched', 'in_transit'],
    defaultDetail: 'Your shipment is on its flight to Uganda.',
  },
  {
    key: 'customs',
    label: 'Customs at Entebbe',
    states: ['landed', 'entry_filed', 'in_clearance', 'released', 'splitting'],
    defaultDetail: 'Our team is clearing your items through Entebbe customs.',
  },
  {
    key: 'delivered',
    label: 'Delivered',
    states: ['out_for_delivery', 'delivered', 'closed'],
    defaultDetail: 'Your order is on its way or has been handed over to your lab.',
  },
];

export function formatHumanDate(rawDate: string | Date | null | undefined): string {
  if (!rawDate) return '';
  let date: Date;
  if (rawDate instanceof Date) {
    date = rawDate;
  } else {
    const trimmed = rawDate.trim();
    if (!trimmed) return '';
    // If YYYY-MM-DD, interpret in UTC noon to avoid timezone day shift
    date = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? new Date(`${trimmed}T12:00:00Z`)
      : new Date(trimmed);
  }
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(date);
}

export function estimateDeliveryDate(params: {
  state: BatchState;
  departureDate: string;
  expectedReleaseText: string;
}): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(params.expectedReleaseText.trim())) {
    return formatHumanDate(params.expectedReleaseText.trim());
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(params.departureDate.trim())) {
    const dep = new Date(`${params.departureDate.trim()}T12:00:00Z`);
    if (!Number.isNaN(dep.getTime())) {
      const daysAfterDeparture =
        params.state === 'delivered' || params.state === 'closed' ? 4 : 8;
      dep.setUTCDate(dep.getUTCDate() + daysAfterDeparture);
      return formatHumanDate(dep);
    }
  }
  return 'next Thursday';
}

export function mapStateToFiveSteps(
  state: BatchState,
  destinationCity: string,
  expectedHumanDate: string
): FiveStepProgressItem[] {
  let currentIdx = STEP_DEFINITIONS.findIndex((s) => s.states.includes(state));
  if (currentIdx === -1) currentIdx = 0;

  return STEP_DEFINITIONS.map((step, idx) => {
    let detail = '';
    if (idx === currentIdx) {
      if (state === 'awaiting_funds') {
        detail = 'Waiting for your payment or purchase order confirmation.';
      } else if (state === 'funds_cleared' || state === 'orders_placed') {
        detail = 'Order placed with the supplier and heading to our warehouse.';
      } else if (state === 'awaiting_inbound') {
        detail = 'Waiting for all parcels to reach our packing warehouse.';
      } else if (state === 'consolidated') {
        detail = 'All items checked and packed for the next flight.';
      } else if (state === 'dispatched' || state === 'in_transit') {
        detail = `In the air on the way to Entebbe (${expectedHumanDate} expected delivery).`;
      } else if (state === 'landed' || state === 'entry_filed') {
        detail = 'Landed at Entebbe and paperwork is submitted to customs.';
      } else if (state === 'in_clearance') {
        detail = 'Going through customs inspection at Entebbe.';
      } else if (state === 'released' || state === 'splitting') {
        detail = `Cleared customs and being sorted for delivery in ${destinationCity}.`;
      } else if (state === 'out_for_delivery') {
        detail = `Our rider is bringing your package to ${destinationCity} today.`;
      } else {
        detail = 'Delivered and signed for at your laboratory.';
      }
    }

    return {
      key: step.key,
      label: step.label,
      status: idx < currentIdx ? 'completed' : idx === currentIdx ? 'current' : 'upcoming',
      detail,
    };
  });
}

export function buildParticipantHeadline(params: {
  state: BatchState;
  destinationCity: string;
  departureDate: string;
  expectedReleaseText: string;
  openExceptions: Array<{ type: ExceptionType; plainLanguageSummary: string }>;
}): string {
  const expectedDate = estimateDeliveryDate({
    state: params.state,
    departureDate: params.departureDate,
    expectedReleaseText: params.expectedReleaseText,
  });

  if (params.openExceptions.length > 0) {
    const primary = params.openExceptions[0];
    switch (primary.type) {
      case 'CUSTOMS_HOLD':
        return `Your order is held in customs at Entebbe while officials verify paperwork. Our clearing agent is following up daily and we expect delivery around ${expectedDate}.`;
      case 'LATE_SUPPLIER_ITEM':
        return `We are waiting for one item from the supplier. We are shipping the rest of your order on schedule and moving the delayed item to the next run.`;
      case 'TEMPERATURE_EXCURSION':
        return `Your cold-chain box warmed briefly during an airport transfer. We are checking reagent stability with the supplier before delivering to ${params.destinationCity}.`;
      case 'SHORT_SHIPMENT':
        return `The supplier sent fewer items than expected. We have already requested a replacement or credit and will deliver the rest around ${expectedDate}.`;
      case 'WRONG_ITEM':
        return `The supplier packed a different item size than ordered. We are arranging the correct replacement or a credit for you right away.`;
      case 'DAMAGE_CLAIM':
        return `We received your damage report and are checking on a replacement or credit for your next order.`;
      case 'FREIGHT_VARIANCE':
        return `The airline charged more than estimated for this flight, so we have adjusted your account balance for your next order.`;
    }
  }

  switch (params.state) {
    case 'awaiting_funds':
      return `Your order is received and ready as soon as your payment or purchase order clears.`;
    case 'funds_cleared':
    case 'orders_placed':
      return `Your order is placed with the supplier. We expect to deliver it in ${params.destinationCity} on ${expectedDate}.`;
    case 'awaiting_inbound':
    case 'consolidated':
      return `Your items are being collected and packed abroad. We expect to deliver them on ${expectedDate}.`;
    case 'dispatched':
    case 'in_transit':
      return `Your order is flying to Uganda now. We expect to deliver it on ${expectedDate}.`;
    case 'landed':
    case 'entry_filed':
    case 'in_clearance':
      return `Your order is going through customs at Entebbe. We expect to deliver it on ${expectedDate}.`;
    case 'released':
    case 'splitting':
      return `Your order has cleared customs at Entebbe and is being prepared for delivery on ${expectedDate}.`;
    case 'out_for_delivery':
      return `Your order is out for delivery in ${params.destinationCity} today.`;
    case 'delivered':
    case 'closed':
      return `Your order has been delivered to your laboratory in ${params.destinationCity}.`;
  }
}

export function plainDocumentLabel(docType: string, fallbackTitle: string): string {
  switch (docType) {
    case 'master_air_waybill':
    case 'inbound_parcel_receipt':
      return 'Shipping paperwork';
    case 'customs_entry':
      return 'Customs declaration';
    case 'release_note':
      return 'Customs release note';
    case 'delivery_proof':
      return 'Delivery receipt';
    case 'supplier_invoice':
      return 'Supplier invoice';
    case 'helixpool_invoice':
      return 'HelixPool receipt';
    case 'allocation_breakdown':
      return 'Cost breakdown';
    case 'damage_photo':
      return 'Damage photo';
    default:
      return fallbackTitle || 'Order document';
  }
}
