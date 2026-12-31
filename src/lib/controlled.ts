/**
 * Materials that only approved labs and approved sellers may order or supply: things that can grow, code for
 * something dangerous, burn, poison or irradiate. Guidance and a gate inside HelixPool, never a legal clearance.
 * Approvals are recorded by our staff from papers the institution holds, and they end on a date.
 */
import type { SeqDetails } from './sequence.ts';
import { ruleWords } from './sequence.ts';

export const APPROVAL_KINDS = ['biosafety', 'chemicals', 'radiation', 'diagnostic'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export interface ApprovalInfo { title: string; holder: string; authority: string; website: string; asks: string }
export const APPROVALS: Record<ApprovalKind, ApprovalInfo> = {
  biosafety: {
    title: 'Biosafety: living and genetic material',
    holder: 'The institution has a biosafety committee or a registered laboratory, and a named person responsible for it.',
    authority: 'Uganda National Council for Science and Technology (UNCST)', website: 'https://www.uncst.go.ug',
    asks: 'Your institution’s biosafety committee approval or laboratory registration, its number, who issued it and when it ends.',
  },
  chemicals: {
    title: 'Controlled and hazardous chemicals',
    holder: 'The institution may hold and use controlled chemicals, and keeps the records the law asks for.',
    authority: 'Department of Occupational Safety and Health, with NDA for precursors', website: 'https://www.mglsd.go.ug',
    asks: 'Your chemical handling licence or permit, its number, who issued it and when it ends.',
  },
  radiation: {
    title: 'Radioactive material',
    holder: 'The institution is licensed to hold radioactive material and has a radiation protection officer.',
    authority: 'Atomic Energy Council', website: 'https://www.atomiccouncil.go.ug',
    asks: 'Your Atomic Energy Council authorisation, its number and when it ends.',
  },
  diagnostic: {
    title: 'Testing patients or animals',
    holder: 'The laboratory is licensed or accredited to test patients or animals.',
    authority: 'National Drug Authority, with the Ministry of Health', website: 'https://www.nda.or.ug',
    asks: 'Your laboratory licence or accreditation for diagnostic work, its number and when it ends.',
  },
};

/** One approval an institution or a seller holds. Our staff record it; it ends on its own date. */
export interface Approval {
  id: number;
  /** Which side holds it. */
  holder: 'lab' | 'seller';
  holderId: number;
  kind: ApprovalKind;
  /** The person responsible, and their position. */
  person: string; role: string;
  authority: string; reference: string; expiresOn: string;
  fileId: number;
  status: 'pending' | 'approved' | 'declined';
  note: string; checkedOn: string; remindedAt: string; createdAt: string;
}
export const approvalLive = (a: Pick<Approval, 'status' | 'expiresOn'>, on: string) => a.status === 'approved' && (!a.expiresOn || a.expiresOn >= on);
export const approvalEndsSoon = (a: Pick<Approval, 'status' | 'expiresOn'>, on: string, days = 30) =>
  a.status === 'approved' && a.expiresOn !== '' && a.expiresOn >= on && a.expiresOn <= new Date(Date.parse(on) + days * 86_400_000).toISOString().slice(0, 10);
export const liveKinds = (approvals: Approval[], on: string) => new Set(approvals.filter((a) => approvalLive(a, on)).map((a) => a.kind));

/** Words that say an item is, or carries, something that can cause disease. Our staff look at these by hand. */
const SERIOUS = /\b(?:pathogens?|toxins?|select agents?|risk group ?[34]|rg[34]|bsl-?[34]|biosafety level ?[34]|infectious|virulen\w*|clinical isolates?|patient samples?|hemorrhagic|haemorrhagic)\b/i;
/** Permits already worked out for the item map onto the approval a lab must hold. */
const FROM_PERMIT: Record<string, [ApprovalKind, string]> = {
  gmo: ['biosafety', 'it is living or genetically modified material'],
  plasmid: ['biosafety', 'it is genetic material that can be put into a living cell'],
  radioactive: ['radiation', 'it is radioactive'],
  chemical: ['chemicals', 'it is a controlled or hazardous chemical'],
  precursor: ['chemicals', 'it is a chemical that can be used to make a controlled substance'],
  'nda-diagnostic': ['diagnostic', 'it is used to test patients or animals'],
  'nda-medicine': ['diagnostic', 'it is a medicine or a product for use on patients'],
};

export interface ControlledItem { productName: string; note?: string; permitIds: string[]; seq?: Pick<SeqDetails, 'kind' | 'fields'> | null }
export interface Control {
  /** What the lab and the seller must both hold. */
  kinds: ApprovalKind[];
  /** True when a person on our team must look at the item before it goes anywhere. */
  review: boolean;
  why: string[];
}
/** What this item needs before anyone may ask for it or supply it. */
export function controlFor(item: ControlledItem): Control {
  const text = `${item.productName} ${item.note ?? ''}${ruleWords(item.seq as SeqDetails | null | undefined)}`;
  const kinds = new Set<ApprovalKind>();
  const why: string[] = [];
  for (const id of item.permitIds) {
    const [kind, reason] = FROM_PERMIT[id] ?? [];
    if (kind && !kinds.has(kind)) { kinds.add(kind); why.push(reason!); }
  }
  const danger = item.seq?.fields.risk;
  if (danger === 'Yes' || danger === 'Not sure') {
    kinds.add('biosafety');
    why.push(danger === 'Yes' ? 'you said it comes from, or codes for part of, a pathogen or a toxin' : 'you are not sure whether it comes from a pathogen or a toxin');
  }
  const serious = SERIOUS.test(text);
  if (serious && !kinds.has('biosafety')) { kinds.add('biosafety'); why.push('the item names a pathogen, a toxin or a high containment level'); }
  return { kinds: APPROVAL_KINDS.filter((k) => kinds.has(k)), review: serious || danger === 'Yes' || danger === 'Not sure', why };
}

/** What stops this item from being sent, for a lab holding these approvals. Empty means it may go. */
export function controlGaps(control: Control, held: Set<ApprovalKind>): ApprovalKind[] {
  return control.kinds.filter((k) => !held.has(k));
}
export const controlLine = (control: Control) =>
  control.kinds.length === 0 ? '' : `Only approved institutions may order this: ${control.kinds.map((k) => APPROVALS[k].title.toLowerCase()).join(', ')}.`;

/** The words a seller sees, so they can check the buyer themselves as their own rules require. */
export function buyerStatement(control: Control, held: Set<ApprovalKind>, institution: string): string {
  if (control.kinds.length === 0) return '';
  const shown = control.kinds.filter((k) => held.has(k)).map((k) => APPROVALS[k].title.toLowerCase());
  return shown.length
    ? `HelixPool has seen ${institution}'s own papers for: ${shown.join(', ')}. Check the buyer yourself as your own rules require.`
    : `${institution} has no approval recorded with us for this item.`;
}
