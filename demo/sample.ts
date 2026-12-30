/** Made-up labs, companies, orders and prices. The suppliers are real companies, without their contacts. */
import { SUPPLIER_DIRECTORY } from '../src/lib/supplierDirectory';
import type { Tools } from './server';

export const LABS = [
  { id: 1, email: 'asha@example.test', fullName: 'Dr Asha Demo', businessName: 'Lakeview Primer Lab', phone: '+256 700 000 001', tin: '1000000001', orders: 'has quotes to compare' },
  { id: 2, email: 'ben@example.test', fullName: 'Dr Ben Demo', businessName: 'Riverside Genetics', phone: '+256 700 000 002', tin: '1000000002', orders: 'waiting for quotes' },
  { id: 3, email: 'chen@example.test', fullName: 'Dr Chen Demo', businessName: 'Lakeside Diagnostics', phone: '+256 700 000 003', tin: '', orders: 'needs a permit' },
];

export const BUSINESS = {
  company: { name: 'HelixPool (demo)', address: 'Kampala', tin: '', phone: '+256 700 000 000', email: 'hello@example.test', contactName: 'Demo team', dataProtectionNo: '' },
  importer: { name: 'Sample Importer Ltd', address: 'Plot 1, Sample Road, Kampala', tin: '1000000000', phone: '', email: '', vatRegistered: true },
  forwarder: { name: 'Sample Forwarder', address: 'Sample street 1, Frankfurt, Germany' },
  clearingAgent: { name: 'Sample Clearing Agent', licenceNo: 'SAMPLE-1', licenceExpires: '2099-12-31' },
};
export const PAY_TO = 'Sample Bank, Kampala\nSample Importer Ltd\nAccount 000 000 000';

const NAMED = [
  { name: 'Thermo Fisher Scientific', country: 'USA', type: 'Reagents', sells: 'Enzymes, primers, chemicals, plastics and extraction kits.' },
  { name: 'Integrated DNA Technologies (IDT)', country: 'USA', type: 'Primers', sells: 'Custom PCR primers, probes and gene fragments.' },
  { name: 'New England Biolabs (NEB)', country: 'USA', type: 'Enzymes', sells: 'Polymerases, restriction enzymes and library prep kits.' },
];
export const DIRECTORY = [...NAMED, ...SUPPLIER_DIRECTORY].map((s, i) => ({
  id: 11 + i, name: s.name, region: s.country, category: s.type, description: s.sells, contactEmail: '', contactPhone: '', approved: true,
}));

const line = (id: number, supplier: string, description: string, quantity: number, unitPriceUsd: number | null, estWeightG: number, ambiguities: string[]) => ({
  id, requestId: 81, supplier, supplierSku: '', description, productCategory: 'other', quantity, unitPriceUsd, temperatureRegime: 'minus20', hazardClass: 'standard',
  estWeightG, dimsCm: { l: 15, w: 10, h: 5 }, estVendorLeadTimeDays: 5, permitLikely: false, confidence: ambiguities.length ? 0.6 : 0.95, ambiguities, approved: false, sealedBatchId: null,
});
export const intakeRequest = (): Record<string, any> => ({
  id: 81, name: 'Dr Emi Demo', email: 'emi@example.test', whatsapp: '+256 700 000 005', institution: 'Eastgate Clinic Lab', deliveryCity: 'Entebbe', neededByDate: '',
  flexibleCheapest: true, status: 'pending_review', isDemo: true, createdAt: new Date().toISOString(),
  rawText: 'Hello, please order 2 vials of proteinase K from Invitrogen and one Q5 master mix from NEB. Thank you.',
  lineItems: [line(82, 'Invitrogen', 'Proteinase K, 1 vial', 2, 64, 60, []), line(83, 'NEB', 'Q5 High-Fidelity 2X Master Mix', 1, null, 150, ['The price was not given.'])],
});

export function seed(t: Tools) {
  t.rollPools();
  const research = { endUse: 'research' as const, quantity: 1 };

  // Three weeks ago, IDT: on its way, all papers ready
  const idt = t.order(1, { ...research, supplierName: 'IDT', productName: 'Custom DNA primers, 25 nmol, 10 tubes', unitPriceUsd: 60 });
  t.order(2, { ...research, supplierName: 'IDT', productName: 'Dual-labelled qPCR probe', unitPriceUsd: 124 });
  t.close(idt);
  t.readyToQuote(idt, 60, 45);
  t.advance(idt, 'payment_due');
  t.pay(idt, 1, true);
  t.pay(idt, 2, true);
  t.advance(idt, 'paid');
  t.update(idt, { supplierOrderRef: 'DEMO-4471', carrier: 'Sample Air', trackingNumber: 'DEMO-TRACK-1', clearing: t.steps(idt) });
  t.advance(idt, 'ordered');
  t.advance(idt, 'shipped');

  // Last week, New England Biolabs: final prices are out, one lab has paid
  const neb = t.order(1, { ...research, supplierName: 'NEB', productName: 'Q5 High-Fidelity Master Mix', unitPriceUsd: 168 });
  t.order(2, { ...research, supplierName: 'New England Biolabs', productName: 'EcoRI restriction enzyme', unitPriceUsd: 72 });
  t.close(neb);
  t.readyToQuote(neb, 150, 60);
  t.advance(neb, 'payment_due');
  t.pay(neb, 2, false);

  // Last week, GenScript: one item, waiting for the supplier's answer
  t.close(t.order(2, { ...research, supplierName: 'GenScript', productName: 'Gene insert, 500 bp', unitPriceUsd: 124 }));

  // This week, Thermo Fisher, under three spellings
  t.order(1, { ...research, supplierName: 'thermofischer', productName: 'Nuclease-free water, 500 mL', unitPriceUsd: 35 });
  t.order(2, { ...research, supplierName: 'Thermo Fisher', productName: 'Taq DNA polymerase, 500 U', unitPriceUsd: 140 });
  t.order(3, { quantity: 1, endUse: 'diagnostic', supplierName: 'Invitrogen', productName: 'Viral RNA extraction kit, 50 preps', unitPriceUsd: 215 });

  // Suppliers open on different days, so they close on different days
  t.state.pools.filter((p) => p.stage === 'open').forEach((p, i) => { p.closesAt = new Date(Date.now() + (3 + (i % 4)) * 86_400_000 - 3_600_000).toISOString(); });
}
