import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { testPerson } from '../costingDoneTestFixture';
import type { RequestActor } from '../auth';
import { lateCountsByDepartment } from './lateReader';
import { runLateScan } from './lateNoticeScan';
import { getCompanyOverview } from '../companyOverviewService';
import { getTechnicalOfficeEngineerDashboard, listDepartmentQuotations, listTechnicalOfficeQuotations } from '../quotationFlowService';
import { getTechnicalOfficeFollowUp } from '../technicalOfficeFollowUpService';
import { lateState } from '../../domain/quotationFlow';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);
const DAY = 24 * 60 * 60 * 1000;

/**
 * R13 step 6L (LR5, LR11): the Procurement and Costing boxes' "Late only" list, the overview's late cards and the department
 * late counts are one rule. Quotations are written straight into the path tables with back-dated steps (14 days back is
 * ten working days whatever the weekday), on the isolated test database.
 */
describe('R13 step 6L: late in the Procurement and Costing boxes', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LB${Date.now().toString(36)}`;
  const created: string[] = [];
  const people: Record<string, RequestActor> = {};
  const now = new Date();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const numberOf = (name: string) => `INQ-${stamp}-${name}`;

  async function quotation(
    name: string,
    stage: string,
    toStatus: string,
    steps: Array<{ action: string; toStage: string; toStatus: string; at: Date }>,
    opts: { sentAt?: Date | null; stageEnteredAt?: Date; holder?: RequestActor } = {}
  ) {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: { inquiryNumber: numberOf(name), customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, status: 'SUBMITTED', inquiryGroupKey: `GRP-${stamp}-${name}`, createdAt: ago(30) },
    });
    const flow = await prisma.quotationFlow.create({
      data: {
        inquiryId: inquiry.id,
        inquiryGroupKey: inquiry.inquiryGroupKey,
        stage,
        toStatus,
        sentToTechnicalOfficeAt: opts.sentAt === undefined ? steps[0].at : opts.sentAt,
        ...(opts.stageEnteredAt ? { stageEnteredAt: opts.stageEnteredAt } : {}),
        ...(opts.holder ? { holderUserId: opts.holder.id } : {}),
      },
    });
    created.push(inquiry.id);
    for (const s of steps) {
      await prisma.quotationFlowEvent.create({
        data: { flowId: flow.id, inquiryId: inquiry.id, inquiryGroupKey: inquiry.inquiryGroupKey, action: s.action, department: s.toStage, toStage: s.toStage, toStatus: s.toStatus, createdAt: s.at },
      });
    }
    return inquiry.id;
  }

  /** A moment after which the Technical Office stay is within a working day of its limit, found with the rule itself (any weekday). */
  function nearLimitStart(): Date {
    for (let h = 30; h < 220; h += 1) {
      const at = new Date(now.getTime() - h * 3_600_000);
      const state = lateState({ createdAt: ago(30), events: [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', createdAt: at }], now, issued: false });
      if (state.closeToLimit) return at;
    }
    throw new Error('no near-limit start found');
  }

  before(async () => {
    await ensureIdentitySeed();
    people.procurement = await testPerson(stamp, 'proc', 'PROCUREMENT_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_MANAGER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    people.planning = await testPerson(stamp, 'plan', 'PLANNING_USER');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.toManager = await testPerson(stamp, 'tomgr', 'TECHNICAL_OFFICE_MANAGER');
    const send = { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' };
    await quotation('proc-late', 'PROCUREMENT', 'AT_PROCUREMENT', [{ ...send, at: ago(20) }, { action: 'send_to_procurement', toStage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', at: ago(14) }]);
    await quotation('proc-fresh', 'PROCUREMENT', 'AT_PROCUREMENT', [{ ...send, at: ago(3) }, { action: 'send_to_procurement', toStage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', at: ago(0.2) }]);
    await quotation('cost-late', 'COSTING', 'RELEASED', [{ ...send, at: ago(20) }, { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', at: ago(14) }]);
    await quotation('cost-question-late', 'COSTING_QUESTION', 'RELEASED', [{ ...send, at: ago(20) }, { action: 'send_to_costing', toStage: 'COSTING_QUESTION', toStatus: 'RELEASED', at: ago(14) }]);
    await quotation('cost-fresh', 'COSTING', 'RELEASED', [{ ...send, at: ago(3) }, { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', at: ago(0.2) }]);
    // Late at the Technical Office: it is not in either of these boxes.
    await quotation('to-late', 'TECHNICAL_OFFICE', 'IN_BOX', [{ ...send, at: ago(14) }]);
    // A draft Sales asked Costing about (never sent to the Technical Office): a stay in Costing, late.
    await quotation('cost-draft-question', 'COSTING_QUESTION', 'NOT_SENT', [{ action: 'send_to_costing', toStage: 'COSTING_QUESTION', toStatus: 'NOT_SENT', at: ago(14) }], { sentAt: null, stageEnteredAt: ago(14) });
    // Held by the engineer and late at Procurement (not the Technical Office's count), and one within a working day of the limit.
    await quotation('proc-late-held', 'PROCUREMENT', 'AT_PROCUREMENT', [{ ...send, at: ago(20) }, { action: 'send_to_procurement', toStage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', at: ago(14) }], { holder: people.engineer });
    await quotation('to-near-held', 'TECHNICAL_OFFICE', 'IN_PROGRESS', [{ action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', at: nearLimitStart() }], { holder: people.engineer });
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.quotationLateNotice.deleteMany({ where: { inquiryKey: { contains: stamp } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: Object.values(people).map((p) => p.id!) } } });
    await prisma.quotationFlowEvent.deleteMany({ where: { inquiryId: { in: created } } });
    await prisma.quotationFlow.deleteMany({ where: { inquiryId: { in: created } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: created } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: Object.values(people).map((p) => p.id!) } } });
    await disconnectPrisma();
  });

  const mine = <T extends { inquiryNumber: string }>(rows: T[]) => rows.filter((r) => r.inquiryNumber.includes(stamp)).map((r) => r.inquiryNumber.replace(`INQ-${stamp}-`, ''));

  it('Procurement box, Late only: the late quotation is listed, the fresh one and the other departments are not', async () => {
    const all = await listDepartmentQuotations('procurement', { pageSize: 100 }, people.procurement);
    assert.deepEqual(mine(all.rows as Array<{ inquiryNumber: string }>).sort(), ['proc-fresh', 'proc-late', 'proc-late-held'], 'the plain box lists all three');
    const late = await listDepartmentQuotations('procurement', { lateOnly: true, pageSize: 100 }, people.procurement);
    assert.deepEqual(mine(late.rows as Array<{ inquiryNumber: string }>).sort(), ['proc-late', 'proc-late-held']);
    for (const r of late.rows as Array<{ late?: boolean; lateDepartment?: string | null }>) {
      assert.equal(r.late, true, 'every listed row carries late');
      assert.equal(r.lateDepartment, 'PROCUREMENT');
    }
    const fresh = (all.rows as Array<{ inquiryNumber: string; late?: boolean }>).find((r) => r.inquiryNumber === numberOf('proc-fresh'));
    assert.ok(fresh && !fresh.late, 'the row that is not late carries no late');
  });

  it('Costing box, Late only: released and questions both count under Costing; the string "true" works too', async () => {
    const late = await listDepartmentQuotations('costing', { lateOnly: true, pageSize: 100 }, people.costing);
    assert.deepEqual(mine(late.rows as Array<{ inquiryNumber: string }>).sort(), ['cost-draft-question', 'cost-late', 'cost-question-late']);
    const viaQuery = await listDepartmentQuotations('costing', { lateOnly: 'true', pageSize: 100 }, people.costing);
    assert.equal(viaQuery.total, late.total);
    const questions = await listDepartmentQuotations('costing', { lateOnly: true, scope: 'questions', pageSize: 100 }, people.costing);
    assert.deepEqual(mine(questions.rows as Array<{ inquiryNumber: string }>).sort(), ['cost-draft-question', 'cost-question-late'], 'the Questions part is narrowed too');
  });

  it('the overview late cards, the department counts and the Late only lists are the same number', async () => {
    const counts = await lateCountsByDepartment(now);
    const overview = await getCompanyOverview(people.admin, now);
    const card = (section: string, key: string) => (overview.sections.find((s) => s.key === section)?.cards as Array<{ key: string; value: number }>).find((c) => c.key === key)?.value;
    assert.equal(card('procurement', 'late'), counts.PROCUREMENT);
    assert.equal(card('costing', 'late'), counts.COSTING);
    const procurementList = await listDepartmentQuotations('procurement', { lateOnly: true, pageSize: 100 }, people.procurement);
    const costingList = await listDepartmentQuotations('costing', { lateOnly: true, pageSize: 100 }, people.costing);
    assert.equal(procurementList.total, counts.PROCUREMENT, 'a number equals the list it opens (Procurement)');
    assert.equal(costingList.total, counts.COSTING, 'a number equals the list it opens (Costing)');
    assert.ok(counts.PROCUREMENT >= 2 && counts.COSTING >= 3 && counts.TECHNICAL_OFFICE >= 1, 'this run\'s late quotations are in the counts');
  });

  it('a Costing question on a draft is late in Costing: in Late only, in the Costing count, in the overview card, and Costing is told once', async () => {
    const late = await listDepartmentQuotations('costing', { lateOnly: true, pageSize: 100 }, people.costing);
    const row = (late.rows as Array<{ inquiryNumber: string; late?: boolean; lateDepartment?: string }>).find((r) => r.inquiryNumber === numberOf('cost-draft-question'));
    assert.ok(row, 'in the Costing box Late only list');
    assert.deepEqual([row.late, row.lateDepartment], [true, 'COSTING']);
    const draftId = (await getPrisma()!.commercialInquiry.findFirstOrThrow({ where: { inquiryNumber: numberOf('cost-draft-question') } })).id;
    const scoped = await lateCountsByDepartment(now, [draftId]);
    assert.equal(scoped.COSTING, 1, 'counted under Costing');
    const overview = await getCompanyOverview(people.admin, now);
    const costingCard = (overview.sections.find((s) => s.key === 'costing')?.cards as Array<{ key: string; value: number }>).find((c) => c.key === 'late')?.value;
    assert.equal(costingCard, (await lateCountsByDepartment(now)).COSTING, 'the overview card counts it with the others');
    const result = await runLateScan({ now, inquiryIds: [draftId], baselineKey: `BASELINE-${stamp}-DRAFT` });
    assert.equal(result.late, 1, 'the scan sees the stay');
    await getPrisma()!.quotationLateNotice.deleteMany({ where: { OR: [{ stayKey: `BASELINE-${stamp}-DRAFT` }, { inquiryKey: { contains: stamp } }] } });
  });

  it('a never-sent Sales draft is still not a stay: nothing is late there', async () => {
    const id = await quotation('sales-draft', 'SALES', 'NOT_SENT', [{ action: 'create', toStage: 'SALES', toStatus: 'NOT_SENT', at: ago(14) }], { sentAt: null, stageEnteredAt: ago(14) });
    assert.equal((await lateCountsByDepartment(now, [id])).SALES, 0);
  });

  it('Technical Office counts keep only quotations late at the Technical Office: one held and late at Procurement is not in them', async () => {
    const counts = await lateCountsByDepartment(now);
    const overview = await getCompanyOverview(people.admin, now);
    const card = (section: string, key: string) => (overview.sections.find((s) => s.key === section)?.cards as Array<{ key: string; value: number }>).find((c) => c.key === key)?.value;
    assert.equal(card('technicalOffice', 'late'), counts.TECHNICAL_OFFICE, 'the overview Technical Office card is the department count');
    const engineer = await getTechnicalOfficeEngineerDashboard(people.engineer);
    assert.equal(engineer.mineLate, 0, 'the engineer holds one that is late at Procurement: it is not "mine late"');
    assert.equal(engineer.late, counts.TECHNICAL_OFFICE, 'the engineer dashboard counts the same rows');
    const toList = await listTechnicalOfficeQuotations({ lateOnly: true, pageSize: 100 }, people.toManager);
    assert.ok(!mine(toList.rows as Array<{ inquiryNumber: string }>).includes('proc-late-held'), 'the Technical Office Late view does not list it');
    assert.equal(toList.total, counts.TECHNICAL_OFFICE, 'the Late view total is the same number');
    const procurement = await listDepartmentQuotations('procurement', { lateOnly: true, pageSize: 100 }, people.procurement);
    assert.ok(mine(procurement.rows as Array<{ inquiryNumber: string }>).includes('proc-late-held'), 'it is in the Procurement list, where it is late');
    // The row keeps its Late tag in a Technical Office list, titled with the department that has it.
    const plain = await listTechnicalOfficeQuotations({ pageSize: 100 }, people.toManager);
    const tagged = (plain.rows as Array<{ inquiryNumber: string; late?: boolean; lateDepartment?: string }>).find((r) => r.inquiryNumber === numberOf('proc-late-held'));
    assert.deepEqual([tagged?.late, tagged?.lateDepartment], [true, 'PROCUREMENT']);
  });

  it('the follow-up page counts the same rows as the lists its cards open: late and near the limit', async () => {
    const page = await getTechnicalOfficeFollowUp({ scope: 'engineer', id: people.engineer.id }, people.toManager, now);
    assert.equal(page.now.late, 0, 'the one late at Procurement is not the office\'s late');
    const nearList = await listTechnicalOfficeQuotations({ nearOnly: true, engineerId: people.engineer.id, pageSize: 100 }, people.toManager);
    assert.equal(page.now.nearLimit, nearList.total, 'the near-limit card equals the Near filter\'s list');
    assert.ok(mine(nearList.rows as Array<{ inquiryNumber: string }>).includes('to-near-held'));
    assert.equal(page.now.nearLimit, 1);
    const lateList = await listTechnicalOfficeQuotations({ lateOnly: true, engineerId: people.engineer.id, pageSize: 100 }, people.toManager);
    assert.equal(page.now.late, lateList.total, 'the late card equals the Late filter\'s list');
  });

  it('negative: another department cannot read the box, and Planning ignores the late filter (it has no late rule)', async () => {
    await assert.rejects(() => listDepartmentQuotations('procurement', { lateOnly: true }, people.costing), /Only Procurement/);
    await assert.rejects(() => listDepartmentQuotations('costing', { lateOnly: true }, people.procurement), /Only Costing/);
    const plain = await listDepartmentQuotations('planning', { pageSize: 100 }, people.planning);
    const filtered = await listDepartmentQuotations('planning', { lateOnly: true, pageSize: 100 }, people.planning);
    assert.equal(filtered.total, plain.total, 'Planning lists the same rows with or without the filter');
  });
});
