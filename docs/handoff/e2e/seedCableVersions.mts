// R13-10A: what the "cable versions" click-through needs (an _e2e database only), made through the same server actions the screens use.
// One approved cable (E2E10-A) that has TWO versions: a Local Sales quotation of sales.local.1 is made with a line bound to it while it is at
// version 1, sent to the Technical Office and taken by to.local.1; then the cable's weight is changed in the Cable Master (version 2).
// The line therefore stays on version 1 and a newer version exists. Prints a JSON line: { id, number, material, stamp }. App: E2E_APP_ROOT.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { runQuotationFlowAction } = await appImport('src/server/quotationFlowService.ts');
const { updateCable } = await appImport('src/server/masterDataRepository.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');

async function actorOf(username: string) {
  const user = await prisma.userAccount.findFirstOrThrow({ where: { username }, include: { roles: { include: { role: true } } } });
  return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: user.roles.map((r: { role: { code: string } }) => r.role.code) };
}

const stamp = Date.now().toString(36).slice(-5).toUpperCase();
const material = `E2E10-A-${stamp}`;
await prisma.cableMaster.create({
  data: {
    materialNumber: material, itemCode: `IC-${material}`, customerCode: `CC-${material}`, description: `Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2 IEC 60502-1 ${stamp}`,
    conductor: 'Copper', cores: '4', conductorSize: '240', voltage: '0.6/1 kV', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC', diameter: 50, weight: 9000,
    status: 'ACTIVE', visibilityScope: 'GLOBAL', uom: 'M', approvalStatus: 'APPROVED',
  },
});

const rep = await actorOf('sales.local.1');
const engineer = await actorOf('to.local.1');
const manager = await actorOf('to.musab');
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const number = `E2E-VERS-${stamp}`;
const inquiry = await prisma.commercialInquiry.create({
  data: {
    inquiryNumber: number, inquiryGroupKey: number, customerId: customer.id, customerName: customer.name, customerMasterId: customer.id, projectName: `E2E versions ${stamp}`,
    salesAssigneeUserId: rep.id, createdBy: rep.name, currency: 'USD', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
    lines: {
      create: [
        { lineNumber: 1, materialNumber: 'E2E-NYY-4X50', cableDescription: 'E2E existing line', requestedLengthMeters: 300, requestedQuantity: 1, cableTolerancePercent: 5 },
        { lineNumber: 2, materialNumber: material, cableDescription: `E2E versioned cable ${stamp}`, requestedLengthMeters: 500, requestedQuantity: 1, cableTolerancePercent: 5 },
      ],
    },
  },
});
await runQuotationFlowAction(inquiry.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, rep);
await runQuotationFlowAction(inquiry.id, { action: 'take' }, engineer);
// The weight changes in the Cable Master after the quotation was made: version 2 opens, the quotation's line stays on version 1.
await updateCable(material, { approxWeightKgKm: 9500 }, { id: manager.id, name: manager.name });
console.log(JSON.stringify({ id: inquiry.id, number, material, stamp }));
await disconnectPrisma();
