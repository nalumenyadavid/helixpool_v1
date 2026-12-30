/**
 * The marketplace shelf: items most molecular, microbiology and teaching labs buy again and again.
 * It names products, not offers. Prices appear only when a checked distributor has listed one.
 * Storage is the usual one; the seller's datasheet decides. Makers are common ones, not a full list.
 */
import type { Price } from './market.ts';
import { supplierKey } from './supplierMatching.ts';
import type { Hazard, Temperature } from './poolingEngine.ts';

export interface CatalogueItem {
  id: string; group: string; name: string; packs: string[]; temperature: Temperature; hazard: Hazard; makers: string[];
  /** Ways a price list may name it. Every word of one way must be there. */
  find: string[]; use: string;
}
const MAKERS: Record<string, string> = {
  N: 'New England Biolabs', T: 'Thermo Fisher Scientific', P: 'Promega', Q: 'QIAGEN', M: 'Merck (Sigma-Aldrich)', B: 'Bio-Rad', E: 'Eppendorf', Z: 'Zymo Research', R: 'Roche',
  G: 'Greiner Bio-One', S: 'Sarstedt', C: 'Corning', O: 'Oxoid (Thermo Fisher)', H: 'HiMedia', I: 'Integrated DNA Technologies', F: 'Eurofins Genomics', K: 'GenScript', W: 'Cytiva (Whatman)', D: 'BD',
};
const STORAGE: Record<string, Temperature> = { r: 'ambient', c: '4C', f: 'minus20', u: 'minus80' };
const HAZARD: Record<string, Hazard> = { '-': 'none', f: 'flammable', c: 'corrosive', t: 'toxic', o: 'oxidiser', b: 'biological' };

// name | pack sizes | storage and hazard | makers | ways to find it | what it is for
const SHELF: Record<string, string> = {
  'PCR and qPCR': `
Taq DNA polymerase | 250 U; 500 U; 1000 U | f- | NTPQM | taq | Routine PCR
Hot-start Taq DNA polymerase | 250 U; 500 U; 1000 U | f- | NTPQM | hot start; hotstar | Cleaner PCR with fewer side products
High-fidelity DNA polymerase | 100 U; 500 U | f- | NTRM | high fidelity; q5; phusion | Cloning and sequencing
PCR master mix, 2X | 100 reactions; 500 reactions | f- | NTPQ | pcr master mix; pcr mastermix | Ready mix, add primers and template
dNTP mix, 10 mM each | 0.2 mL; 1 mL | f- | NTPQM | dntp | PCR and reverse transcription
Magnesium chloride solution, 25 mM, PCR grade | 1.5 mL; 10 mL | f- | TPM | magnesium chloride 25; mgcl2 | Adjusting PCR
Nuclease-free water | 50 mL; 500 mL; 1 L | r- | TPQN | nuclease free water; rnase free water | PCR and RNA work
SYBR Green qPCR master mix, 2X | 200 reactions; 500 reactions | f- | NTPQBR | sybr green; sybr qpcr | qPCR with a dye
Probe qPCR master mix, 2X | 200 reactions; 500 reactions | f- | NTPQBR | probe qpcr; taqman | qPCR with a labelled probe
One-step RT-qPCR kit | 100 reactions; 500 reactions | f- | NTPQB | one step rt; 1-step rt | RNA targets in one tube
Reverse transcriptase | 2,000 U; 10,000 U | f- | NTPQR | reverse transcriptase; superscript | Making cDNA
cDNA synthesis kit | 50 reactions; 100 reactions | f- | NTPQBR | cdna | RNA to cDNA
Oligo(dT) primer | 1 vial | f- | NTP | oligo dt; oligo(dt) | cDNA from messenger RNA
Random hexamer primers | 1 vial | f- | NTP | random hexamer; random primer | cDNA from all RNA
RNase inhibitor | 2,000 U; 10,000 U | f- | NTPR | rnase inhibitor; ribolock; rnasin | Protects RNA`,
  'Primers and DNA synthesis': `
Custom DNA primer, desalted, 25 nmol | 1 primer; 2 primers; 10 primers | r- | IFTMK | primer 25 nmol; custom primer; custom oligo | You add the sequences when you order
Dual-labelled qPCR probe, 100 nmol | 1 probe | f- | IFTMK | labelled probe; labeled probe | You add the sequences and dyes when you order
Gene fragment, synthetic, up to 500 bp | 1 fragment | f- | IFTK | gene fragment; gblock | You add the sequence when you order
Gene synthesis, cloned in a plasmid | 1 gene | f- | TK | gene synthesis; synthetic gene | You add the sequence, vector and host when you order
siRNA duplex, custom | 1 duplex | f- | ITMK | sirna | Silencing a gene in cells
Guide RNA for CRISPR, custom | 1 guide | f- | ITK | sgrna; guide rna; crrna | Gene editing with Cas9
Plasmid from a collection or catalogue | 1 plasmid | f- | NTK | plasmid dna; cloning vector; expression vector | You name the plasmid when you order
Bacteriophage from a collection | 1 vial | c- | N | bacteriophage | You name the phage and its host when you order
Phage display library | 1 library | f- | N | phage display | Finding peptides that bind a target
16S rRNA universal primer pair (27F and 1492R) | 1 pair | f- | IFTM | 27f; 1492r | Bacterial identification`,
  'DNA and RNA extraction': `
Genomic DNA extraction kit, blood and tissue | 50 preps; 250 preps | r- | QTPZM | genomic dna; dna mini kit; dneasy | Blood, tissue and cells
Bacterial genomic DNA extraction kit | 50 preps; 250 preps | r- | QTPZM | bacterial dna | Bacterial cultures
Plasmid miniprep kit | 50 preps; 250 preps | r- | QTPZNM | miniprep; mini prep | Plasmid DNA from bacteria
PCR and gel clean-up kit | 50 preps; 250 preps | r- | QTPZN | gel extraction; pcr purification; clean up; cleanup | Before sequencing or cloning
Total RNA extraction kit | 50 preps; 250 preps | r- | QTPZN | rna mini; rna extraction; rneasy | Cells and tissue
Viral RNA extraction kit | 50 preps; 250 preps | r- | QTPZ | viral rna | Swabs, plasma and serum
RNA extraction reagent with phenol (TRIzol type) | 100 mL; 200 mL | ct | TMZ | trizol; tri reagent; qiazol | RNA from difficult samples
Proteinase K | 100 mg; 1 mL at 20 mg/mL | f- | NTPQMR | proteinase k | Digesting protein in lysates
RNase A | 100 mg; 1 mL at 10 mg/mL | f- | TPQM | rnase a | Removing RNA from DNA
DNase I, RNase-free | 1,000 U | f- | NTPQR | dnase i | Removing DNA from RNA
Lysozyme | 1 g; 10 g | f- | TMR | lysozyme | Opening bacterial cells
Phenol:chloroform:isoamyl alcohol, 25:24:1 | 100 mL; 400 mL | ct | TM | phenol chloroform | Manual DNA extraction
CTAB | 100 g; 500 g | rt | MT | ctab; hexadecyltrimethylammonium | Plant DNA extraction`,
  'Gels and electrophoresis': `
Agarose, molecular biology grade | 100 g; 500 g | r- | TPMBQ | agarose | DNA and RNA gels
Tris-acetate-EDTA (TAE) buffer, 50X | 1 L | r- | TMBP | tae | Running agarose gels
Tris-borate-EDTA (TBE) buffer, 10X | 1 L; 4 L | r- | TMBP | tbe | Running agarose and acrylamide gels
DNA ladder, 100 bp | 50 lanes; 100 lanes | f- | NTPB | 100 bp | Sizing small fragments
DNA ladder, 1 kb | 50 lanes; 100 lanes | f- | NTPB | 1 kb | Sizing larger fragments
DNA loading dye, 6X | 1 mL; 5 mL | r- | NTP | loading dye | Loading samples on gels
SYBR Safe type DNA gel stain, 10,000X | 400 µL | r- | T | sybr safe; gel stain; gelred | Seeing DNA with less hazard
Ethidium bromide solution, 10 mg/mL | 10 mL | rt | TMPB | ethidium | Seeing DNA in gels
Acrylamide:bis-acrylamide solution, 30% | 500 mL | ct | TMB | acrylamide | Protein gels
Ammonium persulfate (APS) | 10 g; 100 g | ro | TMB | ammonium persulfate; ammonium persulphate | Setting acrylamide gels
TEMED | 25 mL; 50 mL | rf | TMB | temed | Setting acrylamide gels
Tris-glycine-SDS running buffer, 10X | 1 L | r- | TMB | tris glycine | Protein gels
Protein ladder, prestained | 250 µL; 500 µL | f- | NTB | protein ladder; protein standard | Sizing proteins
Laemmli sample buffer | 10 mL; 30 mL | r- | BMT | laemmli | Loading protein samples
Coomassie Brilliant Blue stain | 10 g; 1 L | r- | TMB | coomassie | Staining protein gels`,
  'Cloning and enzymes': `
EcoRI restriction enzyme | 5,000 U; 10,000 U | f- | NTPR | ecori | Cutting DNA
HindIII restriction enzyme | 5,000 U; 10,000 U | f- | NTPR | hindiii | Cutting DNA
BamHI restriction enzyme | 5,000 U; 10,000 U | f- | NTPR | bamhi | Cutting DNA
T4 DNA ligase | 100 U; 20,000 U | f- | NTPR | t4 dna ligase | Joining DNA
TA cloning kit | 20 reactions | f- | TPN | ta cloning; t-easy | Cloning PCR products
Competent E. coli cells, DH5-alpha | 6 tubes; 20 tubes | ub | NTPZ | dh5; competent | Transformation
IPTG | 1 g; 5 g | f- | TMP | iptg | Inducing expression
X-Gal | 100 mg; 1 g | f- | TMP | x-gal; xgal | Blue and white screening`,
  'Antibiotics for selection': `
Ampicillin sodium salt | 5 g; 25 g | c- | TMR | ampicillin sodium | Selection in bacteria
Kanamycin sulfate | 5 g; 25 g | r- | TMR | kanamycin | Selection in bacteria
Chloramphenicol | 5 g; 25 g | rt | MT | chloramphenicol | Selection in bacteria
Tetracycline hydrochloride | 5 g; 25 g | f- | MT | tetracycline | Selection in bacteria
Streptomycin sulfate | 5 g; 25 g | c- | MT | streptomycin sul | Selection in bacteria`,
  'Microbiology media and tests': `
LB broth, powder | 500 g; 1 kg | r- | MTOH | lb broth; luria | Growing E. coli
LB agar, powder | 500 g; 1 kg | r- | MTH | lb agar | Plates for E. coli
Nutrient agar | 500 g | r- | OMHD | nutrient agar | General plates
Nutrient broth | 500 g | r- | OMHD | nutrient broth | General culture
Mueller-Hinton agar | 500 g | r- | OMHD | mueller hinton agar; mueller-hinton agar | Antibiotic sensitivity tests
MacConkey agar | 500 g | r- | OMHD | macconkey | Gut bacteria
Blood agar base | 500 g | r- | OMHD | blood agar | Add sterile blood
Mannitol salt agar | 500 g | r- | OMHD | mannitol salt | Staphylococcus
Sabouraud dextrose agar | 500 g | r- | OMHD | sabouraud | Fungi and yeasts
Potato dextrose agar | 500 g | r- | OMHD | potato dextrose | Plant fungi
XLD agar | 500 g | r- | OMHD | xld | Salmonella and Shigella
Tryptic soy broth | 500 g | r- | OMHD | tryptic soy broth; tryptone soya broth | General culture
Bacteriological agar | 500 g; 1 kg | r- | OMHD | bacteriological agar; agar no | Setting any medium
Tryptone | 500 g | r- | OMHD | tryptone | Making media
Yeast extract | 500 g | r- | OMHD | yeast extract | Making media
Antibiotic sensitivity discs | 5 x 50 discs | f- | OHDB | sensitivity disc; susceptibility disc; antimicrobial disc | State the antibiotic and strength in the note
Gram stain kit | 4 x 250 mL | rf | MHD | gram stain | Sorting bacteria
Ziehl-Neelsen stain kit | 3 x 250 mL | rf | MHD | ziehl | Acid-fast bacteria
Giemsa stain solution | 100 mL; 500 mL | rf | MTH | giemsa | Blood parasites
Methylene blue | 25 g; 100 g | r- | MTH | methylene blue | Staining cells
Crystal violet | 25 g; 100 g | rt | MTH | crystal violet | Staining bacteria and biofilm
Immersion oil for microscopy | 100 mL | r- | MT | immersion oil | 100X lens`,
  'Cell culture': `
DMEM, high glucose | 500 mL; 10 x 500 mL | c- | TMC | dmem | Growing animal cells
RPMI 1640 medium | 500 mL; 10 x 500 mL | c- | TMC | rpmi | Blood cells
Fetal bovine serum (FBS) | 50 mL; 500 mL | fb | TMC | fetal bovine; foetal bovine; fbs | Feeding animal cells
Penicillin-streptomycin solution, 100X | 100 mL | f- | TMC | penicillin streptomycin; penicillin-streptomycin; pen strep | Keeping bacteria out
Trypsin-EDTA, 0.25% | 100 mL; 500 mL | f- | TMC | trypsin | Lifting cells
L-glutamine, 200 mM | 100 mL | f- | TMC | glutamine | Media supplement
PBS, 1X, sterile | 500 mL; 10 x 500 mL | r- | TMC | pbs; phosphate buffered saline | Washing cells
DMSO, cell culture grade | 50 mL; 100 mL | r- | TM | dmso; dimethyl sulfoxide | Freezing cells
MTT reagent | 100 mg; 1 g | c- | TM | mtt | Cell viability
Trypan blue, 0.4% | 20 mL; 100 mL | rt | TMB | trypan | Counting live cells`,
  'Protein and immunoassay': `
Bovine serum albumin (BSA) | 10 g; 50 g; 100 g | c- | TMN | bovine serum albumin; bsa | Blocking and standards
BCA protein assay kit | 500 assays | r- | TM | bca | Measuring protein
Bradford reagent | 500 mL; 1 L | c- | BMT | bradford | Measuring protein
Tween 20 | 100 mL; 500 mL | r- | MTB | tween 20; tween-20 | Wash buffers
Triton X-100 | 100 mL; 500 mL | r- | MT | triton | Opening cells
TMB substrate for ELISA | 100 mL; 200 mL | c- | TMB | tmb | Colour in ELISA
PVDF membrane, 0.45 µm | 1 roll; 10 sheets | r- | MBTW | pvdf | Western blots
Nitrocellulose membrane, 0.45 µm | 1 roll; 10 sheets | rf | BTW | nitrocellulose | Western blots
Protease inhibitor cocktail | 1 mL; 20 tablets | c- | TMR | protease inhibitor | Protecting protein
Dithiothreitol (DTT) | 5 g; 25 g | c- | TMB | dithiothreitol; dtt | Reducing agent
Skimmed milk powder for blocking | 500 g | r- | MOB | skim milk; skimmed milk | Blocking blots`,
  'Buffers, salts and sugars': `
Tris base | 500 g; 1 kg | r- | TMPB | tris base; trizma | Most buffers
Tris hydrochloride | 500 g; 1 kg | r- | TMP | tris hydrochloride; tris-hcl | Buffers
EDTA disodium salt | 100 g; 500 g | r- | TMP | edta disodium; disodium edta | Buffers
Sodium chloride | 500 g; 1 kg; 5 kg | r- | MT | sodium chloride | Media and buffers
Potassium chloride | 500 g; 1 kg | r- | MT | potassium chloride | Buffers
Calcium chloride | 500 g | r- | MT | calcium chloride | Making competent cells
Magnesium sulfate | 500 g | r- | MT | magnesium sul | Media
Sodium acetate | 250 g; 500 g | r- | MT | sodium acetate | DNA precipitation
Sodium bicarbonate | 500 g; 1 kg | r- | MT | sodium bicarbonate; sodium hydrogen carbonate | Media and buffers
Sodium dodecyl sulfate (SDS) | 100 g; 500 g | rf | TMB | dodecyl sul; sds | Lysis and protein gels
Potassium dihydrogen phosphate | 500 g | r- | MT | potassium dihydrogen; potassium phosphate monobasic | Phosphate buffer
Disodium hydrogen phosphate | 500 g | r- | MT | disodium hydrogen; sodium phosphate dibasic | Phosphate buffer
PBS tablets | 50 tablets; 100 tablets | r- | TMO | pbs tablet | One tablet makes a set volume
HEPES | 100 g; 500 g | r- | TM | hepes | Buffers for cells
Glycine | 500 g; 1 kg | r- | TMB | glycine | Protein gels
D-glucose | 500 g; 1 kg | r- | MT | glucose; dextrose anhydrous | Media
Sucrose | 500 g; 1 kg | r- | MT | sucrose | Media and gradients
Glycerol | 500 mL; 1 L | r- | MT | glycerol | Freezing bacteria`,
  'Solvents, acids and bases': `
Ethanol, absolute, molecular biology grade | 500 mL; 2.5 L | rf | MT | ethanol absolute; absolute ethanol | DNA precipitation
Ethanol, 70% | 1 L; 5 L | rf | MT | ethanol 70; 70% ethanol | Cleaning surfaces
Isopropanol | 500 mL; 2.5 L | rf | MT | isopropanol; propan-2-ol; 2-propanol | DNA precipitation
Methanol | 1 L; 2.5 L | rf | MT | methanol | Fixing and extraction
Acetone | 1 L; 2.5 L | rf | MT | acetone | Cleaning and extraction
Chloroform | 500 mL; 2.5 L | rt | MT | chloroform | DNA and lipid extraction
Hexane | 1 L; 2.5 L | rf | MT | hexane | Extracting oils
Ethyl acetate | 1 L; 2.5 L | rf | MT | ethyl acetate | Plant extracts
Acetonitrile, HPLC grade | 1 L; 2.5 L | rf | MT | acetonitrile | HPLC
Glacial acetic acid | 500 mL; 2.5 L | rc | MT | acetic acid | Buffers and staining
Hydrochloric acid, 37% | 500 mL; 2.5 L | rc | MT | hydrochloric acid | Setting pH
Sulfuric acid, 95 to 98% | 500 mL; 2.5 L | rc | MT | sulfuric acid; sulphuric acid | Digestion and stopping ELISA
Nitric acid, 65% | 500 mL; 2.5 L | rc | MT | nitric acid | Metal analysis
Sodium hydroxide pellets | 500 g; 1 kg | rc | MT | sodium hydroxide | Setting pH
Hydrogen peroxide, 30% | 500 mL | ro | MT | hydrogen peroxide | Catalase test and assays
Formaldehyde solution, 37% | 500 mL; 1 L | rt | MT | formaldehyde; formalin | Fixing tissue`,
  'Plastics and consumables': `
PCR tubes, 0.2 mL, with flat caps | 1,000 tubes | r- | ETSG | pcr tube; 0.2 ml tube | Single tubes
PCR strips, 8 x 0.2 mL, with caps | 125 strips | r- | ETSB | pcr strip; 8-strip | Strips for PCR
PCR plates, 96 wells | 25 plates; 50 plates | r- | ETSB | 96 well pcr; pcr plate; 96-well pcr | Say which machine in the note
Optical film for qPCR plates | 100 sheets | r- | TBSE | optical adhesive; optical film; plate seal | Sealing qPCR plates
Microcentrifuge tubes, 1.5 mL | 500 tubes; 1,000 tubes | r- | ETSGC | 1.5 ml | Everyday tubes
Microcentrifuge tubes, 2 mL | 500 tubes; 1,000 tubes | r- | ETSG | 2 ml tube; 2.0 ml | Everyday tubes
Centrifuge tubes, 15 mL, sterile | 500 tubes | r- | TSGC | 15 ml | Falcon-type tubes
Centrifuge tubes, 50 mL, sterile | 500 tubes | r- | TSGC | 50 ml centrifuge; 50 ml tube; 50 ml conical | Falcon-type tubes
Pipette tips, 0.1 to 10 µL, with filter | 10 racks of 96 | r- | ETSG | tips 10; 10 µl tip; 10 ul | Clean PCR
Pipette tips, 2 to 200 µL, with filter | 10 racks of 96 | r- | ETSG | tips 200; 200 µl tip; 200 ul | Clean PCR
Pipette tips, 100 to 1,000 µL, with filter | 10 racks of 96 | r- | ETSG | tips 1000; 1000 µl tip; 1000 ul | Clean PCR
Pipette tips, 200 µL, no filter | 1,000 tips | r- | ETSG | yellow tip | Bags for refilling
Pipette tips, 1,000 µL, no filter | 1,000 tips | r- | ETSG | blue tip | Bags for refilling
Petri dishes, 90 mm, sterile | 500 dishes | r- | GSTC | petri | Agar plates
Cryogenic vials, 2 mL | 50 vials; 500 vials | r- | TGSC | cryo | Freezing samples
Cell culture flasks, T75, filter cap | 100 flasks | r- | TGSC | t75; 75 cm | Growing cells
Cell culture plates, 96 wells | 50 plates | r- | TGSC | culture plate 96; 96 well culture | Cell assays
ELISA plates, 96 wells, high binding | 50 plates | r- | TGSC | elisa plate | Immunoassays
Syringe filters, 0.22 µm, sterile | 50 filters | r- | MTWS | 0.22; 0.2 µm syringe | Sterile solutions
Filter paper, grade 1 | 100 circles | r- | WM | filter paper | Say the diameter in the note
Inoculating loops, 10 µL, sterile | 500 loops; 1,000 loops | r- | STG | inoculating loop; inoculation loop | Plating bacteria
Microscope slides, frosted end | 50 slides; 1,000 slides | r- | TC | microscope slide | Microscopy
Cover slips, 22 x 22 mm | 100 slips; 1,000 slips | r- | TC | cover slip; coverslip; cover glass | Microscopy
Sealing film, 10 cm x 38 m (Parafilm type) | 1 roll | r- | MT | parafilm; sealing film | Sealing plates and flasks`,
  'Safety and sample collection': `
Nitrile gloves, small | 100 gloves; 1,000 gloves | r- | | nitrile small | Powder-free
Nitrile gloves, medium | 100 gloves; 1,000 gloves | r- | | nitrile medium | Powder-free
Nitrile gloves, large | 100 gloves; 1,000 gloves | r- | | nitrile large | Powder-free
Autoclave tape | 1 roll | r- | | autoclave tape | Shows that a load was heated
Biohazard bags, autoclavable | 100 bags; 200 bags | r- | | biohazard bag | Waste
Blood collection tubes, EDTA, 4 mL | 100 tubes | r- | DGS | edta tube; edta blood; k2 edta; k3 edta | Whole blood
Blood collection tubes, serum, 5 mL | 100 tubes | r- | DGS | serum tube; clot activator | Serum
Sterile swabs in tubes | 100 swabs | r- | DST | swab | Collecting samples
Sodium hypochlorite solution | 1 L; 5 L | rc | MT | hypochlorite; bleach | Disinfection`,
};

export const GROUPS = Object.keys(SHELF);
export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const list = (text: string, by: string) => text.split(by).map((x) => x.trim()).filter(Boolean);
export const CATALOGUE: CatalogueItem[] = Object.entries(SHELF).flatMap(([group, rows]) => list(rows, '\n').map((row) => {
  const [name, packs, kind, makers, find, use] = row.split('|').map((x) => x.trim());
  return { id: slug(name), group, name, packs: list(packs, ';'), temperature: STORAGE[kind[0]], hazard: HAZARD[kind[1]], makers: [...makers].map((m) => MAKERS[m]), find: list(find, ';'), use };
}));

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9.%µ]+/g, ' ')} `;
/** Whether a price-list row is this kind of item. Whole words, so "tae" does not match "taeniae". */
export const isListed = (item: Pick<CatalogueItem, 'find'>, price: Pick<Price, 'productName'>) => {
  const text = plain(price.productName);
  return item.find.some((way) => plain(way).trim().split(' ').every((w) => text.includes(` ${w} `) || (w.length > 3 && text.includes(` ${w}`))));
};
export const searchShelf = (items: CatalogueItem[], query: string) => {
  const words = plain(query).trim().split(' ').filter(Boolean);
  return items.filter((i) => { const text = plain(`${i.name} ${i.use} ${i.group} ${i.makers.join(' ')} ${i.find.join(' ')}`); return words.every((w) => text.includes(w)); });
};
export const makes = (item: Pick<CatalogueItem, 'makers'>, brandKey: string) => item.makers.some((m) => supplierKey(m) === brandKey);
