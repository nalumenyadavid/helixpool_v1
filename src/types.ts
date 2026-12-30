export type TemperatureRegime = 'ambient' | '4C' | 'minus20' | 'minus80' | 'dry_ice' | 'unknown';

export interface IntakeLineItemDto {
  id: number;
  requestId: number;
  supplier: string;
  supplierSku: string;
  description: string;
  productCategory: string;
  quantity: number;
  unitPriceUsd: number | null;
  temperatureRegime: TemperatureRegime;
  hazardClass: string;
  estWeightG: number;
  dimsCm: { l: number; w: number; h: number };
  estVendorLeadTimeDays: number;
  permitLikely: boolean;
  confidence: number;
  ambiguities: string[];
  approved: boolean;
  sealedBatchId: number | null;
  /** Code of the weekly pool this line was sent to, if any. */
  pooledInto: string | null;
}

export interface IntakeRequestDto {
  id: number;
  name: string;
  email: string;
  whatsapp: string;
  institution: string;
  deliveryCity: string;
  neededByDate: string;
  flexibleCheapest: boolean;
  rawText: string;
  status: string;
  isDemo: boolean;
  createdAt: string;
  lineItems: IntakeLineItemDto[];
}
