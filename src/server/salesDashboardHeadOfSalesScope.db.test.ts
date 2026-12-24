import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getSalesDashboard } from './salesDashboardService';
import type { RequestActor } from './auth';
import { deleteSalesTeams, deleteTestInquiries, joinSalesTeam, testPerson } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-0 review fix (item 4): D8's Head of Sales scope (isAdmin || UserAccount.isHeadOfSales), on a real database,
 * distinguished from merely covering every region through team membership. One rep's work is spread across the
 * three market regions and a fourth, regionless record; four kinds of manager read the same data:
 * - the explicit Head of Sales flag (no team at all) sees every region, the regionless record included;
 * - a manager whose only team covers one region sees that region only;
 * - a manager whose teams happen to cover all three regions, but without the flag, still misses the regionless
 *   record — proving the scope is the explicit flag, never "covers every region";
 * - a manager with no team and no flag sees nothing: every counter is 0, the rep list is empty.
 */
describe('D8: Head of Sales dashboard scope, distinguished from covering every region', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `HOS${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const inquiryIds: string[] = [];

  /** A minimal Sales quotation "waiting on Sales" (RETURNED), owned by `salesUserId`, in `region` (null = no region). */
  async function returnedToSales(name: string, salesUserId: string, region: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA' | null) {
    const prisma = getPrisma()!;
    const number = `INQ-${stamp}-${name}`;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        marketRegion: region,
        status: 'DRAFT',
      },
    });
    await prisma.quotationFlow.create({
      data: { inquiryId: inquiry.id, inquiryGroupKey: number, stage: 'SALES', toStatus: 'RETURNED_TO_SALES', salesUserId },
    });
    inquiryIds.push(inquiry.id);
    return inquiry.id;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.rep = await testPerson(stamp, 'rep', 'SALES_REPRESENTATIVE');
    people.flagManager = await testPerson(stamp, 'flagmgr', 'SALES_MANAGER');
    people.localManager = await testPerson(stamp, 'localmgr', 'SALES_MANAGER');
    people.allRegionsManager = await testPerson(stamp, 'allmgr', 'SALES_MANAGER');
    people.noRegionManager = await testPerson(stamp, 'noregionmgr', 'SALES_MANAGER');

    const prisma = getPrisma()!;
    await prisma.userAccount.update({ where: { id: people.flagManager.id as string }, data: { isHeadOfSales: true } });

    await joinSalesTeam(stamp, people.localManager, 'LOCAL');
    await joinSalesTeam(stamp, people.allRegionsManager, 'LOCAL');
    await joinSalesTeam(stamp, people.allRegionsManager, 'EXPORT_EUROPE');
    await joinSalesTeam(stamp, people.allRegionsManager, 'EXPORT_AFRICA');
    // people.noRegionManager and people.flagManager join no Sales team at all.

    await returnedToSales('LOCAL', people.rep.id as string, 'LOCAL');
    await returnedToSales('EUROPE', people.rep.id as string, 'EXPORT_EUROPE');
    await returnedToSales('AFRICA', people.rep.id as string, 'EXPORT_AFRICA');
    await returnedToSales('NOREGION', people.rep.id as string, null);
  });

  after(async () => {
    const prisma = getPrisma()!;
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  // The dashboard's totals and byRegion matrix are company-wide for a team scope (every Sales rep's data, not only
  // this test's own); on a shared, non-isolated database other rows can inflate them, so every assertion here reads
  // the per-rep row, which is always grouped by this rep's own id and so is exact regardless of other data.
  function repRow(d: Awaited<ReturnType<typeof getSalesDashboard>>) {
    const row = d.reps.find((r) => r.id === people.rep.id);
    assert.ok(row, 'this rep has a row');
    return row!;
  }

  it('the Head of Sales flag (no team) sees all three regions and the regionless record', async () => {
    const d = await getSalesDashboard(people.flagManager);
    assert.equal(repRow(d).waitingOnSales, 4);
    assert.equal(d.noRegionAssigned, false, 'the flag means there is something to show, even with no team');
  });

  it('a manager whose only team covers LOCAL sees LOCAL only', async () => {
    const d = await getSalesDashboard(people.localManager);
    assert.equal(repRow(d).waitingOnSales, 1);
    assert.equal(d.noRegionAssigned, false);
  });

  it('a manager covering all three regions through team membership, but without the flag, still misses the regionless record', async () => {
    const d = await getSalesDashboard(people.allRegionsManager);
    assert.equal(repRow(d).waitingOnSales, 3, 'LOCAL + EXPORT_EUROPE + EXPORT_AFRICA, never the regionless one');
    assert.equal(d.noRegionAssigned, false);
  });

  it('a manager with no team and no flag sees nothing: every counter is 0, the rep list is empty, and noRegionAssigned is true', async () => {
    const d = await getSalesDashboard(people.noRegionManager);
    assert.equal(d.scope, 'team');
    assert.equal(d.noRegionAssigned, true);
    assert.equal(d.totals.waitingOnSales, 0);
    assert.equal(d.totals.open, 0);
    assert.equal(d.totals.atTechnicalOffice, 0);
    assert.equal(d.totals.atCosting, 0);
    assert.equal(d.totals.priced, 0);
    assert.deepEqual(d.reps, []);
    for (const w of d.byWhereNow) assert.equal(w.count, 0, w.key);
  });

  it('a Sales rep (not a manager) is never flagged noRegionAssigned', async () => {
    const d = await getSalesDashboard(people.rep);
    assert.equal(d.scope, 'mine');
    assert.equal(d.noRegionAssigned, false);
  });
});
