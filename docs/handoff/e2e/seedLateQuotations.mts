// R13 step 6L: Local Sales quotations that are late (or not) in each department, for the late-rule click-through (an _e2e
// database only). Each is written straight into the path tables with its steps back-dated, so "late" does not depend on the
// weekday the run happens on (14 days back is ten working days, 0.2 day is on time):
//   TO      with the Technical Office engineer to.local.1, in progress, 14 days at the office
//   BOX     in the Technical Office box, nobody has it, 14 days
//   PROC    at Procurement, 14 days there (the engineer to.local.1 sent it and is still its holder on the path)
//   COST    in the Costing box, released 14 days ago
//   SALES   back with Sales, priced 14 days ago; the owner is sales.local.1, the region manager is sales.local.manager
//   FRESH   with to.local.1, one day-fraction old: on time
// Then the late scan runs on exactly these quotations: the first run after deploy (a baseline with nothing late) is made on an
// empty scope, so the scan on these six tells one notice per late quotation, the way every later scan does. Prints their ids.
// App: E2E_APP_ROOT. Running it again adds another set.
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { getPrisma, disconnectPrisma } = await appImport('src/server/db.ts');
const { runLateScan } = await appImport('src/server/quotationLate/lateNoticeScan.ts');
const prisma = getPrisma();
if (!prisma) throw new Error('DATABASE_URL is required');

const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const userId = async (username: string) => (await prisma.userAccount.findFirstOrThrow({ where: { username }, select: { id: true } })).id;
const customer = await prisma.customer.findFirstOrThrow({ where: { code: 'C-TEST-STD' } });
const engineer = await userId('to.local.1');
const salesRep = await userId('sales.local.1');
const stamp = Date.now().toString(36).slice(-5).toUpperCase();

type Step = { action: string; toStage: string; toStatus: string; at: Date };

async function make(key: string, stage: string, toStatus: string, holder: string | null, steps: Step[], owner: string | null = null) {
  const number = `E2E-LATE-${stamp}-${key}`;
  const inquiry = await prisma.commercialInquiry.create({
    data: {
      inquiryNumber: number,
      inquiryGroupKey: number,
      customerId: customer.id,
      customerName: customer.name,
      projectName: `E2E late ${key} ${stamp}`,
      status: 'SUBMITTED',
      marketRegion: 'LOCAL',
      salesAssigneeUserId: owner,
      createdBy: 'sales.local.1',
      currency: 'USD',
      createdAt: ago(30),
      commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION', ...(owner ? { createdByUserId: owner } : {}) },
      lines: { create: [{ lineNumber: 1, materialNumber: 'E2E-NYY-4X50', cableDescription: `E2E late cable ${key}`, requestedLengthMeters: 300, requestedQuantity: 1, cableTolerancePercent: 1, status: 'CABLE_VALIDATED' }] },
    },
  });
  const flow = await prisma.quotationFlow.create({
    data: {
      inquiryId: inquiry.id,
      inquiryGroupKey: number,
      stage,
      toStatus,
      holderUserId: holder,
      lastHolderUserId: holder,
      salesUserId: owner ?? salesRep,
      sentToTechnicalOfficeAt: steps[0].at,
      stageEnteredAt: steps[steps.length - 1].at,
      lastAction: steps[steps.length - 1].action,
      lastActionAt: steps[steps.length - 1].at,
      roundNo: 1,
    },
  });
  for (const s of steps) {
    await prisma.quotationFlowEvent.create({
      data: { flowId: flow.id, inquiryId: inquiry.id, inquiryGroupKey: number, action: s.action, department: s.toStage, toStage: s.toStage, toStatus: s.toStatus, actorUserId: holder ?? salesRep, createdAt: s.at },
    });
  }
  return { id: inquiry.id, number };
}

const sent = (days: number): Step => ({ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', at: ago(days) });
const out = {
  TO: await make('TO', 'TECHNICAL_OFFICE', 'IN_PROGRESS', engineer, [sent(14), { action: 'take', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(13.9) }]),
  BOX: await make('BOX', 'TECHNICAL_OFFICE', 'IN_BOX', null, [sent(14)]),
  PROC: await make('PROC', 'PROCUREMENT', 'AT_PROCUREMENT', engineer, [sent(20), { action: 'send_to_procurement', toStage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', at: ago(14) }]),
  COST: await make('COST', 'COSTING', 'RELEASED', null, [sent(20), { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', at: ago(14) }]),
  SALES: await make('SALES', 'SALES', 'RELEASED', null, [sent(20), { action: 'costing_complete', toStage: 'SALES', toStatus: 'RELEASED', at: ago(14) }], salesRep),
  FRESH: await make('FRESH', 'TECHNICAL_OFFICE', 'IN_PROGRESS', engineer, [sent(0.2), { action: 'take', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: ago(0.1) }]),
};

// The first run after deploy marks the baseline on an empty scope (nothing to summarise), then the scan on these six tells
// one notice per late quotation. A database that already ran the scan skips straight to the second call's work.
const scope = Object.values(out).map((q) => q.id);
await runLateScan({ now, inquiryIds: [] });
const scan = await runLateScan({ now, inquiryIds: scope });
console.log(JSON.stringify({ ...out, scan }));
await disconnectPrisma();
