// Remove every quotation the UI run made in the e2e database, so the run starts from an empty box.
// Refuses unless DATABASE_URL is a test database whose name ends in _e2e (assertE2eDatabase). App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const prisma = getPrisma()!;
const ids = (await prisma.commercialInquiry.findMany({ select: { id: true } })).map((r) => r.id);
await prisma.technicalClarificationThread.deleteMany({ where: { inquiryId: { in: ids } } }).catch((e) => console.log('threads', e.message));
await prisma.auditEvent.deleteMany({ where: { entityId: { in: ids } } }).catch((e) => console.log('audit', e.message));
await prisma.userNotification.deleteMany({}).catch((e) => console.log('notif', e.message));
// Container studies made by Calculate Containers hold the inquiry with Restrict keys.
const p: any = prisma;
const studyIds = (await p.containerStudy.findMany({ where: { inquiryId: { in: ids } }, select: { id: true } })).map((r: any) => r.id);
const groupIds = (await p.containerShipmentGroup.findMany({ where: { inquiryId: { in: ids } }, select: { id: true } })).map((r: any) => r.id);
const step = async (what: string, fn: () => Promise<unknown>) => fn().catch((e: Error) => console.log(what, e.message.split('\n').slice(-2).join(' ')));
await step('unlink', () => p.containerStudy.updateMany({ where: { id: { in: studyIds } }, data: { currentSnapshotId: null, currentResultId: null } }));
await step('results', () => p.containerStudyResult.deleteMany({ where: { studyId: { in: studyIds } } }));
await step('snapshots', () => p.containerStudyInputSnapshot.deleteMany({ where: { studyId: { in: studyIds } } }));
for (const model of ['financialOfferSnapshot', 'shipmentCostSnapshot', 'containerStudy']) {
  await step(model, () => p[model].deleteMany({ where: { inquiryId: { in: ids } } }));
}
await step('groupLines', () => p.containerShipmentGroupLine.deleteMany({ where: { shipmentGroupId: { in: groupIds } } }));
await step('groups', () => p.containerShipmentGroup.deleteMany({ where: { id: { in: groupIds } } }));
// A Sales Order made from a quotation by an earlier full run holds the quotation with a Restrict key (its lines go with it).
const quotationIds = (await p.commercialQuotation.findMany({ where: { inquiryId: { in: ids } }, select: { id: true } })).map((r: any) => r.id);
await step('salesOrders', () => p.epcSalesOrder.deleteMany({ where: { quotationId: { in: quotationIds } } }));
await step('commercialQuotation', () => p.commercialQuotation.deleteMany({ where: { inquiryId: { in: ids } } }));
// Costing done locks a V2 costing calculation on each line's plans; it holds the plans with Restrict keys.
const lineIds = (await prisma.commercialInquiryLine.findMany({ where: { inquiryId: { in: ids } }, select: { id: true } })).map((r) => r.id);
await step('costingCalculations', () => p.costingCalculation.deleteMany({ where: { inquiryLineId: { in: lineIds } } }));
await prisma.commercialInquiry.deleteMany({});
// New cables the Technical Office built on a quotation in an earlier run (fullPathNewCable).
const built = (await p.cableMaster.findMany({ where: { sourceBatch: { startsWith: 'TO-QUOTATION:' } }, select: { materialNumber: true } })).map((r: any) => r.materialNumber);
// Costing done costed them: their costing runs hold the cable with a Restrict key.
await step('builtRuns', () => p.costingRun.deleteMany({ where: { materialNumber: { in: built } } }));
await step('builtBom', () => p.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: built } } }));
await step('builtMapping', () => p.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: built } } }));
await step('builtCables', () => p.cableMaster.deleteMany({ where: { materialNumber: { in: built } } }));
if (built.length) console.log('removed', built.length, 'cables built on quotations');
console.log('removed', ids.length, 'quotations; left', await prisma.commercialInquiry.count(), 'flows', await prisma.quotationFlow.count());
await disconnectPrisma();
