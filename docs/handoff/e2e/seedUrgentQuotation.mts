// R13-5: one Local Sales quotation that sits with the Technical Office engineer (an _e2e database only), made through the
// same server actions the screens use: a draft of the Local Sales representative sales.local.1 with two validated cables
// (e2e cables with Bill of Materials) is sent to the Technical Office and taken by to.local.1, who saves the drums of both
// cables. It has no technical offer (TDS), no Urgent request and no files: the step r13Urgent does the rest through the buttons.
// Default: 300 m of each cable on one E2E-D1400 drum (the drum holds it, so the Costing check passes). Argument `bad`: 1000 m on the
// same drum (it does not hold it, so the Costing check refuses both cables). Argument `box`: sent and not taken, so it stays in the box
// (R13-16, r13ManagerPilots). Prints its id and number. Running it again adds another.
// App: E2E_APP_ROOT.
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

const rep = await actorOf('sales.local.1');
const engineer = await actorOf('to.local.1');
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const bad = process.argv[2] === 'bad';
const boxOnly = process.argv[2] === 'box';
const lengthM = bad ? 1000 : 300;
const number = `${boxOnly ? 'E2E-BOX' : bad ? 'E2E-URGENTBAD' : 'E2E-URGENT'}-${stamp}`;
const cables = [
  { materialNumber: 'E2E-NYY-4X50', drum: 'E2E-D1400' },
  { materialNumber: 'E2E-N2XSY-1X240', drum: 'E2E-D1400' },
];
const inquiry = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: number,
    inquiryGroupKey: number,
    customerId: customer.id,
    customerName: customer.name,
    projectName: `E2E urgent ${stamp}`,
    status: 'DRAFT',
    marketRegion: 'LOCAL',
    salesAssigneeUserId: rep.id,
    createdBy: rep.name,
    currency: 'USD',
    commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
    lines: {
      create: cables.map((c, i) => ({
        lineNumber: i + 1,
        materialNumber: c.materialNumber,
        cableDescription: `E2E urgent cable ${i + 1}`,
        requestedLengthMeters: lengthM,
        requestedQuantity: 1,
        cableTolerancePercent: 1,
        status: 'CABLE_VALIDATED',
      })),
    },
  },
  include: { lines: { orderBy: { lineNumber: 'asc' } } },
});
await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, rep);
if (!boxOnly) {
  await runQuotationFlowAction(inquiry.id, { action: 'take' }, engineer);
  for (const [i, line] of inquiry.lines.entries()) {
    await updateTechnicalOfficeLine(
      inquiry.id,
      line.id,
      { cableTolerancePercent: 1, drumSchedule: { rows: [{ drumCode: cables[i].drum, noOfDrums: 1, cuttingLengthM: lengthM }], source: 'MANUAL' } },
      engineer
    );
  }
}
console.log(JSON.stringify({ id: inquiry.id, number }));
await disconnectPrisma();
