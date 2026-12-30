/**
 * European reagent and primer companies, plus BGI and GenScript, with a confirmed route into Africa:
 * their own office there, a distributor they name, or an African distributor that lists them.
 *
 * Checked on 28 December 2026. Emails are listed only where the company publishes them; the rest take
 * enquiries through their website. Being listed does not mean HelixPool has an agreement with the
 * company. Taking a company off this list removes it from the app at the next start-up, unless
 * someone has ordered from it.
 */
export const SUPPLIER_TYPES = ['Primers & DNA synthesis', 'Reagents & kits', 'Antibodies & cell biology'] as const;
export type SupplierType = (typeof SUPPLIER_TYPES)[number];

export interface DirectorySupplier {
  name: string;
  country: string;
  type: SupplierType;
  sells: string;
  /** Where in Africa it is sold, and by whom. */
  africa: string;
  website: string;
  email: string;
}

type Row = [name: string, country: string, sells: string, africa: string, website: string, email?: string];

const PRIMERS: Row[] = [
  ['BGI Genomics', 'China', 'Sequencing services and sequencing reagents. Ask BGI whether it can supply custom primers.', 'South Africa and Zambia (partner laboratory: Akili Labs)', 'en.genomics.cn', 'info@genomics.cn'],
  ['GenScript', 'China', 'Gene synthesis, primers, peptides, antibodies and proteins. Has a Netherlands office.', 'South Africa (Biocom Africa)', 'genscript.com', 'oligo@genscript.com'],
  ['Biolegio', 'Netherlands', 'Custom primers, qPCR probes and RNA oligos.', 'Morocco (Biotechnics Solution)', 'biolegio.com', 'info@biolegio.com'],
  ['LGC Biosearch Technologies', 'UK', 'Custom oligos, qPCR probes, PCR reagents and genotyping.', 'Algeria, Egypt and Ghana (Meslo)', 'biosearchtech.com'],
  ['Primerdesign', 'UK', 'qPCR detection kits, assays and master mixes.', 'South Africa, Tanzania, Rwanda, Egypt, Sudan and others (Celtic, Leek, Clinilab)', 'primerdesign.co.uk'],
];

const REAGENTS: Row[] = [
  ['A&A Biotechnology', 'Poland', 'DNA and RNA extraction kits, polymerases and enzymes.', 'Nigeria (Oak Scientifics)', 'aabiot.com', 'orders@aabiot.com'],
  ['biotechrabbit', 'Germany', 'PCR reagents, enzymes, ladders and cell-free protein synthesis.', 'Egypt (MB-Trade, IST) and Morocco (Omega Bio Gene)', 'biotechrabbit.com'],
  ['Macherey-Nagel', 'Germany', 'DNA and RNA purification, chromatography and rapid tests.', 'Kenya, Tanzania, Nigeria, South Africa, Egypt and others (local distributors)', 'mn-net.com'],
  ['Merck (Sigma-Aldrich)', 'Germany', 'Chemicals, biochemicals, reagents and custom oligos.', 'South Africa (own office)', 'sigmaaldrich.com'],
  ['Minerva Biolabs', 'Germany', 'Mycoplasma detection and contamination control.', 'South Africa (Lab & Scientific Equipment Company) and Morocco (Bioprocessing)', 'minerva-biolabs.com', 'order@minerva-biolabs.com'],
  ['Molzym', 'Germany', 'DNA-free PCR reagents and pathogen DNA extraction. Part of Bruker.', 'South Africa (Inqaba Biotec)', 'molzym.com', 'info.molzym@bruker.com'],
  ['PanReac AppliChem (ITW Reagents)', 'Spain', 'Laboratory chemicals and biochemicals.', 'Algeria (Prophelab)', 'itwreagents.com'],
  ['QIAGEN', 'Netherlands', 'DNA and RNA purification, PCR and digital PCR.', 'South Africa (own office)', 'qiagen.com'],
  ['Roche Life Science', 'Switzerland', 'qPCR and digital PCR systems and reagents.', 'Kenya, South Africa, Nigeria, Ghana, Egypt and others (Roche Diagnostics offices)', 'lifescience.roche.com'],
  ['SERVA Electrophoresis', 'Germany', 'Electrophoresis reagents and fine biochemicals.', 'Egypt, Sudan, Algeria, Tunisia and Morocco (GeneTech, BMS K. Europe and others)', 'serva.de'],
  ['Solis BioDyne', 'Estonia', 'Polymerases and PCR and qPCR master mixes.', 'Rwanda, Ghana, Nigeria, Cameroon, Senegal and others (Mediff, LabMart, FOWM and others)', 'solisbiodyne.com', 'orders@solisbiodyne.com'],
];

const ANTIBODIES: Row[] = [
  ['Abbexa', 'UK', 'Antibodies, proteins and ELISA kits.', 'South Africa and Nigeria (Biocom Africa), Ghana (Mursi Biosciences), Egypt and Morocco', 'abbexa.com'],
  ['Abcam', 'UK', 'Antibodies, proteins and assay kits.', 'South Africa (Biocom Africa)', 'abcam.com'],
  ['AdipoGen Life Sciences', 'Switzerland', 'Antibodies, ELISA kits, proteins and biochemicals.', 'South Africa (DivBio Science Africa) and Egypt', 'adipogen.com'],
  ['Agrisera', 'Sweden', 'Plant and algal antibodies.', 'South Africa and Nigeria (Biocom), Morocco (Hexabiogen)', 'agrisera.com'],
  ['antibodies-online', 'Germany', 'Antibodies, ELISA kits and proteins.', 'South Africa (Biocom Africa)', 'antibodies-online.com'],
  ['Biorbyt', 'UK', 'Antibodies, proteins, ELISA kits and small molecules.', 'South Africa (Jezreel Eduscience)', 'biorbyt.com', 'info@biorbyt.com'],
  ['BioVendor', 'Czech Republic', 'Immunoassays, recombinant proteins and antibodies.', 'South Africa (Biocom Africa)', 'biovendor.com', 'sales@biovendor.com'],
  ['Biowest', 'France', 'Fetal bovine serum and cell culture media.', 'South Africa (Celtic), Egypt (Genetech) and Morocco (Labo City Agdal)', 'biowest.net', 'biowest@biowest.net'],
  ['Capricorn Scientific', 'Germany', 'Sera, cell culture media and reagents.', 'South Africa (Whitehead Scientific, Biocom), Egypt and Tunisia', 'capricorn-scientific.com', 'info@capricorn-scientific.com'],
  ['EXBIO', 'Czech Republic', 'Flow cytometry antibodies and kits.', 'South Africa (Biocom Africa)', 'exbio.cz'],
  ['Hycult Biotech', 'Netherlands', 'Innate immunity antibodies, assays and proteins.', 'South Africa and Zimbabwe (Whitehead Scientific), Morocco (HexaBiogen)', 'hycultbiotech.com', 'info@hycultbiotech.com'],
  ['Miltenyi Biotec', 'Germany', 'Cell separation, flow cytometry and cell culture.', 'Uganda (Medisell), South Africa (Biocom Africa), Algeria and Morocco', 'miltenyibiotec.com'],
  ['PAN-Biotech', 'Germany', 'Cell culture media, sera, reagents and buffers.', 'South Africa (Biocom Africa)', 'pan-biotech.de', 'info@pan-biotech.de'],
];

const entries = (type: SupplierType, rows: Row[]): DirectorySupplier[] =>
  rows.map(([name, country, sells, africa, website, email = '']) => ({ name, country, type, sells, africa, website, email }));

export const SUPPLIER_DIRECTORY: DirectorySupplier[] = [
  ...entries('Primers & DNA synthesis', PRIMERS),
  ...entries('Reagents & kits', REAGENTS),
  ...entries('Antibodies & cell biology', ANTIBODIES),
];

const byName = new Map(SUPPLIER_DIRECTORY.map((s) => [s.name, s]));

/** The directory entry for a supplier, if it is listed. */
export const directoryEntry = (supplierName: string): DirectorySupplier | undefined => byName.get(supplierName);
