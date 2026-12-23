import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  batchDocuments,
  batches,
  batchParticipants,
  fulfilmentExceptions,
  inboundParcels,
  intakeLineItems,
  intakeRequests,
  notificationLogs,
  participantCredits,
  stateTransitions,
  temperatureLogs,
} from './schema.ts';
import { BATCH_STATES, type BatchState } from '../lib/stateMachine.ts';
import {
  renderImmutableAllocationReceiptText,
  storeDocumentObject,
  type ImmutableAllocationComponents,
} from '../storage/documentLocker.ts';

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function fiveYearsFromNow(): Date {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 5);
  return d;
}

const DEMO_LAB_DIRECTORY = [
  {
    name: 'Dr. Grace Namukasa (Demo)',
    institution: 'Infectious Diseases Institute (Demo)',
    email: 'demo-grace@idi.example.test',
    whatsapp: '+256770000101',
  },
  {
    name: 'Dr. Esther Nabadda (Demo)',
    institution: 'Makerere University (Demo)',
    email: 'demo-esther@mak.example.test',
    whatsapp: '+256770000102',
  },
  {
    name: 'Joseph Kizza (Demo)',
    institution: 'MRC/UVRI Uganda (Demo)',
    email: 'demo-joseph@mrc.example.test',
    whatsapp: '+256770000103',
  },
  {
    name: 'Dr. Alice Kembabazi (Demo)',
    institution: 'Uganda Cancer Institute (Demo)',
    email: 'demo-alice@uci.example.test',
    whatsapp: '+256770000104',
  },
  {
    name: 'Samuel Okello (Demo)',
    institution: 'UVRI Entebbe (Demo)',
    email: 'demo-samuel@uvri.example.test',
    whatsapp: '+256770000105',
  },
];

const SUPPLIERS = [
  { supplier: 'IDT', region: 'US', temp: 'ambient' },
  { supplier: 'NEB', region: 'US', temp: 'minus20' },
  { supplier: 'Twist', region: 'US', temp: 'ambient' },
  { supplier: 'Eurofins', region: 'EU', temp: '4C' },
  { supplier: 'GenScript', region: 'US', temp: 'minus20' },
];

async function seedDemoIntakeQueue(): Promise<void> {
  const [existingIntake] = await db.select({ value: count() }).from(intakeRequests);
  if ((existingIntake?.value ?? 0) > 0) return;

  const [req1] = await db
    .insert(intakeRequests)
    .values({
      name: 'Dr. Esther Nabadda (Demo)',
      email: 'demo-esther@mak.example.test',
      whatsapp: '+256770000102',
      institution: 'Makerere University (Demo)',
      deliveryCity: 'Kampala',
      neededByDate: new Date(Date.now() + 18 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      flexibleCheapest: true,
      rawText: 'IDT custom primers x12 sequences (25 nmol desalted) + IDT gene fragment gBlock 450bp',
      status: 'approved',
      isDemo: true,
    })
    .returning();

  await db.insert(intakeLineItems).values([
    {
      requestId: req1.id,
      supplier: 'IDT',
      supplierSku: 'IDT-PRIM-25',
      description: 'Custom PCR Primer Panel (12 oligos, 25 nmol desalted)',
      productCategory: 'standard_oligo',
      quantity: 12,
      unitPriceUsd: 7.5,
      temperatureRegime: 'ambient',
      hazardClass: 'standard',
      estWeightG: 140,
      estDimsCmJson: '{"l":18,"w":12,"h":4}',
      estVendorLeadTimeDays: 3,
      permitLikely: false,
      confidence: 0.94,
      ambiguitiesJson: '[]',
      approved: true,
    },
    {
      requestId: req1.id,
      supplier: 'IDT',
      supplierSku: 'IDT-GBLK-450',
      description: 'gBlocks Gene Fragment 450 bp (500 ng)',
      productCategory: 'gene_fragment',
      quantity: 2,
      unitPriceUsd: 95,
      temperatureRegime: 'ambient',
      hazardClass: 'standard',
      estWeightG: 110,
      estDimsCmJson: '{"l":16,"w":10,"h":4}',
      estVendorLeadTimeDays: 5,
      permitLikely: true,
      confidence: 0.89,
      ambiguitiesJson: '["Verify biosafety import clearance for synthetic gene fragment"]',
      approved: true,
    },
  ]);

  const [req2] = await db
    .insert(intakeRequests)
    .values({
      name: 'Dr. Grace Namukasa (Demo)',
      email: 'demo-grace@idi.example.test',
      whatsapp: '+256770000101',
      institution: 'Infectious Diseases Institute (Demo)',
      deliveryCity: 'Kampala',
      neededByDate: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      flexibleCheapest: true,
      rawText: 'IDT standard oligos 8 tubes + NEB Q5 High-Fidelity 2X Master Mix (M0492L)',
      status: 'approved',
      isDemo: true,
    })
    .returning();

  await db.insert(intakeLineItems).values([
    {
      requestId: req2.id,
      supplier: 'IDT',
      supplierSku: 'IDT-PRIM-25',
      description: 'HIV Drug Resistance Sequencing Primers (8 oligos)',
      productCategory: 'standard_oligo',
      quantity: 8,
      unitPriceUsd: 8,
      temperatureRegime: 'ambient',
      hazardClass: 'standard',
      estWeightG: 120,
      estDimsCmJson: '{"l":18,"w":12,"h":4}',
      estVendorLeadTimeDays: 3,
      permitLikely: false,
      confidence: 0.95,
      ambiguitiesJson: '[]',
      approved: true,
    },
    {
      requestId: req2.id,
      supplier: 'NEB',
      supplierSku: 'M0492L',
      description: 'NEB Q5 High-Fidelity 2X Master Mix (500 reactions)',
      productCategory: 'enzyme',
      quantity: 2,
      unitPriceUsd: 380,
      temperatureRegime: 'minus20',
      hazardClass: 'standard',
      estWeightG: 850,
      estDimsCmJson: '{"l":22,"w":18,"h":14}',
      estVendorLeadTimeDays: 4,
      permitLikely: false,
      confidence: 0.96,
      ambiguitiesJson: '[]',
      approved: true,
    },
  ]);

  const [req3] = await db
    .insert(intakeRequests)
    .values({
      name: 'Joseph Kizza (Demo)',
      email: 'demo-joseph@mrc.example.test',
      whatsapp: '+256770000103',
      institution: 'MRC/UVRI Uganda (Demo)',
      deliveryCity: 'Kampala',
      neededByDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      flexibleCheapest: false,
      rawText: 'Need 2 bottles NEB polymerase buffer and 1 box competent cells (unclear storage)',
      status: 'pending_review',
      isDemo: true,
    })
    .returning();

  await db.insert(intakeLineItems).values([
    {
      requestId: req3.id,
      supplier: 'NEB',
      supplierSku: 'C2987H',
      description: 'NEB 5-alpha Competent E. coli (High Efficiency)',
      productCategory: 'kit',
      quantity: 1,
      unitPriceUsd: 165,
      temperatureRegime: 'minus80',
      hazardClass: 'UN1845',
      estWeightG: 1800,
      estDimsCmJson: '{"l":28,"w":24,"h":22}',
      estVendorLeadTimeDays: 4,
      permitLikely: true,
      confidence: 0.58,
      ambiguitiesJson:
        '["Caller did not specify strain; assumed C2987H requiring -80C dry ice shipping"]',
      approved: false,
    },
    {
      requestId: req3.id,
      supplier: 'NEB',
      supplierSku: 'B9027S',
      description: 'Q5 Reaction Buffer Pack (5X)',
      productCategory: 'chemical',
      quantity: 2,
      unitPriceUsd: 42,
      temperatureRegime: 'minus20',
      hazardClass: 'standard',
      estWeightG: 260,
      estDimsCmJson: '{"l":16,"w":12,"h":8}',
      estVendorLeadTimeDays: 3,
      permitLikely: false,
      confidence: 0.64,
      ambiguitiesJson: '["Confirm exact buffer pack size (5X vs 10X)"]',
      approved: false,
    },
  ]);

  const [req4] = await db
    .insert(intakeRequests)
    .values({
      name: 'Dr. Alice Kembabazi (Demo)',
      email: 'demo-alice@uci.example.test',
      whatsapp: '+256770000104',
      institution: 'Uganda Cancer Institute (Demo)',
      deliveryCity: 'Kampala',
      neededByDate: new Date(Date.now() + 25 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      flexibleCheapest: true,
      rawText: 'Eurofins TaqMan probes x4 (FAM/BHQ1) chilled 4C',
      status: 'approved',
      isDemo: true,
    })
    .returning();

  await db.insert(intakeLineItems).values([
    {
      requestId: req4.id,
      supplier: 'Eurofins',
      supplierSku: 'EF-PROBE-4',
      description: 'Dual-Labelled qPCR TaqMan Probes (4 targets, HPLC purified)',
      productCategory: 'modified_oligo',
      quantity: 4,
      unitPriceUsd: 112,
      temperatureRegime: '4C',
      hazardClass: 'standard',
      estWeightG: 320,
      estDimsCmJson: '{"l":20,"w":14,"h":10}',
      estVendorLeadTimeDays: 5,
      permitLikely: false,
      confidence: 0.91,
      ambiguitiesJson: '[]',
      approved: true,
    },
  ]);
}

async function backfillExistingDemoFinancials(): Promise<void> {
  const existingBatches = await db.select().from(batches);
  for (let idx = 0; idx < existingBatches.length; idx += 1) {
    const b = existingBatches[idx];
    if (!b.batchRef.startsWith('HPB-2612-')) continue;

    const batchIndex = BATCH_STATES.indexOf(b.state as BatchState);
    const staleDate =
      b.state === 'in_clearance'
        ? daysAgo(6)
        : b.state === 'awaiting_funds'
        ? daysAgo(4)
        : daysAgo(1);

    if (!b.isDemo) {
      await db
        .update(batches)
        .set({ isDemo: true, stageEnteredAt: staleDate })
        .where(eq(batches.id, b.id));
    }

    const parts = await db
      .select()
      .from(batchParticipants)
      .where(eq(batchParticipants.batchId, b.id));

    for (let pIdx = 0; pIdx < parts.length; pIdx += 1) {
      const p = parts[pIdx];
      if (p.totalOwedUsd > 0) continue;

      let owed = 165;
      try {
        const parsed = JSON.parse(p.allocationComponentsJson) as Partial<ImmutableAllocationComponents>;
        if (typeof parsed.netPayableUsd === 'number' && parsed.netPayableUsd > 0) {
          owed = parsed.netPayableUsd;
        }
      } catch {
        // default owed
      }

      const collected =
        batchIndex === 0
          ? 0
          : batchIndex >= BATCH_STATES.indexOf('delivered') && pIdx === 0
          ? owed
          : batchIndex >= 1 && pIdx === 0
          ? owed
          : batchIndex >= 4
          ? Number((owed * 0.5).toFixed(2))
          : 0;

      await db
        .update(batchParticipants)
        .set({ totalOwedUsd: owed, collectedUsd: collected })
        .where(eq(batchParticipants.id, p.id));
    }
  }
}

export async function seedFulfilmentDatabase(): Promise<{
  seeded: boolean;
  batchCount: number;
}> {
  const [existing] = await db.select({ value: count() }).from(batches);
  if ((existing?.value ?? 0) > 0) {
    await backfillExistingDemoFinancials();
    await seedDemoIntakeQueue();
    return { seeded: false, batchCount: existing.value };
  }

  const retentionDate = fiveYearsFromNow();

  for (let idx = 0; idx < BATCH_STATES.length; idx += 1) {
    const state: BatchState = BATCH_STATES[idx];
    const sup = SUPPLIERS[idx % SUPPLIERS.length];
    const numStr = String(idx + 1).padStart(2, '0');
    const batchRef = `HPB-2612-${numStr}`;

    const departureDate =
      state === 'awaiting_inbound'
        ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
        : new Date(Date.now() + (10 - idx) * 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10);

    const estWt = 4.5 + idx * 0.4;
    const estFreight = Math.round(estWt * 32);
    const hasCustoms = idx >= BATCH_STATES.indexOf('entry_filed');
    const isReleased = idx >= BATCH_STATES.indexOf('released');
    const stageEnteredAt =
      state === 'in_clearance' ? daysAgo(6) : state === 'awaiting_funds' ? daysAgo(4) : daysAgo(1);

    const [batch] = await db
      .insert(batches)
      .values({
        batchRef,
        supplier: sup.supplier,
        shipFromRegion: sup.region,
        temperatureRegime: sup.temp,
        destinationCity: idx % 4 === 3 ? 'Entebbe' : 'Kampala',
        hazardClass: sup.temp === 'minus80' ? 'UN1845' : 'standard',
        state,
        departureDate,
        carrier: sup.region === 'EU' ? 'DHL' : 'FEDEX',
        masterAwb:
          idx >= BATCH_STATES.indexOf('dispatched')
            ? `${sup.region === 'EU' ? 'DHL' : 'FDX'}-8842-${numStr}90`
            : '',
        estimatedChargeableWtKg: estWt,
        actualBilledChargeableWtKg:
          state === 'splitting' || state === 'closed' ? Number((estWt * 1.26).toFixed(2)) : null,
        freightEstimateUsd: estFreight,
        actualAirFreightUsd:
          state === 'splitting' || state === 'closed' ? Math.round(estFreight * 1.26) : null,
        customsEntryFeeUsd: 45,
        clearingAgentFeeUsd: 55,
        perLineCustomsUsd: 5,
        consolidatorHandlingUsd: 20,
        serviceFeePerParticipantUsd: 15,
        customsEntryNumber: hasCustoms ? `EBB-C402-${2600 + idx}` : '',
        customsEntryFiledAt: hasCustoms ? daysAgo(idx === 9 ? 6 : 2).toISOString().slice(0, 10) : '',
        customsDocsSubmittedJson: hasCustoms
          ? JSON.stringify([
              'Master Air Waybill',
              'Consolidated Commercial Invoice',
              'Packing List & Temperature Cert',
              'URA Form C-Entry Declaration',
            ])
          : '[]',
        customsPendingAction:
          state === 'in_clearance'
            ? 'Officials are verifying an import permit for one kit.'
            : state === 'entry_filed'
            ? 'Customs officers are reviewing the paperwork at Entebbe.'
            : isReleased
            ? 'Cleared by customs.'
            : 'Preparing arrival paperwork.',
        expectedReleaseText: new Date(Date.now() + Math.max(1, 14 - idx) * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10),
        customsHoldThresholdDays: 5,
        freightVarianceBandPct: 15,
        isDemo: true,
        stageEnteredAt,
      })
      .returning();

    for (let s = 0; s < idx; s += 1) {
      const fromS = BATCH_STATES[s];
      const toS = BATCH_STATES[s + 1];
      const transitionDate =
        toS === 'in_clearance' && state === 'in_clearance'
          ? daysAgo(6)
          : daysAgo(Math.max(1, idx - s));
      await db.insert(stateTransitions).values({
        batchId: batch.id,
        fromState: fromS,
        toState: toS,
        actor: s === 0 ? 'finance@helixpool' : 'ops@helixpool',
        note: `Completed ${fromS} -> ${toS}`,
        notificationFired: true,
        createdAt: transitionDate,
      });
    }

    const p1Lab = DEMO_LAB_DIRECTORY[idx % DEMO_LAB_DIRECTORY.length];
    const p2Lab = DEMO_LAB_DIRECTORY[(idx + 1) % DEMO_LAB_DIRECTORY.length];
    const participantsMeta = [
      { ...p1Lab, wt: Number((estWt * 0.45).toFixed(2)), suffix: 'A' },
      { ...p2Lab, wt: Number((estWt * 0.55).toFixed(2)), suffix: 'B' },
    ];

    const createdParticipants: Array<{ id: number; lineIds: number[]; name: string; inst: string; wt: number }> = [];

    for (let pIdx = 0; pIdx < participantsMeta.length; pIdx += 1) {
      const pm = participantsMeta[pIdx];
      const token = `tok_${batchRef.toLowerCase()}_${pm.suffix.toLowerCase()}_9f2${idx}`;
      const freightShare = Number(((estFreight * pm.wt) / estWt).toFixed(2));
      const fixedShare = 60;
      const perLineShare = 10;
      const serviceFee = 15;
      const netPayable = Number((freightShare + fixedShare + perLineShare + serviceFee).toFixed(2));
      const collectedUsd =
        idx === 0
          ? 0
          : idx >= BATCH_STATES.indexOf('delivered') && pIdx === 0
          ? netPayable
          : idx >= 1 && pIdx === 0
          ? netPayable
          : idx >= 4
          ? Number((netPayable * 0.5).toFixed(2))
          : 0;

      const immutableComponents: ImmutableAllocationComponents = {
        participantRef: `HP-2612-${idx + 1}${pIdx + 1}`,
        institution: pm.institution,
        name: pm.name,
        batchRef,
        chargeableWtKg: pm.wt,
        lineCount: 2,
        freightShareUsd: freightShare,
        fixedShareUsd: fixedShare,
        perLineShareUsd: perLineShare,
        specialChargesUsd: 0,
        specialChargesNote: '',
        serviceFeeUsd: serviceFee,
        creditsAppliedUsd: 0,
        netPayableUsd: netPayable,
        generatedAtIso: new Date().toISOString(),
      };

      const [participant] = await db
        .insert(batchParticipants)
        .values({
          batchId: batch.id,
          participantRef: immutableComponents.participantRef,
          name: pm.name,
          institution: pm.institution,
          email: pm.email,
          whatsapp: pm.whatsapp,
          trackingToken: token,
          chargeableWtKg: pm.wt,
          lineCount: 2,
          allocationComponentsJson: JSON.stringify(immutableComponents),
          totalOwedUsd: netPayable,
          collectedUsd,
        })
        .returning();

      const subStateForIdx =
        idx <= 2
          ? 'expected'
          : idx === 3
          ? pIdx === 0
            ? 'packed'
            : 'shipped_by_supplier'
          : 'packed';

      const [line1] = await db
        .insert(inboundParcels)
        .values({
          batchId: batch.id,
          participantId: participant.id,
          lineRef: `L-${numStr}-${pIdx + 1}A`,
          supplier: sup.supplier,
          supplierSku: `${sup.supplier.toUpperCase()}-104`,
          description:
            sup.temp === 'minus20'
              ? 'Q5 High-Fidelity Polymerase Master Mix (500 rxn)'
              : sup.temp === '4C'
              ? 'ELISA Diagnostic Antibody Conjugate Kit'
              : 'Custom PCR Primers 25 nmol desalted (set of 6)',
          productCategory: sup.temp === 'minus20' ? 'enzyme' : 'standard_oligo',
          quantity: 1,
          unitPriceUsd: 145,
          temperatureRegime: sup.temp,
          estWeightG: Math.round(pm.wt * 500),
          estDimsCmJson: '{"l":22,"w":16,"h":10}',
          actualWeightG: subStateForIdx === 'packed' ? Math.round(pm.wt * 505) : null,
          subState: subStateForIdx,
          carrierTrackingNumber: idx >= 3 ? `1Z999AA101${idx}${pIdx}` : '',
        })
        .returning();

      const [line2] = await db
        .insert(inboundParcels)
        .values({
          batchId: batch.id,
          participantId: participant.id,
          lineRef: `L-${numStr}-${pIdx + 1}B`,
          supplier: sup.supplier,
          supplierSku: `${sup.supplier.toUpperCase()}-209`,
          description:
            sup.temp === 'minus20'
              ? 'PrimeTime Dual-Labelled TaqMan qPCR Probe'
              : 'DNase/RNase-free Molecular Grade Buffer Tubes',
          productCategory: sup.temp === 'minus20' ? 'modified_oligo' : 'plasticware',
          quantity: 2,
          unitPriceUsd: 88,
          temperatureRegime: sup.temp,
          estWeightG: Math.round(pm.wt * 500),
          estDimsCmJson: '{"l":20,"w":14,"h":8}',
          actualWeightG: subStateForIdx === 'packed' ? Math.round(pm.wt * 500) : null,
          subState: subStateForIdx,
          carrierTrackingNumber: idx >= 3 ? `1Z999AA101${idx}${pIdx}` : '',
        })
        .returning();

      createdParticipants.push({
        id: participant.id,
        lineIds: [line1.id, line2.id],
        name: pm.name,
        inst: pm.institution,
        wt: pm.wt,
      });

      const receiptText = renderImmutableAllocationReceiptText(immutableComponents);
      const allocKey = `${batchRef}/allocation-${participant.participantRef}.txt`;
      const allocSize = storeDocumentObject(allocKey, Buffer.from(receiptText, 'utf8'));

      await db.insert(batchDocuments).values([
        {
          batchId: batch.id,
          participantId: participant.id,
          docType: 'allocation_breakdown',
          title: `Component-Wise Cost Allocation (${participant.participantRef})`,
          fileName: `${batchRef}-${participant.participantRef}-allocation.txt`,
          mimeType: 'text/plain',
          storageKey: allocKey,
          sizeBytes: allocSize,
          immutablePayloadJson: JSON.stringify(immutableComponents),
          retentionUntil: retentionDate,
          uploadedBy: 'system',
        },
        {
          batchId: batch.id,
          participantId: participant.id,
          docType: 'supplier_invoice',
          title: `${sup.supplier} Supplier Commercial Invoice`,
          fileName: `${batchRef}-${participant.participantRef}-supplier-invoice.txt`,
          mimeType: 'text/plain',
          storageKey: `${batchRef}/sup-inv-${participant.participantRef}.txt`,
          sizeBytes: storeDocumentObject(
            `${batchRef}/sup-inv-${participant.participantRef}.txt`,
            Buffer.from(
              `Supplier Invoice Record\nSupplier: ${sup.supplier}\nLab: ${pm.institution}\nBatch: ${batchRef}\n`,
              'utf8'
            )
          ),
          immutablePayloadJson: '{}',
          retentionUntil: retentionDate,
          uploadedBy: 'ops@helixpool',
        },
      ]);

      await db.insert(notificationLogs).values({
        batchId: batch.id,
        participantId: participant.id,
        eventKey: `state_${state}`,
        channel: 'whatsapp',
        recipient: pm.whatsapp,
        messageBody: `Update for ${pm.name}: your shipment is currently in progress (${state.replace(
          /_/g,
          ' '
        )}).`,
        deliveryStatus: 'adapter_preview',
        providerMessageId: `seed_wa_${idx}_${pIdx}`,
      });
    }

    if (idx >= BATCH_STATES.indexOf('dispatched')) {
      const awbKey = `${batchRef}/master-awb.txt`;
      await db.insert(batchDocuments).values({
        batchId: batch.id,
        participantId: null,
        docType: 'master_air_waybill',
        title: 'Shipping Paperwork',
        fileName: `${batchRef}-shipping-paperwork.txt`,
        mimeType: 'text/plain',
        storageKey: awbKey,
        sizeBytes: storeDocumentObject(
          awbKey,
          Buffer.from(
            `Master Air Waybill\nBatch: ${batchRef}\nCarrier: ${batch.carrier}\nAWB: ${batch.masterAwb}\nDestination: Entebbe\n`,
            'utf8'
          )
        ),
        immutablePayloadJson: '{}',
        retentionUntil: retentionDate,
        uploadedBy: 'ops@helixpool',
      });
    }

    if (hasCustoms) {
      const entryKey = `${batchRef}/customs-entry.txt`;
      await db.insert(batchDocuments).values({
        batchId: batch.id,
        participantId: null,
        docType: 'customs_entry',
        title: 'Customs Declaration',
        fileName: `${batchRef}-customs-declaration.txt`,
        mimeType: 'text/plain',
        storageKey: entryKey,
        sizeBytes: storeDocumentObject(
          entryKey,
          Buffer.from(
            `Uganda Revenue Authority Customs Entry\nEntry No: ${batch.customsEntryNumber}\nFiled: ${batch.customsEntryFiledAt}\nBatch: ${batchRef}\n`,
            'utf8'
          )
        ),
        immutablePayloadJson: '{}',
        retentionUntil: retentionDate,
        uploadedBy: 'clearing@helixpool',
      });
    }

    if (sup.temp !== 'ambient') {
      const targetTemp = sup.temp === '4C' ? 4.2 : -19.5;
      const isExcursionBatch = state === 'in_transit';
      for (let h = 12; h >= 0; h -= 1) {
        const spike = isExcursionBatch && (h === 5 || h === 4);
        const tempC = spike ? 6.4 : Number((targetTemp + (h % 3) * 0.4 - 0.3).toFixed(1));
        await db.insert(temperatureLogs).values({
          batchId: batch.id,
          recordedAt: new Date(Date.now() - h * 2 * 3600 * 1000),
          tempC,
          sensorId: `SENS-${batchRef}`,
          isExcursion: spike,
        });
      }
    }

    if (state === 'awaiting_inbound') {
      const p2 = createdParticipants[1];
      await db.insert(fulfilmentExceptions).values({
        batchId: batch.id,
        type: 'LATE_SUPPLIER_ITEM',
        state: 'open',
        affectedLineIdsJson: JSON.stringify([p2.lineIds[0]]),
        affectedParticipantIdsJson: JSON.stringify([p2.id]),
        openedBy: 'system',
        metadataJson: JSON.stringify({
          departureDate,
          recommendedResolution: 'proceed_without',
        }),
        plainLanguageSummary:
          'We are waiting for one item from the supplier. We are shipping the rest of your order on schedule and moving that item to the next run.',
      });
    } else if (state === 'consolidated') {
      const p1 = createdParticipants[0];
      await db.insert(fulfilmentExceptions).values({
        batchId: batch.id,
        type: 'SHORT_SHIPMENT',
        state: 'open',
        affectedLineIdsJson: JSON.stringify([p1.lineIds[1]]),
        affectedParticipantIdsJson: JSON.stringify([p1.id]),
        openedBy: 'staff',
        metadataJson: JSON.stringify({
          expected: '2 boxes of buffer tubes',
          received: '1 box of buffer tubes',
        }),
        plainLanguageSummary:
          'The supplier sent one box of buffer tubes instead of two. We are arranging a credit or a replacement on the next shipment.',
      });
    } else if (state === 'landed') {
      const p1 = createdParticipants[0];
      await db.insert(fulfilmentExceptions).values({
        batchId: batch.id,
        type: 'WRONG_ITEM',
        state: 'investigating',
        affectedLineIdsJson: JSON.stringify([p1.lineIds[0]]),
        affectedParticipantIdsJson: JSON.stringify([p1.id]),
        openedBy: 'staff',
        metadataJson: JSON.stringify({
          expected: 'Q5 Polymerase 500 rxn',
          received: 'Q5 Polymerase 100 rxn',
        }),
        plainLanguageSummary:
          'The supplier packed a smaller size than you ordered. We are arranging a replacement or a credit for the difference.',
      });
    } else if (state === 'in_clearance') {
      await db.insert(fulfilmentExceptions).values({
        batchId: batch.id,
        type: 'CUSTOMS_HOLD',
        state: 'open',
        affectedLineIdsJson: JSON.stringify(createdParticipants.flatMap((p) => p.lineIds)),
        affectedParticipantIdsJson: JSON.stringify(createdParticipants.map((p) => p.id)),
        openedBy: 'system',
        metadataJson: JSON.stringify({
          daysInClearance: 6,
          entryNumber: `EBB-C402-${2600 + idx}`,
        }),
        plainLanguageSummary:
          'Your order is held in customs at Entebbe while officials verify an import permit. Our clearing agent is following up daily.',
        lastEscalatedAt: daysAgo(1),
      });
    } else if (state === 'in_transit') {
      const p1 = createdParticipants[0];
      await db.insert(fulfilmentExceptions).values({
        batchId: batch.id,
        type: 'TEMPERATURE_EXCURSION',
        state: 'open',
        affectedLineIdsJson: JSON.stringify(p1.lineIds),
        affectedParticipantIdsJson: JSON.stringify([p1.id]),
        openedBy: 'system',
        metadataJson: JSON.stringify({
          durationMinutes: 42,
          maxTempC: 6.4,
        }),
        plainLanguageSummary:
          'Your package warmed briefly during an airport transfer. We are checking with the supplier whether the reagents are still fine before we deliver them.',
      });
    } else if (state === 'delivered') {
      const p2 = createdParticipants[1];
      await db.insert(fulfilmentExceptions).values({
        batchId: batch.id,
        type: 'DAMAGE_CLAIM',
        state: 'open',
        affectedLineIdsJson: JSON.stringify([p2.lineIds[0]]),
        affectedParticipantIdsJson: JSON.stringify([p2.id]),
        openedBy: 'participant',
        metadataJson: JSON.stringify({
          claimDescription: 'Outer tube rack arrived cracked at corner; reagent vials intact.',
          photoFileName: 'damage-photo-claim.txt',
        }),
        plainLanguageSummary:
          'We received your damage report and are checking on a replacement or credit.',
      });
    } else if (state === 'splitting') {
      await db.insert(fulfilmentExceptions).values({
        batchId: batch.id,
        type: 'FREIGHT_VARIANCE',
        state: 'open',
        affectedLineIdsJson: JSON.stringify(createdParticipants.flatMap((p) => p.lineIds)),
        affectedParticipantIdsJson: JSON.stringify(createdParticipants.map((p) => p.id)),
        openedBy: 'system',
        metadataJson: JSON.stringify({
          estimatedChargeableWtKg: estWt,
          actualBilledChargeableWtKg: Number((estWt * 1.26).toFixed(2)),
          variancePct: 26,
          bandPct: 15,
        }),
        plainLanguageSummary:
          'The airline charged more than expected for this flight. A small adjustment will be applied to your next order.',
      });
    }

    if (state === 'closed') {
      const p1 = createdParticipants[0];
      await db.insert(participantCredits).values({
        batchId: batch.id,
        participantId: p1.id,
        amountUsd: -18.4,
        reason: 'Airline weight adjustment applied to next order',
        status: 'available',
      });
    }
  }

  await seedDemoIntakeQueue();
  return { seeded: true, batchCount: BATCH_STATES.length };
}
