/** Turn a pasted list, quotation or spreadsheet into draft items with Gemini. A person checks every line. */
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import JSZip from 'jszip';
import { PoolError, text, type Body } from './http.ts';

const PARSER_SYSTEM_INSTRUCTION = `You extract laboratory reagent orders into structured line items. You are parsing input from research scientists in East Africa, which may be a vendor shopping cart, a quotation PDF, an email thread, a bare list of DNA primer sequences, or a plain-language description.

For primer or oligo sequence lists: each distinct sequence is ONE line item. Infer scale and purification from context if stated, otherwise assume 25 nmol desalted.

Estimate temperature_regime from product knowledge: enzymes, polymerases, ligases, antibodies and nucleotides are minus20. Competent cells are minus80. Most primers, plasticware and buffers are ambient. If genuinely unsure, return 'unknown' — never guess.

Estimate weight and dimensions from typical packaging for that product class, including packaging, not just contents. A tube of primers ships in a padded envelope; a kit ships in a box.

Set permit_likely true for plasmids, vectors, synthetic constructs, cell lines, and anything derived from a pathogen.

Set confidence below 0.7 whenever you are inferring rather than reading. List every assumption in ambiguities. It is far better to flag uncertainty than to guess confidently — a wrong temperature classification destroys reagents.`;

const VALID_CATEGORIES = new Set([
  'standard_oligo',
  'modified_oligo',
  'gene_fragment',
  'enzyme',
  'kit',
  'plasticware',
  'chemical',
  'antibody',
  'other',
]);

const VALID_TEMPS = new Set([
  'ambient',
  '4C',
  'minus20',
  'minus80',
  'dry_ice',
  'unknown',
]);

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function escapeCsvCell(val: string): string {
  if (/[",\n\r]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

async function extractTextFromXlsxBuffer(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const unpacked = Object.values(zip.files).reduce((n, f) => n + ((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (unpacked > 60_000_000) throw new Error('The workbook is too large when unpacked.');
  const sharedStrings: string[] = [];

  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siMatches = ssXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [];
      const joined = tMatches
        .map((t) => decodeXmlEntities(t.replace(/<t\b[^>]*>|<\/t>/g, '')))
        .join('');
      sharedStrings.push(joined);
    }
  }

  const sheetNames = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort();

  if (sheetNames.length === 0) {
    throw new Error('No worksheets found inside the uploaded .xlsx file.');
  }

  const sections: string[] = [];
  for (const sheetPath of sheetNames.slice(0, 5)) {
    const sheetXml = await zip.file(sheetPath)!.async('string');
    const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];
    const csvLines: string[] = [];

    for (const rowXml of rowMatches.slice(0, 300)) {
      const cells: string[] = [];
      const cellMatches = rowXml.match(/<c\b[^>]*(?:\/>|>[\s\S]*?<\/c>)/g) || [];
      for (const cellXml of cellMatches) {
        const refMatch = cellXml.match(/\br="([A-Z]+\d+)"/i);
        const typeMatch = cellXml.match(/\bt="([^"]+)"/i);
        const cellType = typeMatch ? typeMatch[1] : '';
        const colIdx = refMatch ? colRefToIndex(refMatch[1]) : cells.length;
        while (cells.length < colIdx) cells.push('');

        let value = '';
        if (cellType === 'inlineStr') {
          const isText = cellXml.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [];
          value = isText
            .map((t) => decodeXmlEntities(t.replace(/<t\b[^>]*>|<\/t>/g, '')))
            .join('');
        } else {
          const vMatch = cellXml.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : '';
          if (cellType === 's') {
            const idx = Number(rawVal);
            value =
              Number.isInteger(idx) && sharedStrings[idx] !== undefined
                ? sharedStrings[idx]
                : rawVal;
          } else {
            value = rawVal;
          }
        }
        cells[colIdx] = escapeCsvCell(value.trim());
      }
      if (cells.some((c) => c.length > 0)) {
        csvLines.push(cells.join(','));
      }
    }

    if (csvLines.length > 0) {
      sections.push(`--- Sheet: ${path.basename(sheetPath)} ---\n${csvLines.join('\n')}`);
    }
  }

  return sections.join('\n\n') || 'Empty workbook.';
}

export function sanitizeParsedItems(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100).map((item) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawDims = (obj.est_dims_cm && typeof obj.est_dims_cm === 'object'
      ? obj.est_dims_cm
      : {}) as Record<string, unknown>;

    const cat = String(obj.product_category || 'other');
    const temp = String(obj.temperature_regime || 'unknown');
    const qtyNum = Number(obj.quantity);
    const unitPriceRaw = obj.unit_price_usd;
    const unitPrice =
      unitPriceRaw === null || unitPriceRaw === undefined || unitPriceRaw === ''
        ? null
        : Number.isFinite(Number(unitPriceRaw))
        ? Math.max(0, Number(unitPriceRaw))
        : null;
    const weightG = Number(obj.est_weight_g);
    const leadDays = Number(obj.est_vendor_lead_time_days);
    const conf = Number(obj.confidence);
    const l = Number(rawDims.l);
    const w = Number(rawDims.w);
    const h = Number(rawDims.h);

    const ambiguities = Array.isArray(obj.ambiguities)
      ? obj.ambiguities.map((a) => String(a).trim()).filter(Boolean)
      : [];

    return {
      supplier: String(obj.supplier || 'unknown').trim() || 'unknown',
      supplier_sku:
        obj.supplier_sku === null || obj.supplier_sku === undefined
          ? ''
          : String(obj.supplier_sku).trim(),
      description: String(obj.description || 'Unspecified laboratory item').trim(),
      product_category: VALID_CATEGORIES.has(cat) ? cat : 'other',
      quantity: Number.isFinite(qtyNum) && qtyNum > 0 ? Math.round(qtyNum) : 1,
      unit_price_usd: unitPrice,
      temperature_regime: VALID_TEMPS.has(temp) ? temp : 'unknown',
      hazard_class:
        obj.hazard_class === null || obj.hazard_class === undefined
          ? 'standard'
          : String(obj.hazard_class).trim() || 'standard',
      est_weight_g: Number.isFinite(weightG) && weightG > 0 ? Math.round(weightG) : 100,
      est_dims_cm: {
        l: Number.isFinite(l) && l > 0 ? Math.round(l * 10) / 10 : 15,
        w: Number.isFinite(w) && w > 0 ? Math.round(w * 10) / 10 : 10,
        h: Number.isFinite(h) && h > 0 ? Math.round(h * 10) / 10 : 5,
      },
      est_vendor_lead_time_days:
        Number.isFinite(leadDays) && leadDays >= 0 ? Math.round(leadDays) : 5,
      permit_likely: Boolean(obj.permit_likely),
      confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0.5,
      ambiguities,
    };
  });
}

const lineItemSchema = {
  type: Type.OBJECT,
  properties: {
    supplier: { type: Type.STRING },
    supplier_sku: { type: Type.STRING, nullable: true },
    description: { type: Type.STRING },
    product_category: {
      type: Type.STRING,
      enum: [
        'standard_oligo',
        'modified_oligo',
        'gene_fragment',
        'enzyme',
        'kit',
        'plasticware',
        'chemical',
        'antibody',
        'other',
      ],
    },
    quantity: { type: Type.NUMBER },
    unit_price_usd: { type: Type.NUMBER, nullable: true },
    temperature_regime: {
      type: Type.STRING,
      enum: ['ambient', '4C', 'minus20', 'minus80', 'dry_ice', 'unknown'],
    },
    hazard_class: { type: Type.STRING, nullable: true },
    est_weight_g: { type: Type.NUMBER },
    est_dims_cm: {
      type: Type.OBJECT,
      properties: {
        l: { type: Type.NUMBER },
        w: { type: Type.NUMBER },
        h: { type: Type.NUMBER },
      },
      required: ['l', 'w', 'h'],
    },
    est_vendor_lead_time_days: { type: Type.NUMBER },
    permit_likely: { type: Type.BOOLEAN },
    confidence: { type: Type.NUMBER },
    ambiguities: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'supplier',
    'supplier_sku',
    'description',
    'product_category',
    'quantity',
    'unit_price_usd',
    'temperature_regime',
    'hazard_class',
    'est_weight_g',
    'est_dims_cm',
    'est_vendor_lead_time_days',
    'permit_likely',
    'confidence',
    'ambiguities',
  ],
};

export const canReadFiles = () => Boolean(process.env.GEMINI_API_KEY);
const MAX_FILE_CHARS = 8_000_000;

export async function parseOrder(body: Body) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new PoolError(503, 'Reading files is not switched on yet. You can paste the list or type the items.');

  const rawText = text(body, 'rawText', 60_000);
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  const file = body.file && typeof body.file === 'object' ? (body.file as Body) : null;
  if (file && typeof file.dataBase64 === 'string' && file.dataBase64) {
    if (file.dataBase64.length > MAX_FILE_CHARS) throw new PoolError(413, 'That file is too large. The limit is 5 MB.');
    const name = text(file, 'name', 180) || 'upload';
    const buf = Buffer.from(file.dataBase64, 'base64');
    const ext = path.extname(name).toLowerCase();
    if (ext === '.pdf' && buf.subarray(0, 5).toString('latin1') === '%PDF-') {
      parts.push({ inlineData: { mimeType: 'application/pdf', data: buf.toString('base64') } });
    } else if (ext === '.xlsx') {
      const sheet = await extractTextFromXlsxBuffer(buf).catch(() => {
        throw new PoolError(400, 'We could not open that spreadsheet. Save it as .xlsx and try again.');
      });
      parts.push({ text: `Spreadsheet:\n${sheet.slice(0, 45_000)}` });
    } else if (ext === '.csv' || ext === '.txt') {
      parts.push({ text: `Text file:\n${buf.toString('utf8').slice(0, 45_000)}` });
    } else {
      throw new PoolError(400, 'Use a PDF, .xlsx, .csv or .txt file.');
    }
  }
  if (!rawText && parts.length === 0) throw new PoolError(400, 'Paste the order or attach a file.');
  parts.push({ text: rawText ? `Order text:\n${rawText}` : 'Read every reagent line in the file.' });

  try {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } });
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        systemInstruction: PARSER_SYSTEM_INSTRUCTION,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: { type: Type.ARRAY, items: lineItemSchema },
      },
    });
    return { items: sanitizeParsedItems(JSON.parse((response.text ?? '[]').trim())) };
  } catch (err) {
    console.error('Order reading failed:', err);
    throw new PoolError(502, 'We could not read that automatically. Paste the list or type the items instead.');
  }
}
