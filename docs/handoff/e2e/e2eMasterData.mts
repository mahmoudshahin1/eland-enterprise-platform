// The master data seedMasters.mts writes to the e2e database (a name ending in _e2e), as plain data: no database,
// no imports, so scripts/e2eMasterData.test.ts can check it without one. Every row is an e2e row: material numbers,
// raw material codes, drum codes and instrument codes start with E2E- (the one approved catalog cable 91000070 is
// the e2e full-path cable and carries sourceBatch 'E2E').
//
// BOM consumption is in kg per metre of cable (uom 'kg', as the BOM import and 91000070 use it); each cable's BOM
// adds up to about its Cable Master weight (kg/km) / 1000. Costing done costs only kg lines: a line in another unit
// is left out of the cost and blocks Costing done.

export interface E2eCable {
  materialNumber: string;
  itemCode: string;
  customerCode: string;
  description: string;
  voltage: string;
  conductor: string;
  conductorSize: string;
  cores: string;
  coreColour: string;
  sheathColour: string;
  diameter: number;
  weight: number;
}

export interface E2eDrum {
  drumCode: string;
  drumType: string;
  description: string;
  flange: number;
  barrel: number;
  innerWidth: number;
  outerWidth: number;
  capacity: number;
  maxWeight: number;
  emptyDrumNetWeightKg: number;
  clearanceMm: number;
  unitPrice: number;
  priceCurrency: string;
}

export interface E2eRawMaterial {
  code: string;
  description: string;
  pricingCategory: 'MARKET_METAL_COPPER' | 'MARKET_METAL_ALUMINIUM' | 'STANDARD_RAW_MATERIAL';
  metalType: 'COPPER' | 'ALUMINIUM' | 'NONE';
  uom: string;
  /** USD per kg, stored as one APPROVED current price. */
  price: number;
}

export type E2eBomStage = 'CONDUCTOR' | 'INSULATION' | 'SCREEN' | 'SHEATH';

export interface E2eBomLine {
  rawMaterialCode: string;
  /** kg per metre of cable. */
  consumption: number;
  processStage: E2eBomStage;
}

export interface E2eMetalPrice {
  code: string;
  name: string;
  costingUsage: 'CABLE_COPPER' | 'CABLE_ALUMINIUM';
  /** LME cash ask, USD per tonne. */
  cashAsk: number;
}

/** The e2e Cable Master rows. Quotation qa of the e2e run reads NYY 4x50 and N2XSY 1x240 (steps/sales.mjs) and the
 * engineer adds H07RN-F 3G2.5 (steps/to.mjs); qb reads NA2XY 4x95; qd and qe read NYY 4x50 again. */
export const E2E_CABLES: E2eCable[] = [
  { materialNumber: 'E2E-NYY-4X50', itemCode: 'E2E-IC-001', customerCode: 'E2E-CC-001', description: 'NYY 0.6/1kV 4x50 sqmm Cu/PVC/PVC', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '50', cores: '4', coreColour: 'Brown, Black, Grey, Blue', sheathColour: 'Black', diameter: 32, weight: 2300 },
  { materialNumber: 'E2E-N2XSY-1X240', itemCode: 'E2E-IC-002', customerCode: 'E2E-CC-002', description: 'N2XSY 12/20kV 1x240 sqmm Cu/XLPE/CWS/PVC', voltage: '12/20 kV', conductor: 'Copper', conductorSize: '240', cores: '1', coreColour: 'Natural', sheathColour: 'Red', diameter: 38, weight: 3100 },
  { materialNumber: 'E2E-NA2XY-4X95', itemCode: 'E2E-IC-003', customerCode: 'E2E-CC-003', description: 'NA2XY 0.6/1kV 4x95 sqmm Al/XLPE/PVC', voltage: '0.6/1 kV', conductor: 'Aluminium', conductorSize: '95', cores: '4', coreColour: 'Brown, Black, Grey, Blue', sheathColour: 'Black', diameter: 36, weight: 1600 },
  { materialNumber: 'E2E-H07RNF-3X2.5', itemCode: 'E2E-IC-004', customerCode: 'E2E-CC-004', description: 'H07RN-F 450/750V 3G2.5 sqmm Rubber', voltage: '450/750 V', conductor: 'Copper', conductorSize: '2.5', cores: '3', coreColour: 'Brown, Blue, Green/Yellow', sheathColour: 'Black', diameter: 11, weight: 190 },
];

/** Every drum has a price (USD per empty drum): Costing done refuses a drum without one rather than cost packing at 0. */
export const E2E_DRUMS: E2eDrum[] = [
  { drumCode: 'E2E-D1000', drumType: 'Wooden', description: 'Wooden drum 1000', flange: 1000, barrel: 500, innerWidth: 600, outerWidth: 710, capacity: 1500, maxWeight: 1500, emptyDrumNetWeightKg: 75, clearanceMm: 50, unitPrice: 90, priceCurrency: 'USD' },
  { drumCode: 'E2E-D1400', drumType: 'Wooden', description: 'Wooden drum 1400', flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, maxWeight: 3500, emptyDrumNetWeightKg: 180, clearanceMm: 50, unitPrice: 150, priceCurrency: 'USD' },
  { drumCode: 'E2E-D1800', drumType: 'Wooden', description: 'Wooden drum 1800', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, emptyDrumNetWeightKg: 320, clearanceMm: 50, unitPrice: 260, priceCurrency: 'USD' },
  { drumCode: 'E2E-D2200', drumType: 'Steel', description: 'Steel drum 2200', flange: 2200, barrel: 1300, innerWidth: 1300, outerWidth: 1500, capacity: 6000, maxWeight: 9000, emptyDrumNetWeightKg: 650, clearanceMm: 50, unitPrice: 540, priceCurrency: 'USD' },
];

/** Raw materials with one approved price each. The first three are the full-path ones (91000070 and the new cable). */
export const E2E_RAW_MATERIALS: E2eRawMaterial[] = [
  { code: 'E2E-RM-CU', description: 'E2E copper rod 8 mm', pricingCategory: 'MARKET_METAL_COPPER', metalType: 'COPPER', uom: 'kg', price: 9.2 },
  { code: 'E2E-RM-PVC-INS', description: 'E2E PVC insulation compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.6 },
  { code: 'E2E-RM-PVC-SH', description: 'E2E PVC sheath compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.4 },
  { code: 'E2E-RM-AL', description: 'E2E aluminium rod 9.5 mm', pricingCategory: 'MARKET_METAL_ALUMINIUM', metalType: 'ALUMINIUM', uom: 'kg', price: 2.8 },
  { code: 'E2E-RM-XLPE', description: 'E2E XLPE insulation compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 2.3 },
  { code: 'E2E-RM-SEMICON', description: 'E2E semiconductive screen compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 3.6 },
  { code: 'E2E-RM-EPR-INS', description: 'E2E EPR rubber insulation compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 3.2 },
  { code: 'E2E-RM-CR-SH', description: 'E2E polychloroprene rubber sheath compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 3.8 },
];

/** The approved catalog cable of the full path (8-digit material number, APPROVED, BOM in master data). */
export const E2E_APPROVED_CABLE = {
  materialNumber: '91000070', itemCode: '91000070', customerCode: 'E2E-CC-070',
  description: 'E2E approved NYY 0.6/1kV 4x70 sqmm Cu/PVC/PVC', family: 'NYY', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '70', cores: '4',
  insulation: 'PVC', sheath: 'PVC', coreColour: 'Brown, Black, Grey, Blue', sheathColour: 'Black', standard: 'IEC 60502-1', diameter: 36, weight: 3400,
  approvalStatus: 'APPROVED', status: 'ACTIVE' as const, uom: 'M',
};

/**
 * BOM version 1 of every e2e cable, by material number. 91000070's is the full-path BOM as before. The four E2E-
 * cables got theirs in P3 (round 12) so the cost preview can cost quotation qa's cables: without a BOM, Costing done
 * (and its dry run, the cost preview) refuses a line with "cable ... has no BOM", and "BOM and scrap" is not offered.
 */
export const E2E_BOM: Record<string, E2eBomLine[]> = {
  '91000070': [
    { rawMaterialCode: 'E2E-RM-CU', consumption: 2.69, processStage: 'CONDUCTOR' },
    { rawMaterialCode: 'E2E-RM-PVC-INS', consumption: 0.42, processStage: 'INSULATION' },
    { rawMaterialCode: 'E2E-RM-PVC-SH', consumption: 0.55, processStage: 'SHEATH' },
  ],
  // 4 x 50 mm² copper (about 8.9 kg/km per mm²), PVC insulation, PVC sheath: 2.33 kg/m against 2300 kg/km.
  'E2E-NYY-4X50': [
    { rawMaterialCode: 'E2E-RM-CU', consumption: 1.78, processStage: 'CONDUCTOR' },
    { rawMaterialCode: 'E2E-RM-PVC-INS', consumption: 0.22, processStage: 'INSULATION' },
    { rawMaterialCode: 'E2E-RM-PVC-SH', consumption: 0.33, processStage: 'SHEATH' },
  ],
  // 1 x 240 mm² copper, semiconductive screens, XLPE, copper wire screen, PVC sheath: 3.12 kg/m against 3100 kg/km.
  'E2E-N2XSY-1X240': [
    { rawMaterialCode: 'E2E-RM-CU', consumption: 2.14, processStage: 'CONDUCTOR' },
    { rawMaterialCode: 'E2E-RM-SEMICON', consumption: 0.11, processStage: 'INSULATION' },
    { rawMaterialCode: 'E2E-RM-XLPE', consumption: 0.41, processStage: 'INSULATION' },
    { rawMaterialCode: 'E2E-RM-CU', consumption: 0.22, processStage: 'SCREEN' },
    { rawMaterialCode: 'E2E-RM-PVC-SH', consumption: 0.24, processStage: 'SHEATH' },
  ],
  // 4 x 95 mm² aluminium (about 2.7 kg/km per mm²), XLPE, PVC sheath: 1.61 kg/m against 1600 kg/km.
  'E2E-NA2XY-4X95': [
    { rawMaterialCode: 'E2E-RM-AL', consumption: 1.06, processStage: 'CONDUCTOR' },
    { rawMaterialCode: 'E2E-RM-XLPE', consumption: 0.2, processStage: 'INSULATION' },
    { rawMaterialCode: 'E2E-RM-PVC-SH', consumption: 0.35, processStage: 'SHEATH' },
  ],
  // 3 x 2.5 mm² flexible copper, EPR insulation, rubber sheath: 0.192 kg/m against 190 kg/km.
  'E2E-H07RNF-3X2.5': [
    { rawMaterialCode: 'E2E-RM-CU', consumption: 0.072, processStage: 'CONDUCTOR' },
    { rawMaterialCode: 'E2E-RM-EPR-INS', consumption: 0.035, processStage: 'INSULATION' },
    { rawMaterialCode: 'E2E-RM-CR-SH', consumption: 0.085, processStage: 'SHEATH' },
  ],
};

/** The BOM version and unit every e2e BOM line is written with. */
export const E2E_BOM_VERSION = 1;
export const E2E_BOM_UOM = 'kg';

/** Published LME cash asks the costing reads for the metals the e2e BOMs use; each added only when it has none. */
export const E2E_METAL_PRICES: E2eMetalPrice[] = [
  { code: 'E2E-LME-CU', name: 'E2E LME copper', costingUsage: 'CABLE_COPPER', cashAsk: 9800 },
  { code: 'E2E-LME-AL', name: 'E2E LME aluminium', costingUsage: 'CABLE_ALUMINIUM', cashAsk: 2600 },
];
