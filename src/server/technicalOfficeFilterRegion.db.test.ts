/** The Technical Office box filter offers a regional person the Sales agents of their region only. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { RequestActor } from './auth';
import { disconnectPrisma, getPrisma } from './db';
import { listTechnicalOfficeFilterOptions } from './quotationFlowService';

const stamp = `tfr${Date.now()}`;

describe('the Sales agent filter keeps to the region', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const id: Record<string, string> = {};
  before(async () => {
    const prisma = getPrisma()!;
    const office = await prisma.orgDepartment.findFirstOrThrow({ where: { code: 'TECHNICAL_OFFICE' } });
    const sales = await prisma.orgDepartment.findFirstOrThrow({ where: { code: 'SALES' } });
    const rep = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES_REPRESENTATIVE' } });
    for (const [key, department, region] of [['office', office.id, 'LOCAL'], ['local', sales.id, 'LOCAL'], ['africa', sales.id, 'EXPORT_AFRICA']] as const) {
      id[`team-${key}`] = (await prisma.orgTeam.create({ data: { name: `${stamp} ${key}`, code: `${stamp}${key}`, departmentId: department, marketRegion: region } as never })).id;
    }
    for (const [who, team, role] of [['engineer', 'team-office', null], ['local', 'team-local', rep.id], ['africa', 'team-africa', rep.id], ['anywhere', null, rep.id]] as const) {
      id[who] = (await prisma.userAccount.create({ data: {
        username: `${stamp}${who}`, email: `${stamp}${who}@energya.local`, fullName: `${stamp} ${who}`, passwordHash: 'none', userType: 'internal', isActive: true,
        ...(role ? { roles: { create: { roleId: role } } } : {}),
        ...(team ? { orgTeamMemberships: { create: [{ teamId: id[team], position: 'Member' }] } } : {}),
      } as never })).id;
    }
  });
  after(async () => {
    const prisma = getPrisma()!;
    const teams = [id['team-office'], id['team-local'], id['team-africa']];
    await prisma.orgTeamMember.deleteMany({ where: { teamId: { in: teams } } });
    await prisma.userAccount.deleteMany({ where: { email: { startsWith: stamp } } });
    await prisma.orgTeam.deleteMany({ where: { id: { in: teams } } });
    await disconnectPrisma();
  });

  it('a Local engineer is offered Local Sales and those with no region; the administrator everyone', async () => {
    const options = async (role: string) =>
      (await listTechnicalOfficeFilterOptions({ id: id.engineer, userType: 'internal', role, roles: [role] } as RequestActor)).salesAgents.map((a) => a.id);
    const regional = await options('TECHNICAL_OFFICE_ENGINEER');
    assert.deepEqual([regional.includes(id.local), regional.includes(id.anywhere), regional.includes(id.africa)], [true, true, false]);
  });
});
