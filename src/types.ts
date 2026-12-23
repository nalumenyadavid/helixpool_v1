import type {
  BatchState,
  ExceptionState,
  ExceptionType,
  InboundParcelState,
} from './lib/stateMachine';
import type { FiveStepProgressItem } from './lib/participantFormatting';

export type TemperatureRegime =
  | 'ambient'
  | '4C'
  | 'minus20'
  | 'minus80'
  | 'dry_ice'
  | 'unknown';

export interface PublicOrderResponse {
  isDemo: boolean;
  headlineSentence: string;
  steps: FiveStepProgressItem[];
  items: Array<{
    name: string;
    quantity: number;
  }>;
  cost: {
    shippingShareUsd: number;
    customsAndClearingUsd: number;
    ourFeeUsd: number;
    totalUsd: number;
    soloShippingEstimateUsd: number;
    breakdown: {
      chargeableWtKg: number;
      lineCount: number;
      fixedCustomsShareUsd: number;
      perLineCustomsUsd: number;
      specialChargesUsd: number;
      creditsAppliedUsd: number;
    };
  };
  helpContact: {
    phoneDisplay: string;
    telHref: string;
    whatsappUrl: string;
  };
  documents: Array<{
    id: number;
    label: string;
    signedUrl: string;
  }>;
}

export interface MasterBatchRow {
  id: number;
  batchRef: string;
  dateOpened: string;
  supplier: string;
  temperatureRegime: TemperatureRegime;
  destinationCity: string;
  participantCount: number;
  state: BatchState;
  totalCostUsd: number;
  collectedUsd: number;
  outstandingUsd: number;
  openIssuesCount: number;
  needsActionReasons: string[];
  needsAction: boolean;
  isDemo: boolean;
}

export interface AdminCustomerRow {
  key: string;
  name: string;
  institution: string;
  email: string;
  whatsapp: string;
  ordersPlaced: number;
  totalSpentUsd: number;
  collectedUsd: number;
  lastOrderDate: string;
  batchRefs: string[];
}

export interface AdminMasterResponse {
  counters: {
    batchesInProgress: number;
    batchesNeedingAction: number;
    moneyOutstandingUsd: number;
    openIssues: number;
  };
  batches: MasterBatchRow[];
  customers: AdminCustomerRow[];
  states: BatchState[];
}

export interface AdminBatchDetail {
  batch: {
    id: number;
    batchRef: string;
    supplier: string;
    shipFromRegion: string;
    temperatureRegime: TemperatureRegime;
    destinationCity: string;
    hazardClass: string;
    state: BatchState;
    nextState: BatchState | null;
    departureDate: string;
    carrier: string;
    masterAwb: string;
    estimatedChargeableWtKg: number;
    actualBilledChargeableWtKg: number | null;
    freightEstimateUsd: number;
    actualAirFreightUsd: number | null;
    customsEntryFeeUsd: number;
    clearingAgentFeeUsd: number;
    perLineCustomsUsd: number;
    consolidatorHandlingUsd: number;
    serviceFeePerParticipantUsd: number;
    customsEntryNumber: string;
    customsEntryFiledAt: string;
    customsDocsSubmitted: string[];
    customsPendingAction: string;
    expectedReleaseText: string;
    isDemo: boolean;
    createdAt: string;
  };
  participants: Array<{
    id: number;
    participantRef: string;
    name: string;
    institution: string;
    email: string;
    whatsapp: string;
    trackingToken: string;
    chargeableWtKg: number;
    lineCount: number;
    totalOwedUsd: number;
    collectedUsd: number;
    allocation: {
      freightShareUsd?: number;
      fixedShareUsd?: number;
      perLineShareUsd?: number;
      specialChargesUsd?: number;
      serviceFeeUsd?: number;
      creditsAppliedUsd?: number;
      netPayableUsd?: number;
    };
  }>;
  parcels: Array<{
    id: number;
    participantId: number;
    lineRef: string;
    supplier: string;
    supplierSku: string;
    description: string;
    quantity: number;
    temperatureRegime: TemperatureRegime;
    estWeightG: number;
    actualWeightG: number | null;
    subState: InboundParcelState;
    carrierTrackingNumber: string;
  }>;
  transitions: Array<{
    id: number;
    fromState: BatchState;
    toState: BatchState;
    actor: string;
    note: string;
    notificationFired: boolean;
    createdAt: string;
  }>;
  exceptions: Array<{
    id: number;
    type: ExceptionType;
    state: ExceptionState;
    openedBy: string;
    openedAt: string;
    resolutionType: string | null;
    financialImpactUsd: number;
    resolutionNote: string;
    resolvedAt: string | null;
    plainLanguageSummary: string;
  }>;
  credits: Array<{
    id: number;
    participantId: number;
    amountUsd: number;
    reason: string;
    status: string;
    createdAt: string;
  }>;
  notifications: Array<{
    id: number;
    participantId: number;
    channel: string;
    recipient: string;
    messageBody: string;
    deliveryStatus: string;
    createdAt: string;
  }>;
  documents: Array<{
    id: number;
    participantId: number | null;
    docType: string;
    title: string;
    fileName: string;
    retentionUntil: string;
    createdAt: string;
    signedUrl: string;
  }>;
}

export interface IntakeLineItemDto {
  id: number;
  requestId: number;
  supplier: string;
  supplierSku: string;
  description: string;
  productCategory: string;
  quantity: number;
  unitPriceUsd: number | null;
  temperatureRegime: TemperatureRegime;
  hazardClass: string;
  estWeightG: number;
  dimsCm: { l: number; w: number; h: number };
  estVendorLeadTimeDays: number;
  permitLikely: boolean;
  confidence: number;
  ambiguities: string[];
  approved: boolean;
  sealedBatchId: number | null;
  shipFromRegion: 'US' | 'EU' | 'other';
}

export interface IntakeRequestDto {
  id: number;
  name: string;
  email: string;
  whatsapp: string;
  institution: string;
  deliveryCity: string;
  neededByDate: string;
  flexibleCheapest: boolean;
  rawText: string;
  status: string;
  isDemo: boolean;
  createdAt: string;
  lineItems: IntakeLineItemDto[];
}
