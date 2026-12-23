import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { listSalesQuotationFlows } from './quotationFlowService';
import { getSalesDashboard } from './salesDashboardService';
import type { RequestActor } from './auth';
import { deleteSalesTeams, joinSalesTeam, testPerson } from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * SM3 (owner answer, 23 Dec): a Sales manager with regions assigned sees only their own regions in the Sales list, the same scope the
 * dashboard counts with, enforced on the server; the card's number and the list it opens agree. The Head of Sales (flag) and the
 * administrator see all; a manager with no region sees none; a manager outside a quotation's region does not list it.
 */
describe('the Sales list is scoped to the manager\'s regions, like the dashboard (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SRS${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const numbers: Record<string, string> = {};
  let customerId = '';

  async function draft(key: string, region: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA') {
    const prisma = getPrisma()!;
    const inquiryNumber = `INQ-${stamp}-${key}`;
    numbers[key] = inquiryNumber;
    await prisma.commercialInquiry.create({
      data: {
        inquiryNumber, inquiryGroupKey: inquiryNumber, versionNo: 1, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, status: 'DRAFT', isCurrent: true,
        marketRegion: region, createdBy: people.rep.name ?? 'rep', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' },
      } as never,
    });
  }
  const listed = async (actor: RequestActor) => {
    const out = await listSalesQuotationFlows({ scope: 'all', search: stamp, pageSize: 100 } as never, actor);
    return out.rows.map((r: { inquiryNumber: string }) => r.inquiryNumber).sort();
  };

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    customerId = (await prisma.customer.create({ data: { code: `SR-${stamp}`, name: `Owner ${stamp}` } })).id;
    people.rep = await testPerson(stamp, 'rep', 'SALES_REPRESENTATIVE');
    people.managerLocal = await testPerson(stamp, 'mgrlocal', 'SALES_MANAGER');
    people.managerEurope = await testPerson(stamp, 'mgreurope', 'SALES_MANAGER');
    people.managerNoTeam = await testPerson(stamp, 'mgrnoteam', 'SALES_MANAGER');
    people.head = await testPerson(stamp, 'head', 'SALES_MANAGER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    await prisma.userAccount.update({ where: { id: people.head.id! }, data: { isHeadOfSales: true } });
    await joinSalesTeam(stamp, people.managerLocal, 'LOCAL');
    await joinSalesTeam(stamp, people.managerEurope, 'EXPORT_EUROPE');
    await draft('local', 'LOCAL');
    await draft('europe', 'EXPORT_EUROPE');
    await draft('europe2', 'EXPORT_EUROPE');
    await draft('africa', 'EXPORT_AFRICA');
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await disconnectPrisma();
  });

  it('a manager lists only the regions they manage; a manager of another region does not list them', async () => {
    assert.deepEqual(await listed(people.managerLocal), [numbers.local]);
    assert.deepEqual(await listed(people.managerEurope), [numbers.europe, numbers.europe2].sort());
  });

  it('a manager with no region assigned lists none; the Head of Sales (flag) and the administrator list all', async () => {
    assert.deepEqual(await listed(people.managerNoTeam), []);
    const all = [numbers.local, numbers.europe, numbers.europe2, numbers.africa].sort();
    assert.deepEqual(await listed(people.head), all);
    assert.deepEqual(await listed(people.admin), all);
  });

  it('the list does not let the request widen the scope: a region filter for a region the manager does not manage lists nothing', async () => {
    const out = await listSalesQuotationFlows({ scope: 'all', search: stamp, region: 'EXPORT_AFRICA', pageSize: 100 } as never, people.managerLocal);
    assert.deepEqual(out.rows, []);
    const own = await listSalesQuotationFlows({ scope: 'all', search: stamp, region: 'LOCAL', pageSize: 100 } as never, people.managerLocal);
    assert.equal(own.rows.length, 1);
  });

  it('the dashboard card and the list it opens agree for every viewer', async () => {
    for (const who of [people.managerLocal, people.managerEurope, people.managerNoTeam, people.head, people.admin]) {
      const dash = await getSalesDashboard(who);
      const list = await listSalesQuotationFlows({ scope: 'all', whereNow: 'DRAFT', pageSize: 100 } as never, who);
      assert.equal(dash.totals.drafts, list.total, `${who.name}: the Drafts card and its list show the same number`);
    }
  });
});
