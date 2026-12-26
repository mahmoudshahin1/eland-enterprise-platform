import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { listTechnicalOfficeQuotations, runQuotationFlowAction } from './quotationFlowService';
import { getTechnicalOfficeManagerPilot } from './technicalOfficeManagerPilot';
import type { RequestActor } from './auth';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/** R13-12: the manager's pilot dashboard numbers are the totals of the lists they open, and only the manager reads them. */
describe('R13-12 Technical Office manager pilot numbers', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `MP${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let seq = 0;

  async function person(key: string, roles: string[]): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const rows = await prisma.role.findMany({ where: { code: { in: roles } } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: 'internal', roles: { create: rows.map((r) => ({ roleId: r.id })) } },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles };
  }
  async function sent(region: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA') {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const inq = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000, drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }] } }] },
      },
    });
    await runQuotationFlowAction(inq.id, { action: 'send_to_technical_office', marketRegion: region, priority: 'NORMAL' }, people.sales);
    return inq;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', ['SALES_REPRESENTATIVE']);
    people.eng = await person('eng', ['TECHNICAL_OFFICE_ENGINEER']);
    people.mgr = await person('mgr', ['TECHNICAL_OFFICE_MANAGER']);
  });
  after(async () => {
    const prisma = getPrisma()!;
    const rows = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = rows.map((r) => r.id);
    await prisma.emailOutbox.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('every number equals the total of the list it opens; the series add up to the classification total', async () => {
    await sent('LOCAL');
    await sent('LOCAL');
    await sent('EXPORT_EUROPE');
    const africa = await sent('EXPORT_AFRICA');
    await runQuotationFlowAction(africa.id, { action: 'take' }, people.eng);
    const pilot = await getTechnicalOfficeManagerPilot(people.mgr);

    for (const c of pilot.classifications) {
      const total = await listTechnicalOfficeQuotations({ ...c.total.open.query, pageSize: 1 }, people.mgr);
      assert.equal(c.total.count, total.total, `${c.label} total`);
      for (const s of c.byStatus) {
        const list = await listTechnicalOfficeQuotations({ ...s.open.query, pageSize: 1 }, people.mgr);
        assert.equal(s.count, list.total, `${c.label} / ${s.label}`);
      }
      // The four statuses cover a classification's open work: nothing is counted twice, nothing is dropped.
      assert.equal(c.byStatus.reduce((n, s) => n + s.count, 0), c.total.count, `${c.label}: statuses add up`);
    }
    for (const o of pilot.owners) {
      const list = await listTechnicalOfficeQuotations({ ...o.open.query, pageSize: 1 }, people.mgr);
      assert.equal(o.count, list.total, `owner ${o.label}`);
    }
    const byKey = (k: string) => pilot.classifications.find((c) => c.key === k)!;
    assert.ok(byKey('LOCAL').total.count >= 2);
    assert.ok(byKey('EXPORT_EUROPE').total.count >= 1);
    assert.ok(byKey('EXPORT_AFRICA').byStatus.find((s) => s.key === 'IN_PROGRESS')!.count >= 1);
    assert.ok(pilot.owners.find((o) => o.key === 'TECHNICAL_OFFICE')!.count >= 4);
  });

  it('Export Europe and Export Africa are separate series, and together they are the Export classification', async () => {
    const pilot = await getTechnicalOfficeManagerPilot(people.mgr);
    const exportList = await listTechnicalOfficeQuotations({ scope: 'tracking', classification: 'EXPORT', pageSize: 1 }, people.mgr);
    const europe = pilot.classifications.find((c) => c.key === 'EXPORT_EUROPE')!.total.count;
    const africa = pilot.classifications.find((c) => c.key === 'EXPORT_AFRICA')!.total.count;
    assert.equal(europe + africa, exportList.total);
  });

  it('negative: an engineer and a Sales user are refused', async () => {
    await assert.rejects(() => getTechnicalOfficeManagerPilot(people.eng), /manager/i);
    await assert.rejects(() => getTechnicalOfficeManagerPilot(people.sales), /manager/i);
  });
});
