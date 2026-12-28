/** Mail about a quotation to a whole office goes to its region; the bell stays. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { getPrisma } from './db';
import { peopleOfOtherRegions } from './regionalMail';
import { notifyWorkflowTransition } from './workflowNotificationService';

const stamp = `rm${Date.now()}`;

describe('people of other regions', { skip: !process.env.DATABASE_URL }, () => {
  const id: Record<string, string> = {};
  before(async () => {
    const prisma = getPrisma()!;
    const department = await prisma.orgDepartment.findFirstOrThrow({ where: { code: 'TECHNICAL_OFFICE' } });
    for (const region of ['LOCAL', 'EXPORT_AFRICA'] as const) id[region] = (await prisma.orgTeam.create({ data: { name: `${stamp} ${region}`, code: `${stamp}${region}`, departmentId: department.id, marketRegion: region } as never })).id;
    const manager = await prisma.role.upsert({ where: { code: 'TECHNICAL_OFFICE_MANAGER' }, update: {}, create: { code: 'TECHNICAL_OFFICE_MANAGER', name: 'Technical Office Manager' } });
    for (const [who, teams] of [['local', ['LOCAL']], ['africa', ['EXPORT_AFRICA']], ['both', ['LOCAL', 'EXPORT_AFRICA']], ['none', []], ['boss', ['EXPORT_AFRICA']]] as const) {
      id[who] = (await prisma.userAccount.create({ data: { username: `${stamp}${who}`, email: `${stamp}${who}@energya.local`, fullName: who, passwordHash: 'none', userType: 'internal', isActive: true, ...(who === 'boss' ? { roles: { create: { roleId: manager.id } } } : {}), orgTeamMemberships: { create: teams.map((t) => ({ teamId: id[t], position: 'Engineer' })) } } as never })).id;
    }
  });
  after(async () => {
    const prisma = getPrisma()!;
    await prisma.orgTeamMember.deleteMany({ where: { teamId: { in: [id.LOCAL, id.EXPORT_AFRICA] } } });
    await prisma.userAccount.deleteMany({ where: { email: { startsWith: stamp } } });
    await prisma.orgTeam.deleteMany({ where: { id: { in: [id.LOCAL, id.EXPORT_AFRICA] } } });
  });

  it('only a person whose teams are all elsewhere is left out, a regional manager too; never everybody', async () => {
    const all = ['local', 'africa', 'both', 'none', 'boss'].map((w) => id[w]);
    assert.deepEqual([...(await peopleOfOtherRegions(all, 'LOCAL'))], [id.africa, id.boss]);
    assert.equal((await peopleOfOtherRegions(all, null)).size, 0);
    assert.equal((await peopleOfOtherRegions([id.africa], 'LOCAL')).size, 0);
  });

  it("a sales order's mail to the Technical Office stays in the quotation's region; the bell stays", async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({ data: { inquiryNumber: `${stamp}-INQ`, customerId: stamp, customerName: stamp, status: 'QUOTED', currency: 'USD', marketRegion: 'LOCAL' } as never });
    const mailed: string[] = [];
    const bells: string[] = [];
    await notifyWorkflowTransition('SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE', { inquiryId: inquiry.id, salesOrderNumber: 'SO-1' }, {
      teamEmails: (extra) => extra,
      enqueueEmail: (async (mail: { toAddress: string }) => { mailed.push(mail.toAddress); }) as never,
      createUserNotification: (async (bell: { userAccountId?: string }) => { bells.push(String(bell.userAccountId)); return {}; }) as never,
    });
    assert.ok(bells.includes(id.boss), 'the other region keeps its bell');
    assert.ok(!mailed.includes(`${stamp}boss@energya.local`), 'and gets no mail');
    await prisma.commercialInquiry.delete({ where: { id: inquiry.id } });
  });
});
