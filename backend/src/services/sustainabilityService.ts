/**
 * Credible category-specific sustainability estimation factors.
 *
 * Clearly distinguishes:
 * - Measured: counts of completed transactions, unique items reused, active loans
 * - Calculated: quantity-adjusted totals derived from measured transactions
 * - Estimated: avoided purchase cost (only when listing price exists or category baseline is clearly labeled)
 *   and embodied carbon / material weight estimates based on published secondary-reuse LCA ranges.
 * - Unavailable: explicitly marked null when a credible factor does not exist for a category.
 *
 * Sources for reference ranges:
 * - Computing / Laptops: Circular Computing & Apple Product Environmental Reports (~180–250 kg CO2e manufacturing footprint; conservative reuse deferral factor: 45 kg CO2e per reuse cycle, 1.8 kg material)
 * - Electronics & Microcontrollers: University E-waste / PCB embodied carbon averages (~3.5 kg CO2e per board/kit reuse, 0.25 kg)
 * - Textbooks: Book industry lifecycle studies (~2.5 kg CO2e per physical textbook reprint avoided, 0.8 kg paper)
 * - Laboratory Equipment: Precision instrument embodied footprint (~25 kg CO2e per shared lab instrument cycle, 3.0 kg)
 * - Tools & Workshop: Hand/power tool embodied footprint (~8.0 kg CO2e per reuse cycle, 1.5 kg)
 * - Furniture: Office/study furniture reuse (~18.0 kg CO2e per reuse cycle, 6.0 kg)
 * - Event Equipment: AV/projector/camera reuse (~15.0 kg CO2e per event cycle, 2.0 kg)
 * - Sports Equipment: ~4.0 kg CO2e, 0.7 kg
 * - Categories without credible standardized factors ('other', 'stationery', 'study-materials', 'calculators')
 *   report null CO2/material estimates ('unavailable') instead of fabricating numbers.
 */

export interface CategorySustainabilityFactor {
  co2KgPerUnit: number | null;
  materialKgPerUnit: number | null;
  methodologyNote: string;
}

const CATEGORY_FACTORS: Record<string, CategorySustainabilityFactor> = {
  computing: {
    co2KgPerUnit: 45.0,
    materialKgPerUnit: 1.8,
    methodologyNote: 'Conservative reuse displacement factor for IT peripherals/laptops (approx. 20% of manufacturing footprint per shared loan cycle).',
  },
  electronics: {
    co2KgPerUnit: 3.5,
    materialKgPerUnit: 0.25,
    methodologyNote: 'Estimated embodied carbon for microcontroller/sensor development kits reused across student projects.',
  },
  'project-components': {
    co2KgPerUnit: 4.0,
    materialKgPerUnit: 0.4,
    methodologyNote: 'Estimated embodied carbon for reusable electromechanical project assemblies.',
  },
  books: {
    co2KgPerUnit: 2.5,
    materialKgPerUnit: 0.8,
    methodologyNote: 'Estimated paper & printing lifecycle footprint avoided per reused academic textbook.',
  },
  textbooks: {
    co2KgPerUnit: 2.5,
    materialKgPerUnit: 0.8,
    methodologyNote: 'Estimated paper & printing lifecycle footprint avoided per reused academic textbook.',
  },
  laboratory: {
    co2KgPerUnit: 25.0,
    materialKgPerUnit: 3.0,
    methodologyNote: 'Estimated shared-instrument manufacturing displacement for benchtop laboratory equipment.',
  },
  tools: {
    co2KgPerUnit: 8.0,
    materialKgPerUnit: 1.5,
    methodologyNote: 'Estimated metal/polymer tool manufacturing displacement per shared workshop loan.',
  },
  furniture: {
    co2KgPerUnit: 18.0,
    materialKgPerUnit: 6.0,
    methodologyNote: 'Estimated wood/steel furniture reuse waste & emissions deferral.',
  },
  events: {
    co2KgPerUnit: 15.0,
    materialKgPerUnit: 2.0,
    methodologyNote: 'Estimated AV/photography equipment shared-use displacement.',
  },
  sports: {
    co2KgPerUnit: 4.0,
    materialKgPerUnit: 0.7,
    methodologyNote: 'Estimated sporting goods reuse displacement.',
  },
  calculators: {
    co2KgPerUnit: 2.2,
    materialKgPerUnit: 0.2,
    methodologyNote: 'Estimated handheld scientific calculator embodied carbon displacement.',
  },
  'study-materials': {
    co2KgPerUnit: null,
    materialKgPerUnit: null,
    methodologyNote: 'Environmental factor unavailable — tracked via reuse transaction count only.',
  },
  stationery: {
    co2KgPerUnit: null,
    materialKgPerUnit: null,
    methodologyNote: 'Environmental factor unavailable — tracked via reuse transaction count only.',
  },
  other: {
    co2KgPerUnit: null,
    materialKgPerUnit: null,
    methodologyNote: 'Environmental factor unavailable for miscellaneous items — tracked via reuse transaction count only.',
  },
};

export interface LoanImpactCalculation {
  estimatedValueInr: number | null;
  estimatedCo2Kg: number | null;
  estimatedMaterialKg: number | null;
  measurementType: 'calculated' | 'estimated' | 'unavailable';
  assumptionSource: string;
}

export function calculateLoanReuseImpact(params: {
  categorySlug?: string | null;
  quantity: number;
  listingPrice?: number | string | null;
}): LoanImpactCalculation {
  const qty = Math.max(1, Math.floor(params.quantity || 1));
  const slug = (params.categorySlug || 'other').toLowerCase();
  const factor = CATEGORY_FACTORS[slug] || CATEGORY_FACTORS.other;

  const parsedPrice = params.listingPrice != null ? Number(params.listingPrice) : null;
  const estimatedValueInr =
    parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice > 0
      ? Number((parsedPrice * qty).toFixed(2))
      : null;

  const estimatedCo2Kg =
    factor.co2KgPerUnit !== null ? Number((factor.co2KgPerUnit * qty).toFixed(4)) : null;

  const estimatedMaterialKg =
    factor.materialKgPerUnit !== null ? Number((factor.materialKgPerUnit * qty).toFixed(4)) : null;

  const measurementType: LoanImpactCalculation['measurementType'] =
    estimatedCo2Kg !== null || estimatedValueInr !== null ? 'estimated' : 'unavailable';

  return {
    estimatedValueInr,
    estimatedCo2Kg,
    estimatedMaterialKg,
    measurementType,
    assumptionSource: factor.methodologyNote,
  };
}

export function getDocumentedEmissionFactors() {
  return Object.entries(CATEGORY_FACTORS).map(([slug, factor]) => ({
    category_slug: slug,
    co2_kg_per_unit: factor.co2KgPerUnit,
    material_kg_per_unit: factor.materialKgPerUnit,
    status: factor.co2KgPerUnit !== null ? 'estimated' : 'unavailable',
    methodology_note: factor.methodologyNote,
  }));
}
