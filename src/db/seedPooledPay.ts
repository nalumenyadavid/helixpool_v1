import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { buyingPools, catalogProducts, suppliers } from './schema.ts';

function daysFromNowIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const DEMO_SUPPLIERS = [
  {
    name: 'Integrated DNA Technologies (IDT)',
    region: 'US',
    category: 'Oligos & Gene Fragments',
    leadTimeDays: 6,
    reliabilityScore: 98.4,
    minOrderUsd: 180,
    contactEmail: 'orders-ea@idt-demo.example.test',
    contactPhone: '+1-319-555-0142',
    verified: true,
    description: 'Primary supplier for custom PCR primers, TaqMan probes, and gBlocks gene fragments.',
    isDemo: true,
  },
  {
    name: 'New England Biolabs (NEB)',
    region: 'US',
    category: 'Enzymes & PCR Reagents',
    leadTimeDays: 7,
    reliabilityScore: 97.9,
    minOrderUsd: 350,
    contactEmail: 'export@neb-demo.example.test',
    contactPhone: '+1-978-555-0184',
    verified: true,
    description: 'High-fidelity polymerases, restriction enzymes, and RNA/DNA library prep kits.',
    isDemo: true,
  },
  {
    name: 'Eurofins Genomics EU',
    region: 'EU',
    category: 'Sequencing & Primers',
    leadTimeDays: 8,
    reliabilityScore: 95.8,
    minOrderUsd: 240,
    contactEmail: 'eu-desk@eurofins-demo.example.test',
    contactPhone: '+49-8092-555-012',
    verified: true,
    description: 'European oligo synthesis, Sanger sequencing panels, and custom qPCR assays.',
    isDemo: true,
  },
  {
    name: 'Twist Bioscience',
    region: 'US',
    category: 'Synthetic DNA & Target Capture',
    leadTimeDays: 10,
    reliabilityScore: 96.5,
    minOrderUsd: 400,
    contactEmail: 'ea-bio@twist-demo.example.test',
    contactPhone: '+1-415-555-0190',
    verified: true,
    description: 'Clonal genes, multiplexed oligo pools, and NGS exome enrichment panels.',
    isDemo: true,
  },
  {
    name: 'Thermo Fisher Scientific (Eppendorf / Invitrogen)',
    region: 'EU',
    category: 'Consumables & Extraction Kits',
    leadTimeDays: 9,
    reliabilityScore: 94.7,
    minOrderUsd: 300,
    contactEmail: 'kampala-channel@thermo-demo.example.test',
    contactPhone: '+31-20-555-0166',
    verified: true,
    description: 'Filter pipette tips, spin-column extraction kits, nuclease-free water, and PPE.',
    isDemo: true,
  },
];

export async function seedPooledPayData(): Promise<void> {
  const [supCount] = await db.select({ value: count() }).from(suppliers);
  if ((supCount?.value ?? 0) === 0) {
    for (const sup of DEMO_SUPPLIERS) {
      await db.insert(suppliers).values(sup).onConflictDoNothing();
    }
  }

  const allSuppliers = await db.select().from(suppliers);
  const supByName = new Map(allSuppliers.map((s) => [s.name, s]));

  const [prodCount] = await db.select({ value: count() }).from(catalogProducts);
  if ((prodCount?.value ?? 0) === 0) {
    const idt = supByName.get('Integrated DNA Technologies (IDT)');
    const neb = supByName.get('New England Biolabs (NEB)');
    const eurofins = supByName.get('Eurofins Genomics EU');
    const twist = supByName.get('Twist Bioscience');
    const thermo = supByName.get('Thermo Fisher Scientific (Eppendorf / Invitrogen)');

    const demoProducts = [
      idt && {
        supplierId: idt.id,
        sku: 'IDT-PRIM-25NM',
        name: 'Custom DNA Primer Pair (25 nmol, desalted)',
        category: 'Oligos & Gene Fragments',
        description: 'Lyophilized forward & reverse primer pair suitable for standard and diagnostic PCR.',
        temperatureRegime: 'ambient',
        unitPriceUsd: 18,
        bulkPriceUsd: 12.5,
        minPoolQty: 20,
        unitLabel: 'pair',
        inStock: true,
        isDemo: true,
      },
      idt && {
        supplierId: idt.id,
        sku: 'IDT-GBLK-500BP',
        name: 'gBlocks Gene Fragment (500 bp, 500 ng)',
        category: 'Oligos & Gene Fragments',
        description: 'Double-stranded sequence-verified synthetic DNA fragment for cloning and standards.',
        temperatureRegime: 'ambient',
        unitPriceUsd: 109,
        bulkPriceUsd: 86,
        minPoolQty: 8,
        unitLabel: 'fragment',
        inStock: true,
        isDemo: true,
      },
      neb && {
        supplierId: neb.id,
        sku: 'NEB-M0492S',
        name: 'Q5 High-Fidelity 2X Master Mix (100 rxns)',
        category: 'Enzymes & PCR Reagents',
        description: 'Ultra-low error rate hot-start PCR master mix shipped on frozen gel packs.',
        temperatureRegime: 'minus20',
        unitPriceUsd: 168,
        bulkPriceUsd: 132,
        minPoolQty: 10,
        unitLabel: 'kit',
        inStock: true,
        isDemo: true,
      },
      neb && {
        supplierId: neb.id,
        sku: 'NEB-E7645S',
        name: 'NEBNext Ultra II DNA Library Prep (24 rxns)',
        category: 'Enzymes & PCR Reagents',
        description: 'Complete NGS library preparation kit for Illumina sequencing workflows.',
        temperatureRegime: 'minus20',
        unitPriceUsd: 690,
        bulkPriceUsd: 545,
        minPoolQty: 5,
        unitLabel: 'kit',
        inStock: true,
        isDemo: true,
      },
      eurofins && {
        supplierId: eurofins.id,
        sku: 'EUF-PROBE-FAM',
        name: 'Dual-Labeled qPCR Probe (FAM/BHQ1, 100 nmol)',
        category: 'Sequencing & Primers',
        description: 'HPLC-purified hydrolysis probe for real-time viral load and pathogen assays.',
        temperatureRegime: '4C',
        unitPriceUsd: 124,
        bulkPriceUsd: 92,
        minPoolQty: 10,
        unitLabel: 'tube',
        inStock: true,
        isDemo: true,
      },
      twist && {
        supplierId: twist.id,
        sku: 'TWT-OLIGO-POOL',
        name: 'Precision Oligo Pool (2,000 sequences)',
        category: 'Synthetic DNA & Target Capture',
        description: 'Uniformly synthesized multiplexed oligonucleotide pool for CRISPR or capture.',
        temperatureRegime: 'ambient',
        unitPriceUsd: 420,
        bulkPriceUsd: 335,
        minPoolQty: 4,
        unitLabel: 'pool',
        inStock: true,
        isDemo: true,
      },
      thermo && {
        supplierId: thermo.id,
        sku: 'TF-EXT-50PREP',
        name: 'Spin-Column Viral RNA/DNA Extraction Kit (50 preps)',
        category: 'Consumables & Extraction Kits',
        description: 'Rapid silica-membrane purification kit compatible with serum and swab samples.',
        temperatureRegime: 'ambient',
        unitPriceUsd: 215,
        bulkPriceUsd: 162,
        minPoolQty: 12,
        unitLabel: 'kit',
        inStock: true,
        isDemo: true,
      },
      thermo && {
        supplierId: thermo.id,
        sku: 'TF-TIPS-200F',
        name: 'Low-Retention Filter Pipette Tips 200 µL (10 racks)',
        category: 'Consumables & Extraction Kits',
        description: 'Sterile, RNase/DNase-free barrier tips for molecular biology benches.',
        temperatureRegime: 'ambient',
        unitPriceUsd: 78,
        bulkPriceUsd: 54,
        minPoolQty: 15,
        unitLabel: 'case',
        inStock: true,
        isDemo: true,
      },
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    for (const p of demoProducts) {
      await db.insert(catalogProducts).values(p).onConflictDoNothing();
    }
  }

  const [poolCount] = await db.select({ value: count() }).from(buyingPools);
  if ((poolCount?.value ?? 0) === 0) {
    const prods = await db.select().from(catalogProducts);
    const bySku = new Map(prods.map((p) => [p.sku, p]));

    const p1 = bySku.get('NEB-M0492S');
    const p2 = bySku.get('IDT-PRIM-25NM');
    const p3 = bySku.get('TF-EXT-50PREP');
    const p4 = bySku.get('EUF-PROBE-FAM');

    const demoPools = [
      p1 && {
        poolCode: 'POOL-NEB-Q5-01',
        productId: p1.id,
        title: 'Kampala Q5 Master Mix −20°C Pool (Demo)',
        targetQty: 10,
        currentQty: 7,
        unitPriceUsd: p1.unitPriceUsd,
        bulkPriceUsd: p1.bulkPriceUsd,
        targetAmountUsd: 10 * p1.bulkPriceUsd,
        fundedAmountUsd: 7 * p1.bulkPriceUsd,
        deadlineDate: daysFromNowIso(6),
        status: 'open',
        notes: 'Consolidates into weekly cold-chain flight to Entebbe. 3 kits still open to unlock $132/kit rate.',
        isDemo: true,
      },
      p2 && {
        poolCode: 'POOL-IDT-PRM-02',
        productId: p2.id,
        title: 'Makerere & UVRI Custom Primer Pool (Demo)',
        targetQty: 20,
        currentQty: 20,
        unitPriceUsd: p2.unitPriceUsd,
        bulkPriceUsd: p2.bulkPriceUsd,
        targetAmountUsd: 20 * p2.bulkPriceUsd,
        fundedAmountUsd: 20 * p2.bulkPriceUsd,
        deadlineDate: daysFromNowIso(2),
        status: 'funded',
        notes: 'Bulk price tier unlocked! Ready for operator lock and dispatch.',
        isDemo: true,
      },
      p3 && {
        poolCode: 'POOL-TF-EXT-03',
        productId: p3.id,
        title: 'East Africa Diagnostic Extraction Kit Pool (Demo)',
        targetQty: 12,
        currentQty: 5,
        unitPriceUsd: p3.unitPriceUsd,
        bulkPriceUsd: p3.bulkPriceUsd,
        targetAmountUsd: 12 * p3.bulkPriceUsd,
        fundedAmountUsd: 5 * p3.bulkPriceUsd,
        deadlineDate: daysFromNowIso(11),
        status: 'open',
        notes: 'Saves $53 per kit against solo import pricing.',
        isDemo: true,
      },
      p4 && {
        poolCode: 'POOL-EUF-PRB-04',
        productId: p4.id,
        title: 'Eurofins 4°C qPCR Probe Consolidation (Demo)',
        targetQty: 10,
        currentQty: 4,
        unitPriceUsd: p4.unitPriceUsd,
        bulkPriceUsd: p4.bulkPriceUsd,
        targetAmountUsd: 10 * p4.bulkPriceUsd,
        fundedAmountUsd: 4 * p4.bulkPriceUsd,
        deadlineDate: daysFromNowIso(9),
        status: 'open',
        notes: 'EU origin batch clearing through Entebbe on chilled gel packs.',
        isDemo: true,
      },
    ].filter((x): x is NonNullable<typeof x> => Boolean(x));

    for (const pool of demoPools) {
      await db.insert(buyingPools).values(pool).onConflictDoNothing();
    }
  }
}

export async function ensureProductExists(id: number) {
  const [prod] = await db
    .select()
    .from(catalogProducts)
    .where(eq(catalogProducts.id, id))
    .limit(1);
  return prod || null;
}
