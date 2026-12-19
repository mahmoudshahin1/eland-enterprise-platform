// Seed a few GLOBAL Cable Master rows and Drum Master rows for the UI end-to-end run (eland_e2e only), and (B2) one
// Standard customer with no portal user.
import { getPrisma, disconnectPrisma } from '/home/user/wt-ui/src/server/db';

const url = process.env.DATABASE_URL || '';
if (!/\/eland_e2e(\?|$)/.test(url)) throw new Error('Refusing: DATABASE_URL must point at eland_e2e');
const prisma = getPrisma()!;

const cables = [
  { materialNumber: 'E2E-NYY-4X50', itemCode: 'E2E-IC-001', customerCode: 'E2E-CC-001', description: 'NYY 0.6/1kV 4x50 sqmm Cu/PVC/PVC', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '50', cores: '4', coreColour: 'Brown, Black, Grey, Blue', sheathColour: 'Black', diameter: 32, weight: 2300 },
  { materialNumber: 'E2E-N2XSY-1X240', itemCode: 'E2E-IC-002', customerCode: 'E2E-CC-002', description: 'N2XSY 12/20kV 1x240 sqmm Cu/XLPE/CWS/PVC', voltage: '12/20 kV', conductor: 'Copper', conductorSize: '240', cores: '1', coreColour: 'Natural', sheathColour: 'Red', diameter: 38, weight: 3100 },
  { materialNumber: 'E2E-NA2XY-4X95', itemCode: 'E2E-IC-003', customerCode: 'E2E-CC-003', description: 'NA2XY 0.6/1kV 4x95 sqmm Al/XLPE/PVC', voltage: '0.6/1 kV', conductor: 'Aluminium', conductorSize: '95', cores: '4', coreColour: 'Brown, Black, Grey, Blue', sheathColour: 'Black', diameter: 36, weight: 1600 },
  { materialNumber: 'E2E-H07RNF-3X2.5', itemCode: 'E2E-IC-004', customerCode: 'E2E-CC-004', description: 'H07RN-F 450/750V 3G2.5 sqmm Rubber', voltage: '450/750 V', conductor: 'Copper', conductorSize: '2.5', cores: '3', coreColour: 'Brown, Blue, Green/Yellow', sheathColour: 'Black', diameter: 11, weight: 190 },
];
// Every drum has a price (USD per empty drum): Costing done refuses a drum without one rather than cost packing at 0.
const drums = [
  { drumCode: 'E2E-D1000', drumType: 'Wooden', description: 'Wooden drum 1000', flange: 1000, barrel: 500, innerWidth: 600, outerWidth: 710, capacity: 1500, maxWeight: 1500, emptyDrumNetWeightKg: 75, clearanceMm: 50, unitPrice: 90, priceCurrency: 'USD' },
  { drumCode: 'E2E-D1400', drumType: 'Wooden', description: 'Wooden drum 1400', flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, maxWeight: 3500, emptyDrumNetWeightKg: 180, clearanceMm: 50, unitPrice: 150, priceCurrency: 'USD' },
  { drumCode: 'E2E-D1800', drumType: 'Wooden', description: 'Wooden drum 1800', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, emptyDrumNetWeightKg: 320, clearanceMm: 50, unitPrice: 260, priceCurrency: 'USD' },
  { drumCode: 'E2E-D2200', drumType: 'Steel', description: 'Steel drum 2200', flange: 2200, barrel: 1300, innerWidth: 1300, outerWidth: 1500, capacity: 6000, maxWeight: 9000, emptyDrumNetWeightKg: 650, clearanceMm: 50, unitPrice: 540, priceCurrency: 'USD' },
];
for (const c of cables) {
  await prisma.cableMaster.upsert({ where: { materialNumber: c.materialNumber }, update: c, create: { ...c, visibilityScope: 'GLOBAL', uom: 'M' } });
}
for (const d of drums) {
  await prisma.drumMaster.upsert({ where: { drumCode: d.drumCode }, update: d, create: { ...d, capacityUom: 'M', status: 'ACTIVE' } });
}

// Full path (fullPathApproved / fullPathNewCable): raw materials with approved prices, one approved catalog
// cable (8-digit material number, APPROVED, BOM in master data) and an approved global pricing rule.
const rawMaterials = [
  { code: 'E2E-RM-CU', description: 'E2E copper rod 8 mm', pricingCategory: 'MARKET_METAL_COPPER', metalType: 'COPPER', uom: 'kg', price: 9.2 },
  { code: 'E2E-RM-PVC-INS', description: 'E2E PVC insulation compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.6 },
  { code: 'E2E-RM-PVC-SH', description: 'E2E PVC sheath compound', pricingCategory: 'STANDARD_RAW_MATERIAL', metalType: 'NONE', uom: 'kg', price: 1.4 },
];
for (const { price, ...rm } of rawMaterials) {
  await prisma.rawMaterial.upsert({ where: { code: rm.code }, update: { ...rm, priceStatus: 'CONFIGURED', currency: 'USD' }, create: { ...rm, priceStatus: 'CONFIGURED', currency: 'USD', sourceBatch: 'E2E' } });
  const current = await prisma.rawMaterialPrice.findFirst({ where: { rawMaterialCode: rm.code, isCurrent: true, workflowStatus: 'APPROVED' } });
  if (!current) {
    await prisma.rawMaterialPrice.create({ data: { rawMaterialCode: rm.code, price, currency: 'USD', uom: 'kg', priceBasis: 'PER_KG', workflowStatus: 'APPROVED', isCurrent: true, temporalStatus: 'EFFECTIVE', effectiveFrom: new Date('2026-01-01'), priceDate: new Date('2026-01-01'), approvedBy: 'E2E seed', approvedAt: new Date(), sourceBatch: 'E2E' } });
  }
}
const approvedCable = {
  materialNumber: '91000070', itemCode: '91000070', customerCode: 'E2E-CC-070',
  description: 'E2E approved NYY 0.6/1kV 4x70 sqmm Cu/PVC/PVC', family: 'NYY', voltage: '0.6/1 kV', conductor: 'Copper', conductorSize: '70', cores: '4',
  insulation: 'PVC', sheath: 'PVC', coreColour: 'Brown, Black, Grey, Blue', sheathColour: 'Black', standard: 'IEC 60502-1', diameter: 36, weight: 3400,
  approvalStatus: 'APPROVED', status: 'ACTIVE' as const, uom: 'M',
};
await prisma.cableMaster.upsert({ where: { materialNumber: approvedCable.materialNumber }, update: approvedCable, create: { ...approvedCable, visibilityScope: 'GLOBAL', sourceBatch: 'E2E' } });
const bom = [
  { rawMaterialCode: 'E2E-RM-CU', consumption: 2.69, processStage: 'CONDUCTOR' },
  { rawMaterialCode: 'E2E-RM-PVC-INS', consumption: 0.42, processStage: 'INSULATION' },
  { rawMaterialCode: 'E2E-RM-PVC-SH', consumption: 0.55, processStage: 'SHEATH' },
];
for (const b of bom) {
  await prisma.cableBomLine.upsert({
    where: { cableMaterialNumber_rawMaterialCode_bomVersion_processStage: { cableMaterialNumber: approvedCable.materialNumber, rawMaterialCode: b.rawMaterialCode, bomVersion: 1, processStage: b.processStage } },
    update: { consumption: b.consumption, uom: 'kg', status: 'ACTIVE' },
    create: { cableMaterialNumber: approvedCable.materialNumber, ...b, uom: 'kg', bomVersion: 1, sourceBatch: 'E2E' },
  });
}
await prisma.commercialPricingRule.upsert({
  where: { ruleCode: 'E2E-GLOBAL-GM-20' },
  update: { workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true },
  create: { ruleCode: 'E2E-GLOBAL-GM-20', ruleName: 'E2E global gross margin 20%', scope: 'GLOBAL', ruleType: 'GROSS_MARGIN', scopeKey: 'GLOBAL|USD||||||', percentageValue: 20, currency: 'USD', priority: 100, workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true, effectiveFrom: new Date('2026-01-01'), approvedBy: 'E2E seed', approvedAt: new Date() },
});
// Costing done costs every cable with the V2 costing engine: it needs one ACTIVE costing setting, a governed
// USD to LE rate (the cost sheet works in LE) and a published LME copper cash price. Added only when missing.
if (!(await prisma.costingEstimateSetting.findFirst({ where: { status: 'ACTIVE', isCurrent: true, workflowStatus: { in: ['APPROVED', 'ACTIVE'] } } }))) {
  await prisma.costingEstimateSetting.create({ data: { mohPct: 0.05, finPct: 0.02, gaPct: 0.03, insuranceRate: 0.003, fxBasis: 'SELL', marginMode: 'MARGIN_ON_PRICE', status: 'ACTIVE', workflowStatus: 'ACTIVE', isCurrent: true, activatedAt: new Date(), sourceReference: 'E2E seed', createdBy: 'E2E seed' } });
}
await prisma.costingExchangeRate.upsert({
  where: { code: 'E2E-USD-LE' },
  update: { rate: 50, status: 'ACTIVE', workflowStatus: 'ACTIVE', isCurrent: true },
  create: { code: 'E2E-USD-LE', name: 'E2E USD to LE', fromCurrency: 'USD', toCurrency: 'LE', rate: 50, status: 'ACTIVE', workflowStatus: 'ACTIVE', isCurrent: true, effectiveFrom: new Date('2026-01-01'), sourceReference: 'E2E seed', createdBy: 'E2E seed' },
});
const copper = await prisma.marketMetalInstrument.upsert({
  where: { code: 'E2E-LME-CU' },
  update: { costingUsage: 'CABLE_COPPER' },
  create: { code: 'E2E-LME-CU', name: 'E2E LME copper', costingUsage: 'CABLE_COPPER' },
});
if (!(await prisma.marketMetalPrice.findFirst({ where: { instrumentId: copper.id, status: 'PUBLISHED', isCurrent: true } }))) {
  const batch = await prisma.marketMetalImportBatch.create({ data: { status: 'PUBLISHED', sourceFileName: 'E2E seed', extractedJson: { source: 'E2E seed' }, quoteDate: new Date('2026-12-01'), confidence: 'HIGH', createdBy: 'E2E seed' } });
  await prisma.marketMetalPrice.create({ data: { instrumentId: copper.id, importBatchId: batch.id, quoteDate: new Date('2026-12-01'), cashAsk: 9800, status: 'PUBLISHED', isCurrent: true, publishedAt: new Date() } });
}
console.log('full path: cable', approvedCable.materialNumber, 'BOM lines', await prisma.cableBomLine.count({ where: { cableMaterialNumber: approvedCable.materialNumber } }), 'raw materials', await prisma.rawMaterial.count({ where: { code: { startsWith: 'E2E-RM-' } } }));
console.log('cables', await prisma.cableMaster.count(), 'drums', await prisma.drumMaster.count());
// B2: a Standard customer who is NOT on the portal (no portal user), for Sales recording the customer's reply on
// their behalf. A copy of the Energya Standard Test Customer's commercial settings and delivery combinations.
const OFFLINE = { code: 'E2E-OFFLINE-001', name: 'Energya Offline Test Customer' };
const standardCustomer = await prisma.customer.findUnique({ where: { code: 'TEST-STANDARD-001' } });
if (standardCustomer) {
  const { id: _id, code: _code, name: _name, createdAt: _c, updatedAt: _u, ...settings } = standardCustomer as Record<string, unknown> & { id: string; code: string; name: string };
  const offline = await prisma.customer.upsert({
    where: { code: OFFLINE.code },
    update: { name: OFFLINE.name, defaultInquiryProcessCode: 'STANDARD_WORKFLOW' },
    create: { ...(settings as object), code: OFFLINE.code, name: OFFLINE.name, defaultInquiryProcessCode: 'STANDARD_WORKFLOW', companyTagline: 'E2E customer not on the portal' } as never,
  });
  if (!(await prisma.customerDeliveryCombination.findFirst({ where: { customerId: offline.id, active: true } }))) {
    for (const combo of await prisma.customerDeliveryCombination.findMany({ where: { customerId: standardCustomer.id, active: true } })) {
      const { id: _cid, customerId: _cust, createdAt: _cc, updatedAt: _cu, ...rest } = combo as Record<string, unknown> & { id: string; customerId: string };
      await prisma.customerDeliveryCombination.create({ data: { ...(rest as object), customerId: offline.id } as never });
    }
  }
  const portalUsers = await prisma.customerUser.count({ where: { customerId: offline.id, status: 'ACTIVE' } });
  console.log('offline customer', OFFLINE.code, 'portal users', portalUsers);
} else {
  console.log('offline customer not seeded: TEST-STANDARD-001 is missing');
}
const customers = await prisma.customer.findMany({ select: { code: true, name: true, defaultInquiryProcessCode: true } });
console.log('customers', JSON.stringify(customers));
await disconnectPrisma();
