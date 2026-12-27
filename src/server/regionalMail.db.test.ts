/** Mail about a quotation to a whole office goes to its region; the bell stays. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { getPrisma } from './db';
import { peopleOfOtherRegions } from './regionalMail';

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

  it('only a person whose teams are all elsewhere is left out; never a manager, never everybody', async () => {
    const all = ['local', 'africa', 'both', 'none', 'boss'].map((w) => id[w]);
    assert.deepEqual([...(await peopleOfOtherRegions(all, 'LOCAL'))], [id.africa]);
    assert.equal((await peopleOfOtherRegions(all, null)).size, 0);
    assert.equal((await peopleOfOtherRegions([id.africa], 'LOCAL')).size, 0);
  });
});
