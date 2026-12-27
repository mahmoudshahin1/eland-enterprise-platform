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
    // R13-3 (O2): Musab and Aya are added as Technical Office managers (Section Heads) beside the original manager.
    const managers = FLOW_ACCOUNTS.filter((a) => a.role === 'TECHNICAL_OFFICE_MANAGER');
    assert.deepEqual(managers.map((m) => m.username).sort(), ['to.africa.manager', 'to.aya', 'to.europe.manager', 'to.mohamed.abdelsattar', 'to.musab']);
    const overAll = managers.find((m) => m.fullName === 'Mohamed Abdel Sattar')!;
    assert.deepEqual(overAll.teams.map((t) => t.code).sort(), ['TO-AFRICA', 'TO-EUROPE', 'TO-LOCAL']);
    for (const region of ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA']) {
      assert.equal(FLOW_TEAMS.filter((t) => t.marketRegion === region).length, 2, region);
    }
    const codes = new Set(FLOW_TEAMS.map((t) => t.code));
    for (const a of FLOW_ACCOUNTS) for (const t of a.teams) assert.ok(codes.has(t.code), `${a.username} -> ${t.code}`);
    assert.equal(new Set(FLOW_ACCOUNTS.map((a) => a.email)).size, FLOW_ACCOUNTS.length);
  });

  it('27 December: every department has a manager, a section head and two staff; Sales and the Technical Office per region', () => {
    for (const team of FLOW_TEAMS) {
      const at = (position: string) => FLOW_ACCOUNTS.filter((a) => a.teams.some((t) => t.code === team.code && t.position === position));
      assert.ok(at('MANAGER').length >= 1, `${team.code}: manager`);
      assert.equal(at('SUPERVISOR').length, 1, `${team.code}: section head`);
      assert.equal(at('ENGINEER').length, 2, `${team.code}: staff`);
      if (team.department === 'TECHNICAL_OFFICE') assert.equal(at('SUPERVISOR')[0].sectionHead, true, team.code);
    }
    assert.equal(new Set(FLOW_TEAMS.map((t) => t.department)).size, 6);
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

  it('R13-3 (O2): Musab and Aya are create-only accounts on the energya.local pattern with the Technical Office manager role', () => {
    for (const username of ['to.musab', 'to.aya']) {
      const a = FLOW_ACCOUNTS.find((x) => x.username === username)!;
      assert.equal(a.email, `${username}@energya.local`);
      assert.equal(a.role, 'TECHNICAL_OFFICE_MANAGER');
      assert.equal(a.department, 'Technical Office');
      assert.equal(a.createOnly, true);
    }
  });

  it('R13-3 (O2): a create-only account is added once and an existing account is left exactly as it is', { skip: !hasDb && 'DATABASE_URL not set' }, async () => {
    const stamp = `qfc${Date.now().toString(36)}`;
    const teams: FlowTeamDef[] = [{ code: `${stamp}-TO`, name: 'TO test', department: 'TECHNICAL_OFFICE', marketRegion: 'LOCAL' }];
    const accounts: FlowAccountDef[] = [
      { email: `${stamp}.head@test.local`, username: `${stamp}.head`, fullName: 'Head', role: 'TECHNICAL_OFFICE_MANAGER', department: 'Technical Office', teams: [{ code: `${stamp}-TO`, position: 'MANAGER' }], createOnly: true },
    ];
    const prisma = getPrisma()!;
    await seedQuotationFlowAccounts('a-long-test-password-1', { teams, accounts });
    const first = await prisma.userAccount.findUnique({ where: { email: accounts[0].email } });
    assert.ok(first, 'created the first time');
    await prisma.userAccount.update({ where: { id: first.id }, data: { fullName: 'Renamed by Admin' } });
    await seedQuotationFlowAccounts('another-long-password-2', { teams, accounts });
    const second = await prisma.userAccount.findUnique({ where: { email: accounts[0].email }, include: { roles: true } });
    assert.equal(second?.fullName, 'Renamed by Admin', 'the second run does not touch it');
    assert.equal(second?.passwordHash, first.passwordHash, 'nor its password');
    assert.equal(second?.roles.length, 1);
    await prisma.userAccount.deleteMany({ where: { email: accounts[0].email } });
    await prisma.orgTeam.deleteMany({ where: { code: `${stamp}-TO` } });
  });

  after(async () => {
    await disconnectPrisma();
  });
});
