import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { FLOW_ACCOUNTS, FLOW_TEAMS, seedQuotationFlowAccounts, type FlowAccountDef, type FlowTeamDef } from './quotationFlowAccounts';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

describe('Technical Office path sample accounts', () => {
  it('cover every department and region, with one Technical Office manager over all three teams', () => {
    const roles = new Set(FLOW_ACCOUNTS.map((a) => a.role));
    for (const r of ['SALES_MANAGER', 'SALES_REPRESENTATIVE', 'TECHNICAL_OFFICE_MANAGER', 'TECHNICAL_OFFICE_ENGINEER', 'COSTING_USER', 'PROCUREMENT_USER', 'PLANNING_USER']) {
      assert.ok(roles.has(r), r);
    }
    const managers = FLOW_ACCOUNTS.filter((a) => a.role === 'TECHNICAL_OFFICE_MANAGER');
    assert.equal(managers.length, 1);
    assert.equal(managers[0].fullName, 'Mohamed Abdel Sattar');
    assert.deepEqual(managers[0].teams.map((t) => t.code).sort(), ['TO-AFRICA', 'TO-EUROPE', 'TO-LOCAL']);
    for (const region of ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA']) {
      assert.equal(FLOW_TEAMS.filter((t) => t.marketRegion === region).length, 2, region);
    }
    const codes = new Set(FLOW_TEAMS.map((t) => t.code));
    for (const a of FLOW_ACCOUNTS) for (const t of a.teams) assert.ok(codes.has(t.code), `${a.username} -> ${t.code}`);
    assert.equal(new Set(FLOW_ACCOUNTS.map((a) => a.email)).size, FLOW_ACCOUNTS.length);
  });

  it('seeds idempotently into the database', { skip: !hasDb && 'DATABASE_URL not set' }, async () => {
    const stamp = `qfa${Date.now().toString(36)}`;
    const teams: FlowTeamDef[] = [
      { code: `${stamp}-TO`, name: 'TO test', department: 'TECHNICAL_OFFICE', marketRegion: 'EXPORT_AFRICA' },
      { code: `${stamp}-PL`, name: 'Planning test', department: 'PLANNING', marketRegion: null },
    ];
    const accounts: FlowAccountDef[] = [
      { email: `${stamp}.eng@test.local`, username: `${stamp}.eng`, fullName: 'Eng', role: 'TECHNICAL_OFFICE_ENGINEER', department: 'Technical Office', teams: [{ code: `${stamp}-TO`, position: 'ENGINEER' }] },
      { email: `${stamp}.plan@test.local`, username: `${stamp}.plan`, fullName: 'Plan', role: 'PLANNING_USER', department: 'Planning', teams: [{ code: `${stamp}-PL`, position: 'ENGINEER' }] },
    ];
    await seedQuotationFlowAccounts('a-long-test-password-1', { teams, accounts });
    await seedQuotationFlowAccounts('a-long-test-password-1', { teams, accounts });
    const prisma = getPrisma()!;
    const users = await prisma.userAccount.findMany({
      where: { email: { in: accounts.map((a) => a.email) } },
      include: { roles: { include: { role: true } }, orgTeamMemberships: { include: { team: true } } },
    });
    assert.equal(users.length, 2);
    for (const u of users) {
      assert.equal(u.roles.length, 1);
      assert.equal(u.orgTeamMemberships.length, 1);
      assert.notEqual(u.passwordHash, 'a-long-test-password-1');
    }
    const eng = users.find((u) => u.email.startsWith(`${stamp}.eng`))!;
    assert.equal(eng.orgTeamMemberships[0].team.marketRegion, 'EXPORT_AFRICA');
    await prisma.userAccount.deleteMany({ where: { email: { in: accounts.map((a) => a.email) } } });
    await prisma.orgTeam.deleteMany({ where: { code: { in: teams.map((t) => t.code) } } });
  });

  after(async () => {
    await disconnectPrisma();
  });
});
