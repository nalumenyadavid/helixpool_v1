/** A lab's basket before it is sent: storage, permits and price for each line. Shared by server and demo. */
import type { BusinessConfig } from './business.ts';
import { guessTax } from './landedCost.ts';
import { billableGrams, classifyItem, packageLabel, planPackages, type Dimensions, type Hazard, type PlanItem, type ShareBy, type Temperature } from './poolingEngine.ts';
import { estimateOrder } from './poolView.ts';
import { findSupplier, supplierKey } from './supplierMatching.ts';
import { permitsFor, type EndUse } from './ugandaPermits.ts';

export interface BasketLine {
  supplierName: string; productName: string; sku: string; quantity: number; unitPriceUsd: number | null;
  unitWeightG: number | null; dims: Dimensions | null; temperature: Temperature; hazard: Hazard; endUse: EndUse; note: string;
}
export interface OpenPool { supplierId: number; poolCode: string; closesAt: string; items: PlanItem[] }
type Supplier = { id: number; name: string };
type Aliases = Parameters<typeof findSupplier>[2];

export function priceBasket(input: {
  lines: BasketLine[]; suppliers: Supplier[]; aliases: Aliases; pools: OpenPool[];
  config: BusinessConfig; shareBy: ShareBy; withholdingExempt: boolean;
}) {
  const { config } = input;
  const lines = input.lines.map((line) => {
    const c = classifyItem({ productName: line.productName, declaredTemperature: line.temperature, declaredHazard: line.hazard });
    const supplier = line.supplierName ? findSupplier(line.supplierName, input.suppliers, input.aliases) : undefined;
    const tax = guessTax(line.productName);
    const unitWeightG = line.unitWeightG ?? c.suggestedWeightG;
    const plan = planPackages([{ id: 0, hazard: c.hazard, lanes: c.lanes, grams: billableGrams({ unitWeightG, quantity: 1, dims: line.dims }) }]);
    return {
      supplierId: supplier?.id ?? null,
      supplierName: supplier?.name ?? line.supplierName,
      supplierOpen: !supplier || config.launchSupplierIds.length === 0 || config.launchSupplierIds.includes(supplier.id),
      temperature: c.temperature, hazard: c.hazard, packageLabel: packageLabel(plan.packages[0].key),
      reasons: c.reasons, care: c.care, reviewReasons: c.reviewReasons, unitWeightG,
      dutyPct: tax.dutyPct, taxNote: tax.note,
      permits: permitsFor({ productName: line.productName, endUse: line.endUse, hazard: c.hazard }),
    };
  });
  const groups = new Map<string, number[]>();
  lines.forEach((l, i) => {
    if (l.supplierName) groups.set(supplierKey(l.supplierName), [...(groups.get(supplierKey(l.supplierName)) ?? []), i]);
  });
  return {
    lines,
    groups: [...groups.values()].map((indexes) => {
      const first = lines[indexes[0]];
      const pool = input.pools.find((p) => p.supplierId === first.supplierId);
      return {
        supplierName: first.supplierName,
        known: first.supplierId !== null,
        closesAt: pool?.closesAt ?? null,
        ...estimateOrder(
          indexes.map((i) => ({ ...input.lines[i], temperature: lines[i].temperature, hazard: lines[i].hazard, unitWeightG: lines[i].unitWeightG, dutyPct: lines[i].dutyPct })),
          pool?.items ?? [], config, input.shareBy, input.withholdingExempt
        ),
      };
    }),
  };
}
export type BasketEstimate = ReturnType<typeof priceBasket>;
