/**
 * Ugandan distributors to contact first, from public pages read on 30 December 2026. Neither has agreed
 * to anything. Staff must speak to them, check each proof and record their agreement before approval.
 */
const INQABA = 'https://inqababiotec.co.za/2022/07/18/inqaba-biotec-opens-its-doors-in-uganda/';
export const STARTER_DISTRIBUTORS = [
  {
    name: 'Inqaba Biotec East Africa, Uganda', city: 'Kampala', countries: ['Uganda'], website: 'https://inqababiotec.co.za',
    about: 'Molecular biology reagents, oligos, plastics, equipment and instrument service.',
    notes: 'Not contacted yet. Their page says they represent these brands in sub-Saharan Africa. Ask for the letter that covers Uganda.',
    brands: ['Eppendorf', 'New England Biolabs', 'Zymo Research'].map((brand) => ({ brand, proof: `Their own page: ${INQABA}` })),
  },
  {
    name: 'Medisell Uganda', city: 'Kampala', countries: ['Uganda'], website: '', about: '',
    notes: 'Not contacted yet. Our supplier directory lists them for Miltenyi Biotec in Uganda. Confirm with Miltenyi.',
    brands: [{ brand: 'Miltenyi Biotec', proof: 'HelixPool supplier directory, checked 28 December 2026. Confirm on the Miltenyi site.' }],
  },
];
