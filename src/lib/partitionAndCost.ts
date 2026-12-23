export interface CalculatorParticipantInput {
  key: string;
  name: string;
  institution: string;
  chargeableWtKg: number;
  lineCount: number;
  creditsAppliedUsd?: number;
}

export interface BatchCostAssumptions {
  freightEstimateUsd: number;
  customsEntryFeeUsd: number;
  clearingAgentFeeUsd: number;
  perLineCustomsUsd: number;
  consolidatorHandlingUsd: number;
  serviceFeePerParticipantUsd: number;
  specialChargesUsd: number;
}

export interface ParticipantAllocationResult {
  key: string;
  name: string;
  institution: string;
  chargeableWtKg: number;
  lineCount: number;
  freightShareUsd: number;
  fixedShareUsd: number;
  perLineShareUsd: number;
  specialChargesUsd: number;
  serviceFeeUsd: number;
  creditsAppliedUsd: number;
  netPayableUsd: number;
}

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function inferShipFromRegion(supplier: string): 'US' | 'EU' | 'other' {
  const s = supplier.trim().toLowerCase();
  if (s.includes('eurofins') || s.includes('qiagen') || s.includes('sigma') || s.includes('merck')) {
    return 'EU';
  }
  if (
    s.includes('idt') ||
    s.includes('neb') ||
    s.includes('twist') ||
    s.includes('genscript') ||
    s.includes('thermo') ||
    s.includes('invitrogen') ||
    s.includes('bio-rad')
  ) {
    return 'US';
  }
  return 'other';
}

export function computeLineChargeableWeightKg(params: {
  estWeightG: number;
  dimsCm: { l: number; w: number; h: number };
  quantity: number;
}): number {
  const qty = Math.max(1, params.quantity || 1);
  const actualKg = (Math.max(10, params.estWeightG || 100) * qty) / 1000;
  const volKg =
    ((Math.max(1, params.dimsCm.l || 15) *
      Math.max(1, params.dimsCm.w || 10) *
      Math.max(1, params.dimsCm.h || 5)) /
      5000) *
    qty;
  return round2(Math.max(0.05, Math.max(actualKg, volKg)));
}

export function computePartitionKey(params: {
  supplier: string;
  shipFromRegion: string;
  temperatureRegime: string;
  destinationCity: string;
  hazardClass?: string;
}): string {
  return [
    params.supplier.trim() || 'Unknown',
    params.shipFromRegion.trim() || 'US',
    params.temperatureRegime.trim() || 'unknown',
    params.destinationCity.trim() || 'Kampala',
    (params.hazardClass || 'standard').trim() || 'standard',
  ].join('|');
}

export function calculateParticipantSplits(
  participants: CalculatorParticipantInput[],
  assumptions: BatchCostAssumptions
): ParticipantAllocationResult[] {
  const count = participants.length;
  if (count === 0) return [];

  const totalWt = participants.reduce((acc, p) => acc + Math.max(0.01, p.chargeableWtKg), 0);
  const fixedPool =
    Math.max(0, assumptions.customsEntryFeeUsd) +
    Math.max(0, assumptions.clearingAgentFeeUsd) +
    Math.max(0, assumptions.consolidatorHandlingUsd);

  let freightRunning = 0;
  let fixedRunning = 0;
  let specialRunning = 0;

  return participants.map((p, idx) => {
    const isLast = idx === count - 1;
    const wtRatio = Math.max(0.01, p.chargeableWtKg) / totalWt;

    const freightShareUsd = isLast
      ? round2(assumptions.freightEstimateUsd - freightRunning)
      : round2(assumptions.freightEstimateUsd * wtRatio);
    freightRunning += freightShareUsd;

    const fixedShareUsd = isLast
      ? round2(fixedPool - fixedRunning)
      : round2(fixedPool / count);
    fixedRunning += fixedShareUsd;

    const specialChargesUsd = isLast
      ? round2(assumptions.specialChargesUsd - specialRunning)
      : round2(assumptions.specialChargesUsd / count);
    specialRunning += specialChargesUsd;

    const perLineShareUsd = round2(Math.max(1, p.lineCount) * Math.max(0, assumptions.perLineCustomsUsd));
    const serviceFeeUsd = round2(Math.max(0, assumptions.serviceFeePerParticipantUsd));
    const creditsAppliedUsd = round2(p.creditsAppliedUsd || 0);

    const netPayableUsd = round2(
      Math.max(
        0,
        freightShareUsd +
          fixedShareUsd +
          perLineShareUsd +
          specialChargesUsd +
          serviceFeeUsd -
          creditsAppliedUsd
      )
    );

    return {
      key: p.key,
      name: p.name,
      institution: p.institution,
      chargeableWtKg: round2(p.chargeableWtKg),
      lineCount: p.lineCount,
      freightShareUsd,
      fixedShareUsd,
      perLineShareUsd,
      specialChargesUsd,
      serviceFeeUsd,
      creditsAppliedUsd,
      netPayableUsd,
    };
  });
}
