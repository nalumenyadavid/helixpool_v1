import type { ExceptionType } from './stateMachine.ts';

export class ExceptionResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExceptionResolutionError';
  }
}

export const VALID_RESOLUTIONS_BY_TYPE: Record<ExceptionType, readonly string[]> = {
  LATE_SUPPLIER_ITEM: ['proceed_without', 'hold_batch'],
  SHORT_SHIPMENT: ['supplier_replacement', 'credit', 'participant_accepts'],
  WRONG_ITEM: ['supplier_replacement', 'credit', 'participant_accepts'],
  CUSTOMS_HOLD: ['documents_accepted', 'inspection_cleared', 'rerouted'],
  TEMPERATURE_EXCURSION: ['proceed', 'replace', 'credit'],
  DAMAGE_CLAIM: ['credit', 'replacement_shipped', 'rejected_no_fault'],
  FREIGHT_VARIANCE: ['credit_applied', 'debit_applied', 'absorbed_within_band'],
};

export interface ParticipantShareInput {
  participantId: number;
  name: string;
  institution: string;
  chargeableWtKg: number;
}

export interface CreditRecordDraft {
  participantId: number;
  amountUsd: number; // positive = credit toward next batch, negative = debit against next batch
  reason: string;
  status: 'available';
}

export interface FreightVarianceInput {
  estimatedChargeableWtKg: number;
  actualBilledChargeableWtKg: number;
  freightEstimateUsd: number;
  actualAirFreightUsd: number;
  bandPct?: number; // default ±15%
  participants: ParticipantShareInput[];
}

export interface FreightVarianceResult {
  variancePct: number;
  exceededBand: boolean;
  resolutionType: 'absorbed_within_band' | 'credit_applied' | 'debit_applied';
  totalAdjustmentUsd: number; // positive = total credit, negative = total debit
  credits: CreditRecordDraft[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function deriveAffectedParticipantIds(
  affectedLineIds: number[],
  parcels: Array<{ id: number; participantId: number }>
): number[] {
  const lineSet = new Set(affectedLineIds);
  const participantSet = new Set<number>();
  for (const parcel of parcels) {
    if (lineSet.has(parcel.id)) {
      participantSet.add(parcel.participantId);
    }
  }
  return Array.from(participantSet);
}

export function validateExceptionResolution(params: {
  type: ExceptionType;
  resolutionType: string;
  resolutionNote: string;
  financialImpactUsd: number;
}): void {
  const validList = VALID_RESOLUTIONS_BY_TYPE[params.type];
  if (!validList.includes(params.resolutionType)) {
    throw new ExceptionResolutionError(
      `Invalid resolution "${params.resolutionType}" for ${params.type}. Expected one of: ${validList.join(
        ', '
      )}.`
    );
  }

  // Temperature excursion must NEVER be silently closed
  if (params.type === 'TEMPERATURE_EXCURSION' && !params.resolutionNote.trim()) {
    throw new ExceptionResolutionError(
      'TEMPERATURE_EXCURSION cannot be closed silently. A written resolution note is required.'
    );
  }

  if (!Number.isFinite(params.financialImpactUsd)) {
    throw new ExceptionResolutionError('financialImpactUsd must be a valid number.');
  }
}

export function calculateFreightVariance(
  input: FreightVarianceInput
): FreightVarianceResult {
  const band = input.bandPct !== undefined && input.bandPct > 0 ? input.bandPct : 15;
  const estWt = Math.max(0, input.estimatedChargeableWtKg);
  const actWt = Math.max(0, input.actualBilledChargeableWtKg);

  if (estWt === 0) {
    return {
      variancePct: 0,
      exceededBand: false,
      resolutionType: 'absorbed_within_band',
      totalAdjustmentUsd: 0,
      credits: [],
    };
  }

  const variancePct = round2(((actWt - estWt) / estWt) * 100);
  if (Math.abs(variancePct) <= band) {
    return {
      variancePct,
      exceededBand: false,
      resolutionType: 'absorbed_within_band',
      totalAdjustmentUsd: 0,
      credits: [],
    };
  }

  // Never issue cash refunds — compute proportional credit (+) or debit (-) against next batch
  const totalAdjustmentUsd = round2(input.freightEstimateUsd - input.actualAirFreightUsd);
  const totalWt = input.participants.reduce(
    (sum, p) => sum + Math.max(0, p.chargeableWtKg),
    0
  );
  const count = input.participants.length;

  const credits: CreditRecordDraft[] = [];
  if (count > 0 && totalAdjustmentUsd !== 0) {
    let allocated = 0;
    input.participants.forEach((p, idx) => {
      const shareRatio =
        totalWt > 0 ? Math.max(0, p.chargeableWtKg) / totalWt : 1 / count;
      const isLast = idx === count - 1;
      const amount = isLast
        ? round2(totalAdjustmentUsd - allocated)
        : round2(totalAdjustmentUsd * shareRatio);
      allocated += amount;

      if (amount !== 0) {
        credits.push({
          participantId: p.participantId,
          amountUsd: amount,
          reason:
            amount > 0
              ? `Freight variance credit (${variancePct > 0 ? '+' : ''}${variancePct}% billed weight vs estimate — applied to next batch)`
              : `Freight variance debit (${variancePct > 0 ? '+' : ''}${variancePct}% billed weight vs estimate — billed against next batch)`,
          status: 'available',
        });
      }
    });
  }

  return {
    variancePct,
    exceededBand: true,
    resolutionType: totalAdjustmentUsd >= 0 ? 'credit_applied' : 'debit_applied',
    totalAdjustmentUsd,
    credits,
  };
}

export function buildCreditsForExceptionResolution(params: {
  type: ExceptionType;
  resolutionType: string;
  resolutionNote: string;
  financialImpactUsd: number;
  affectedParticipantIds: number[];
}): CreditRecordDraft[] {
  validateExceptionResolution(params);

  const impact = round2(params.financialImpactUsd);
  if (impact === 0 || params.affectedParticipantIds.length === 0) {
    return [];
  }

  const count = params.affectedParticipantIds.length;
  let running = 0;

  return params.affectedParticipantIds.map((participantId, idx) => {
    const isLast = idx === count - 1;
    const amount = isLast ? round2(impact - running) : round2(impact / count);
    running += amount;
    return {
      participantId,
      amountUsd: amount,
      reason: `${params.type} (${params.resolutionType}): ${
        params.resolutionNote.trim() || 'Resolution adjustment'
      }`,
      status: 'available',
    };
  });
}
