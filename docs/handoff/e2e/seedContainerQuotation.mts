// R13-8A: one Local Sales quotation with the Technical Office engineer (an _e2e database only), made through the same server actions
// the screens use: a draft of sales.local.1 with two validated cables, sent to the Technical Office and taken by to.local.1, who saves
// the drums. Cable 1 is a plain light single core 1x2.5 (30 kg/km): 6 drums E2E-D1000 (flange 1000 mm) of 500 m. Cable 2 is the same
// cable: 3 drums E2E-D1400 (flange 1400 mm) of 300 m. Two layers of E2E-D1000 are 2000 mm high (a 2390 mm container takes them), two
// layers of E2E-D1400 are 2800 mm (no container does): the study says CAN STACK for the first and CANNOT STACK for the second.
// Prints its id and number. App: E2E_APP_ROOT.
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

const CABLE = 'E2E-CONT-1X2.5';
await prisma.cableMaster.upsert({
  where: { materialNumber: CABLE },
  update: {},
  create: {
    materialNumber: CABLE, itemCode: 'E2E-IC-CONT', customerCode: 'E2E-CC-CONT', description: 'H07V-K 450/750V 1x2.5 sqmm Cu/PVC', family: 'H07V-K', voltage: '450/750 V',
    conductor: 'Copper', conductorSize: '2.5', cores: '1', insulation: 'PVC', sheath: null, coreColour: 'Black', sheathColour: '', diameter: 3.6, weight: 30,
    approvalStatus: 'APPROVED', status: 'ACTIVE', visibilityScope: 'GLOBAL', uom: 'M', sourceBatch: 'E2E',
  },
});

const rep = await actorOf('sales.local.1');
const engineer = await actorOf('to.local.1');
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const number = `E2E-CONT-${stamp}`;
const cables = [
  { lengthM: 3000, drum: { code: 'E2E-D1000', count: 6, cutM: 500 } },
  { lengthM: 900, drum: { code: 'E2E-D1400', count: 3, cutM: 300 } },
];
const inquiry = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: number,
    inquiryGroupKey: number,
    customerId: customer.id,
    customerName: customer.name,
    projectName: `E2E containers ${stamp}`,
    status: 'DRAFT',
    marketRegion: 'LOCAL',
    salesAssigneeUserId: rep.id,
    createdBy: rep.name,
    currency: 'USD',
    commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
    lines: {
      create: cables.map((c, i) => ({ lineNumber: i + 1, materialNumber: CABLE, cableDescription: `E2E container cable ${i + 1}`, requestedLengthMeters: c.lengthM, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED' })),
    },
  },
  include: { lines: { orderBy: { lineNumber: 'asc' } } },
});
await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, rep);
await runQuotationFlowAction(inquiry.id, { action: 'take' }, engineer);
for (const [i, line] of inquiry.lines.entries()) {
  const c = cables[i];
  await updateTechnicalOfficeLine(
    inquiry.id,
    line.id,
    { cableTolerancePercent: 1, drumSchedule: { rows: [{ drumCode: c.drum.code, noOfDrums: c.drum.count, cuttingLengthM: c.drum.cutM }], source: 'MANUAL' } },
    engineer
  );
}
console.log(JSON.stringify({ id: inquiry.id, number }));
await disconnectPrisma();
