// R13-7B: one Local Sales quotation with the Technical Office engineer (an _e2e database only), made through the same server
// actions the screens use: two validated cables sent to the Technical Office and taken by to.local.1, who saves the drums.
// Cable 1 is on E2E-D1400 and cable 2 on E2E-D1000. The Drum Master gets the lagged weight and size of E2E-D1400 (so lagging it
// raises no alarm) and none for E2E-D1000 (so lagging it raises "Lagging weight missing for drum E2E-D1000"): the step then
// enters the missing ones through the Drum Master screen. Prints its id and number. App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { runQuotationFlowAction } = await appImport('src/server/quotationFlowService.ts');
const { updateTechnicalOfficeLine } = await appImport('src/server/quotationFlowTechnicalRepository.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');

async function actorOf(username: string) {
  const user = await prisma.userAccount.findFirstOrThrow({ where: { username }, include: { roles: { include: { role: true } } } });
  return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: user.roles.map((r: { role: { code: string } }) => r.role.code) };
}

await prisma.drumMaster.update({ where: { drumCode: 'E2E-D1400' }, data: { laggedEmptyDrumNetWeightKg: 200, laggedOuterDiameterMm: 1460, laggedOuterWidthMm: 1110 } });
await prisma.drumMaster.update({ where: { drumCode: 'E2E-D1000' }, data: { laggedEmptyDrumNetWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null } });

const rep = await actorOf('sales.local.1');
const engineer = await actorOf('to.local.1');
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const number = `E2E-LAG-${stamp}`;
const cables = [
  { materialNumber: 'E2E-NYY-4X50', drum: 'E2E-D1400', lengthM: 300 },
  { materialNumber: 'E2E-N2XSY-1X240', drum: 'E2E-D1000', lengthM: 300 },
];
const inquiry = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: number,
    inquiryGroupKey: number,
    customerId: customer.id,
    customerName: customer.name,
    projectName: `E2E lagging ${stamp}`,
    status: 'DRAFT',
    marketRegion: 'LOCAL',
    salesAssigneeUserId: rep.id,
    createdBy: rep.name,
    currency: 'USD',
    commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
    lines: {
      create: cables.map((c, i) => ({ lineNumber: i + 1, materialNumber: c.materialNumber, cableDescription: `E2E lagging cable ${i + 1}`, requestedLengthMeters: c.lengthM, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED' })),
    },
  },
  include: { lines: { orderBy: { lineNumber: 'asc' } } },
});
await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, rep);
await runQuotationFlowAction(inquiry.id, { action: 'take' }, engineer);
for (const [i, line] of inquiry.lines.entries()) {
  const c = cables[i];
  await updateTechnicalOfficeLine(inquiry.id, line.id, { cableTolerancePercent: 1, drumSchedule: { rows: [{ drumCode: c.drum, noOfDrums: 1, cuttingLengthM: c.lengthM }], source: 'MANUAL' } }, engineer);
}
console.log(JSON.stringify({ id: inquiry.id, number }));
await disconnectPrisma();
