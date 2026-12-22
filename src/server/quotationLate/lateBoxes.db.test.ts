import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { testPerson } from '../costingDoneTestFixture';
import type { RequestActor } from '../auth';
import { lateCountsByDepartment } from './lateReader';
import { getCompanyOverview } from '../companyOverviewService';
import { listDepartmentQuotations } from '../quotationFlowService';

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

  async function quotation(name: string, stage: string, toStatus: string, steps: Array<{ action: string; toStage: string; toStatus: string; at: Date }>) {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: { inquiryNumber: numberOf(name), customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, status: 'SUBMITTED', inquiryGroupKey: `GRP-${stamp}-${name}`, createdAt: ago(30) },
    });
    const flow = await prisma.quotationFlow.create({
      data: { inquiryId: inquiry.id, inquiryGroupKey: inquiry.inquiryGroupKey, stage, toStatus, sentToTechnicalOfficeAt: steps[0].at },
    });
    created.push(inquiry.id);
    for (const s of steps) {
      await prisma.quotationFlowEvent.create({
        data: { flowId: flow.id, inquiryId: inquiry.id, inquiryGroupKey: inquiry.inquiryGroupKey, action: s.action, department: s.toStage, toStage: s.toStage, toStatus: s.toStatus, createdAt: s.at },
      });
    }
    return inquiry.id;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.procurement = await testPerson(stamp, 'proc', 'PROCUREMENT_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_MANAGER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    people.planning = await testPerson(stamp, 'plan', 'PLANNING_USER');
    const send = { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' };
    await quotation('proc-late', 'PROCUREMENT', 'AT_PROCUREMENT', [{ ...send, at: ago(20) }, { action: 'send_to_procurement', toStage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', at: ago(14) }]);
    await quotation('proc-fresh', 'PROCUREMENT', 'AT_PROCUREMENT', [{ ...send, at: ago(3) }, { action: 'send_to_procurement', toStage: 'PROCUREMENT', toStatus: 'AT_PROCUREMENT', at: ago(0.2) }]);
    await quotation('cost-late', 'COSTING', 'RELEASED', [{ ...send, at: ago(20) }, { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', at: ago(14) }]);
    await quotation('cost-question-late', 'COSTING_QUESTION', 'RELEASED', [{ ...send, at: ago(20) }, { action: 'ask_costing', toStage: 'COSTING_QUESTION', toStatus: 'RELEASED', at: ago(14) }]);
    await quotation('cost-fresh', 'COSTING', 'RELEASED', [{ ...send, at: ago(3) }, { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', at: ago(0.2) }]);
    // Late at the Technical Office: it is not in either of these boxes.
    await quotation('to-late', 'TECHNICAL_OFFICE', 'IN_BOX', [{ ...send, at: ago(14) }]);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.quotationFlowEvent.deleteMany({ where: { inquiryId: { in: created } } });
    await prisma.quotationFlow.deleteMany({ where: { inquiryId: { in: created } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: created } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: Object.values(people).map((p) => p.id!) } } });
    await disconnectPrisma();
  });

  const mine = <T extends { inquiryNumber: string }>(rows: T[]) => rows.filter((r) => r.inquiryNumber.includes(stamp)).map((r) => r.inquiryNumber.replace(`INQ-${stamp}-`, ''));

  it('Procurement box, Late only: the late quotation is listed, the fresh one and the other departments are not', async () => {
    const all = await listDepartmentQuotations('procurement', { pageSize: 100 }, people.procurement);
    assert.deepEqual(mine(all.rows as Array<{ inquiryNumber: string }>).sort(), ['proc-fresh', 'proc-late'], 'the plain box lists both');
    const late = await listDepartmentQuotations('procurement', { lateOnly: true, pageSize: 100 }, people.procurement);
    assert.deepEqual(mine(late.rows as Array<{ inquiryNumber: string }>), ['proc-late']);
    for (const r of late.rows as Array<{ late?: boolean; lateDepartment?: string | null }>) {
      assert.equal(r.late, true, 'every listed row carries late');
      assert.equal(r.lateDepartment, 'PROCUREMENT');
    }
    const fresh = (all.rows as Array<{ inquiryNumber: string; late?: boolean }>).find((r) => r.inquiryNumber === numberOf('proc-fresh'));
    assert.ok(fresh && !fresh.late, 'the row that is not late carries no late');
  });

  it('Costing box, Late only: released and questions both count under Costing; the string "true" works too', async () => {
    const late = await listDepartmentQuotations('costing', { lateOnly: true, pageSize: 100 }, people.costing);
    assert.deepEqual(mine(late.rows as Array<{ inquiryNumber: string }>).sort(), ['cost-late', 'cost-question-late']);
    const viaQuery = await listDepartmentQuotations('costing', { lateOnly: 'true', pageSize: 100 }, people.costing);
    assert.equal(viaQuery.total, late.total);
    const questions = await listDepartmentQuotations('costing', { lateOnly: true, scope: 'questions', pageSize: 100 }, people.costing);
    assert.deepEqual(mine(questions.rows as Array<{ inquiryNumber: string }>), ['cost-question-late'], 'the Questions part is narrowed too');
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
    assert.ok(counts.PROCUREMENT >= 1 && counts.COSTING >= 2 && counts.TECHNICAL_OFFICE >= 1, 'this run\'s late quotations are in the counts');
  });

  it('negative: another department cannot read the box, and Planning ignores the late filter (it has no late rule)', async () => {
    await assert.rejects(() => listDepartmentQuotations('procurement', { lateOnly: true }, people.costing), /Only Procurement/);
    await assert.rejects(() => listDepartmentQuotations('costing', { lateOnly: true }, people.procurement), /Only Costing/);
    const plain = await listDepartmentQuotations('planning', { pageSize: 100 }, people.planning);
    const filtered = await listDepartmentQuotations('planning', { lateOnly: true, pageSize: 100 }, people.planning);
    assert.equal(filtered.total, plain.total, 'Planning lists the same rows with or without the filter');
  });
});
