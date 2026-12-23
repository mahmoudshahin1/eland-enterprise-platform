import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import type { RequestActor } from './auth';
import { getSalesDashboard } from './salesDashboardService';
import { listSalesQuotationFlows } from './quotationFlowService';
import { approvalWaitingInquiryIds } from './salesApprovalQueue';
import { deleteSalesTeams, joinSalesTeam } from './costingDoneTestFixture';
import { randomTestPassword } from './testCredentials';
import { ALARM_DRUM_PRICE_MISSING, ALARM_FALLBACK_0PCT_MARGIN, ALARM_ZERO_MATERIAL_COST } from '../domain/pricingAlarms';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-4 review: the Sales manager's "Waiting for my approval" queue. A priced draft whose current version carries an
 * approval-required pricing alarm that no stored approval covers waits for a Sales manager of its region (or an
 * administrator) who may approve it by the Approve pricing rule: not its owner, not who priced it. The chip's count, the
 * list it opens and the dashboard total are the same number. Local test database only; everything created is removed.
 */
describe('Sales manager: waiting for my approval', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `WFA${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const userIds: string[] = [];
  const inquiryIds: string[] = [];
  const people = {} as Record<'rep' | 'mgrLocal' | 'mgrLocal2' | 'mgrEurope' | 'admin', RequestActor>;
  const q = {} as Record<string, string>;
  let customerId = '';

  async function person(key: keyof typeof people, roleCode: string): Promise<void> {
    const prisma = getPrisma()!;
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: randomTestPassword('WaitingApproval'),
        userType: 'internal',
        roles: { create: { roleId: role.id } },
      },
    });
    userIds.push(user.id);
    people[key] = { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [roleCode] };
  }

  /** A priced Sales quotation draft: one line with these alarm codes, priced by `pricedBy`, owned by `owner`. */
  async function quotation(
    key: string,
    opts: { region: 'LOCAL' | 'EXPORT_EUROPE'; alarms: string[]; owner?: keyof typeof people; pricedBy?: keyof typeof people; approved?: string[] | null; issued?: boolean }
  ) {
    const prisma = getPrisma()!;
    const number = `QUO-${stamp}-${key}`.toUpperCase();
    const owner = people[opts.owner ?? 'rep'];
    const pricer = people[opts.pricedBy ?? 'rep'];
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        inquiryGroupKey: number,
        customerId,
        customerName: `Company ${stamp}`,
        status: 'DRAFT',
        marketRegion: opts.region,
        salesAssigneeUserId: owner.id,
        createdBy: owner.name || 'x',
        commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' },
      },
    });
    inquiryIds.push(inquiry.id);
    const quotationRow = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: number,
        inquiryId: inquiry.id,
        customerId,
        customerName: `Company ${stamp}`,
        status: 'DRAFT',
        sellingPrice: 1000,
        commercialPricingStatus: 'PRICING_APPROVAL_REQUIRED',
        issuedAt: opts.issued ? new Date() : null,
        commercialOfferSnapshot: { salesPricedBy: { userId: pricer.id, name: pricer.name, at: new Date().toISOString() } },
        lines: { create: [{ lineNumber: 1, itemDescription: 'NYY 4x16', alarmCodes: opts.alarms }] },
      },
      include: { lines: true },
    });
    if (opts.approved) {
      await prisma.commercialQuotation.update({
        where: { id: quotationRow.id },
        data: { pricingAlarmApprovedCodes: [{ lineId: quotationRow.lines[0].id, codes: [...opts.approved].sort() }] },
      });
    }
    q[key] = inquiry.id;
  }

  const ids = async (who: keyof typeof people) => (await approvalWaitingInquiryIds(people[who])).filter((id) => inquiryIds.includes(id)).sort();
  const mine = (...keys: string[]) => keys.map((k) => q[k]).sort();

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    customerId = (await prisma.customer.create({ data: { code: `WFA${stamp}`.toUpperCase(), name: `Company ${stamp}`, status: 'ACTIVE' } })).id;
    await person('rep', 'SALES_REPRESENTATIVE');
    await person('mgrLocal', 'SALES_MANAGER');
    await person('mgrLocal2', 'SALES_MANAGER');
    await person('mgrEurope', 'SALES_MANAGER');
    await person('admin', 'SYSTEM_ADMINISTRATOR');
    await joinSalesTeam(stamp, people.mgrLocal, 'LOCAL');
    await joinSalesTeam(stamp, people.mgrLocal2, 'LOCAL');
    await joinSalesTeam(stamp, people.mgrEurope, 'EXPORT_EUROPE');
    // Waits: an approval-required alarm, no stored approval.
    await quotation('waitsLocal', { region: 'LOCAL', alarms: [ALARM_FALLBACK_0PCT_MARGIN] });
    await quotation('waitsEurope', { region: 'EXPORT_EUROPE', alarms: [ALARM_DRUM_PRICE_MISSING] });
    // Does not wait: approved (the stored approval covers the live alarm set), a hard-block alarm only, no alarm, issued.
    await quotation('approved', { region: 'LOCAL', alarms: [ALARM_FALLBACK_0PCT_MARGIN], approved: [ALARM_FALLBACK_0PCT_MARGIN] });
    await quotation('hardBlockOnly', { region: 'LOCAL', alarms: [ALARM_ZERO_MATERIAL_COST] });
    await quotation('noAlarm', { region: 'LOCAL', alarms: [] });
    await quotation('issued', { region: 'LOCAL', alarms: [ALARM_FALLBACK_0PCT_MARGIN], issued: true });
    // Waits again: approved for one alarm, then a re-cost added another (the approval no longer matches).
    await quotation('stale', { region: 'LOCAL', alarms: [ALARM_FALLBACK_0PCT_MARGIN, ALARM_DRUM_PRICE_MISSING], approved: [ALARM_FALLBACK_0PCT_MARGIN] });
    // The manager's own quotation, and one the manager priced: another manager or an administrator approves them.
    await quotation('ownedByMgrLocal', { region: 'LOCAL', alarms: [ALARM_FALLBACK_0PCT_MARGIN], owner: 'mgrLocal' });
    await quotation('pricedByMgrLocal', { region: 'LOCAL', alarms: [ALARM_FALLBACK_0PCT_MARGIN], pricedBy: 'mgrLocal' });
  });

  after(async () => {
    const prisma = getPrisma()!;
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: inquiryIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await deleteSalesTeams(stamp);
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await disconnectPrisma();
  });

  it('positive: a manager of the region sees the quotations of the region whose alarms wait for approval, including a stale approval', async () => {
    assert.deepEqual(await ids('mgrLocal2'), mine('waitsLocal', 'stale', 'ownedByMgrLocal', 'pricedByMgrLocal'));
    assert.deepEqual(await ids('mgrEurope'), mine('waitsEurope'));
  });

  it('negative: approved, hard-block-only, no-alarm and issued quotations are not waiting', async () => {
    const seen = await ids('admin');
    for (const key of ['approved', 'hardBlockOnly', 'noAlarm', 'issued']) assert.equal(seen.includes(q[key]), false, key);
  });

  it('negative: a manager does not wait for his own quotation or one he priced; another manager and an administrator do', async () => {
    const own = await ids('mgrLocal');
    assert.deepEqual(own, mine('waitsLocal', 'stale'));
    assert.ok((await ids('mgrLocal2')).includes(q.ownedByMgrLocal));
    assert.ok((await ids('mgrLocal2')).includes(q.pricedByMgrLocal));
    assert.deepEqual(await ids('admin'), mine('waitsLocal', 'waitsEurope', 'stale', 'ownedByMgrLocal', 'pricedByMgrLocal'));
  });

  it('negative: a manager of another region sees nothing of this region; a rep has no queue', async () => {
    assert.equal((await ids('mgrEurope')).includes(q.waitsLocal), false);
    assert.equal((await ids('mgrLocal')).includes(q.waitsEurope), false);
    assert.deepEqual(await approvalWaitingInquiryIds(people.rep), []);
  });

  it('the chip count, the list it opens and the dashboard total are one number', async () => {
    for (const who of ['mgrLocal', 'mgrLocal2', 'mgrEurope', 'admin'] as const) {
      const all = await approvalWaitingInquiryIds(people[who]);
      const dash = await getSalesDashboard(people[who]);
      assert.equal(dash.totals.waitingForMyApproval, all.length, `${who}: dashboard total`);
      const list = await listSalesQuotationFlows({ scope: 'all', counter: 'approval', pageSize: 100 }, people[who]);
      assert.equal(list.total, all.length, `${who}: list total`);
      assert.deepEqual(list.rows.map((r) => r.inquiryId).sort(), [...all].sort(), `${who}: list rows`);
    }
    const repList = await listSalesQuotationFlows({ scope: 'all', counter: 'approval', pageSize: 100 }, people.rep);
    assert.equal(repList.total, 0, 'a rep opens an empty list');
    assert.equal((await getSalesDashboard(people.rep)).totals.waitingForMyApproval, 0);
  });
});
