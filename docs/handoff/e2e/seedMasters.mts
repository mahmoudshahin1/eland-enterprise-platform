// Seed a few GLOBAL Cable Master rows (with their BOM), Drum Master rows and the costing masters for the UI
// end-to-end run (an _e2e database only), and (B2) one Standard customer with no portal user. App: E2E_APP_ROOT.
// The rows are in e2eMasterData.mts. The database check runs first, before anything is read or written.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
import {
  E2E_APPROVED_CABLE,
  E2E_BOM,
  E2E_BOM_UOM,
  E2E_BOM_VERSION,
  E2E_CABLES,
  E2E_DRUMS,
  E2E_METAL_PRICES,
  E2E_RAW_MATERIALS,
} from './e2eMasterData.mts';

await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const prisma = getPrisma()!;

for (const c of E2E_CABLES) {
  await prisma.cableMaster.upsert({ where: { materialNumber: c.materialNumber }, update: c, create: { ...c, visibilityScope: 'GLOBAL', uom: 'M' } });
}
for (const d of E2E_DRUMS) {
  await prisma.drumMaster.upsert({ where: { drumCode: d.drumCode }, update: d, create: { ...d, capacityUom: 'M', status: 'ACTIVE' } });
}

// Raw materials with approved prices (e2eMasterData.mts), one approved catalog cable (8-digit material number,
// APPROVED, BOM in master data) for the full path (fullPathApproved / fullPathNewCable), and an approved global
// pricing rule. A price is added only when the raw material has no current approved one.
for (const { price, ...rm } of E2E_RAW_MATERIALS) {
  await prisma.rawMaterial.upsert({ where: { code: rm.code }, update: { ...rm, priceStatus: 'CONFIGURED', currency: 'USD' }, create: { ...rm, priceStatus: 'CONFIGURED', currency: 'USD', sourceBatch: 'E2E' } });
  const current = await prisma.rawMaterialPrice.findFirst({ where: { rawMaterialCode: rm.code, isCurrent: true, workflowStatus: 'APPROVED' } });
  if (!current) {
    await prisma.rawMaterialPrice.create({ data: { rawMaterialCode: rm.code, price, currency: 'USD', uom: 'kg', priceBasis: 'PER_KG', workflowStatus: 'APPROVED', isCurrent: true, temporalStatus: 'EFFECTIVE', effectiveFrom: new Date('2026-01-01'), priceDate: new Date('2026-01-01'), approvedBy: 'E2E seed', approvedAt: new Date(), sourceBatch: 'E2E' } });
  }
}
const approvedCable = E2E_APPROVED_CABLE;
await prisma.cableMaster.upsert({ where: { materialNumber: approvedCable.materialNumber }, update: approvedCable, create: { ...approvedCable, visibilityScope: 'GLOBAL', sourceBatch: 'E2E' } });
// BOM version 1 of 91000070 and (P3) of E2E-NYY-4X50, E2E-N2XSY-1X240 and E2E-H07RNF-3X2.5 (kg per km), so the
// cost preview costs the cables of quotations qa, qd and qe and the cable the engineer adds.
// Keyed on (cable, raw material, version, stage): a re-run updates the same rows and adds none.
for (const [cableMaterialNumber, lines] of Object.entries(E2E_BOM)) {
  for (const b of lines) {
    await prisma.cableBomLine.upsert({
      where: { cableMaterialNumber_rawMaterialCode_bomVersion_processStage: { cableMaterialNumber, rawMaterialCode: b.rawMaterialCode, bomVersion: E2E_BOM_VERSION, processStage: b.processStage } },
      update: { consumption: b.consumption, uom: E2E_BOM_UOM, status: 'ACTIVE' },
      create: { cableMaterialNumber, ...b, uom: E2E_BOM_UOM, bomVersion: E2E_BOM_VERSION, sourceBatch: 'E2E' },
    });
  }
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
// One published LME cash ask per metal the e2e BOMs use (copper only), added only when its e2e instrument has none.
for (const m of E2E_METAL_PRICES) {
  const instrument = await prisma.marketMetalInstrument.upsert({
    where: { code: m.code },
    update: { costingUsage: m.costingUsage },
    create: { code: m.code, name: m.name, costingUsage: m.costingUsage },
  });
  if (!(await prisma.marketMetalPrice.findFirst({ where: { instrumentId: instrument.id, status: 'PUBLISHED', isCurrent: true } }))) {
    const batch = await prisma.marketMetalImportBatch.create({ data: { status: 'PUBLISHED', sourceFileName: 'E2E seed', extractedJson: { source: 'E2E seed' }, quoteDate: new Date('2026-12-01'), confidence: 'HIGH', createdBy: 'E2E seed' } });
    await prisma.marketMetalPrice.create({ data: { instrumentId: instrument.id, importBatchId: batch.id, quoteDate: new Date('2026-12-01'), cashAsk: m.cashAsk, status: 'PUBLISHED', isCurrent: true, publishedAt: new Date() } });
  }
}
console.log('full path: cable', approvedCable.materialNumber, 'BOM lines', await prisma.cableBomLine.count({ where: { cableMaterialNumber: approvedCable.materialNumber } }), 'raw materials', await prisma.rawMaterial.count({ where: { code: { startsWith: 'E2E-RM-' } } }));
for (const c of E2E_CABLES) {
  console.log('e2e cable', c.materialNumber, 'BOM lines', await prisma.cableBomLine.count({ where: { cableMaterialNumber: c.materialNumber, status: 'ACTIVE' } }));
}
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
