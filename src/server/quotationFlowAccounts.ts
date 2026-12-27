/**
 * Sample accounts for the Technical Office path, split by department and team.
 * Every department has a manager, a section head (the team's Supervisor) and two staff (the owner, 27 December 2026).
 * Sales and the Technical Office have them once per region: Local, Export Europe and Export Africa.
 * Mohamed Abdel Sattar manages the whole Technical Office (he is a manager of all three TO teams).
 *
 * Used by scripts/seedQuotationFlowAccounts.ts (opt-in). Idempotent: users are upserted by email,
 * roles and team memberships are added when missing. Passwords are never logged.
 */

import type { QuotationMarketRegion } from '@prisma/client';
import { getPrisma } from './db';
import { hashPassword } from '../domain/passwordService';
import { ensureIdentitySeed } from './identityService';

const CREATED_BY = 'quotation-flow-accounts-seed';

export interface FlowTeamDef {
  code: string;
  name: string;
  department: 'SALES' | 'TECHNICAL_OFFICE' | 'COSTING' | 'PROCUREMENT' | 'PLANNING' | 'FINANCE';
  marketRegion: QuotationMarketRegion | null;
}

export interface FlowAccountDef {
  email: string;
  username: string;
  fullName: string;
  role: string;
  department: string;
  teams: Array<{ code: string; position: 'MANAGER' | 'SUPERVISOR' | 'ENGINEER' }>;
  /** The Technical Office's mark "Section Head" on the account. */
  sectionHead?: boolean;
  /** Added only when no account with this email exists; an existing account is left exactly as it is. */
  createOnly?: boolean;
}

export const FLOW_TEAMS: FlowTeamDef[] = [
  { code: 'SALES-LOCAL', name: 'Sales: Local', department: 'SALES', marketRegion: 'LOCAL' },
  { code: 'SALES-EUROPE', name: 'Sales: Export Europe', department: 'SALES', marketRegion: 'EXPORT_EUROPE' },
  { code: 'SALES-AFRICA', name: 'Sales: Export Africa', department: 'SALES', marketRegion: 'EXPORT_AFRICA' },
  { code: 'TO-LOCAL', name: 'Technical Office: Local', department: 'TECHNICAL_OFFICE', marketRegion: 'LOCAL' },
  { code: 'TO-EUROPE', name: 'Technical Office: Export Europe', department: 'TECHNICAL_OFFICE', marketRegion: 'EXPORT_EUROPE' },
  { code: 'TO-AFRICA', name: 'Technical Office: Export Africa', department: 'TECHNICAL_OFFICE', marketRegion: 'EXPORT_AFRICA' },
  { code: 'COSTING-MAIN', name: 'Costing', department: 'COSTING', marketRegion: null },
  { code: 'PROCUREMENT-MAIN', name: 'Procurement', department: 'PROCUREMENT', marketRegion: null },
  { code: 'PLANNING-MAIN', name: 'Planning', department: 'PLANNING', marketRegion: null },
  { code: 'FINANCE-MAIN', name: 'Finance', department: 'FINANCE', marketRegion: null },
];

const acct = (
  username: string,
  fullName: string,
  role: string,
  department: string,
  teams: FlowAccountDef['teams']
): FlowAccountDef => ({ email: `${username}@energya.local`, username, fullName, role, department, teams });

export const FLOW_ACCOUNTS: FlowAccountDef[] = [
  // Sales
  acct('sales.local.manager', 'Tamer Hosny Abdallah', 'SALES_MANAGER', 'Sales', [{ code: 'SALES-LOCAL', position: 'MANAGER' }]),
  acct('sales.local.1', 'Mai Ezzat', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-LOCAL', position: 'ENGINEER' }]),
  acct('sales.local.2', 'Ahmed Samir', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-LOCAL', position: 'ENGINEER' }]),
  acct('sales.europe.manager', 'Nadia Wagdy', 'SALES_MANAGER', 'Sales', [{ code: 'SALES-EUROPE', position: 'MANAGER' }]),
  acct('sales.europe.1', 'Khaled Mansour', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-EUROPE', position: 'ENGINEER' }]),
  acct('sales.europe.2', 'Heba Lotfy', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-EUROPE', position: 'ENGINEER' }]),
  acct('sales.africa.manager', 'Wael Tawfik', 'SALES_MANAGER', 'Sales', [{ code: 'SALES-AFRICA', position: 'MANAGER' }]),
  acct('sales.africa.1', 'Sara Galal', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-AFRICA', position: 'ENGINEER' }]),
  acct('sales.africa.2', 'Mahmoud Zaki', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-AFRICA', position: 'ENGINEER' }]),
  // Section heads of Sales: a representative in the Supervisor position of the team.
  acct('sales.local.head', 'Rania Fouad', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-LOCAL', position: 'SUPERVISOR' }]),
  acct('sales.europe.head', 'Karim Adel', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-EUROPE', position: 'SUPERVISOR' }]),
  acct('sales.africa.head', 'Dalia Nabil', 'SALES_REPRESENTATIVE', 'Sales', [{ code: 'SALES-AFRICA', position: 'SUPERVISOR' }]),
  // Technical Office: one manager over all three teams, and a manager of each
  acct('to.europe.manager', 'Ghada Salem', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', [{ code: 'TO-EUROPE', position: 'MANAGER' }]),
  acct('to.africa.manager', 'Tarek Helmy', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', [{ code: 'TO-AFRICA', position: 'MANAGER' }]),
  acct('to.mohamed.abdelsattar', 'Mohamed Abdel Sattar', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', [
    { code: 'TO-LOCAL', position: 'MANAGER' },
    { code: 'TO-EUROPE', position: 'MANAGER' },
    { code: 'TO-AFRICA', position: 'MANAGER' },
  ]),
  // R13-3 (O2, business owner 21 Dec 2026): Section Heads, with the Technical Office manager role. Created once, never changed.
  { ...acct('to.musab', 'Musab', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', [{ code: 'TO-LOCAL', position: 'MANAGER' }]), createOnly: true },
  { ...acct('to.aya', 'Aya', 'TECHNICAL_OFFICE_MANAGER', 'Technical Office', [{ code: 'TO-LOCAL', position: 'MANAGER' }]), createOnly: true },
  acct('to.local.1', 'Eslam Farouk', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-LOCAL', position: 'ENGINEER' }]),
  acct('to.local.2', 'Mona Ragab', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-LOCAL', position: 'ENGINEER' }]),
  // Added in round 12 (T1): a team supervisor, so the Technical Office "my team" scope has an account (see orgStructure).
  { ...acct('to.local.supervisor', 'Amira Kamal', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-LOCAL', position: 'SUPERVISOR' }]), sectionHead: true },
  { ...acct('to.europe.head', 'Sameh Roushdy', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-EUROPE', position: 'SUPERVISOR' }]), sectionHead: true },
  { ...acct('to.africa.head', 'Nermin Shaker', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-AFRICA', position: 'SUPERVISOR' }]), sectionHead: true },
  acct('to.europe.1', 'Youssef Abdelaziz', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-EUROPE', position: 'ENGINEER' }]),
  acct('to.europe.2', 'Nouran Essam', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-EUROPE', position: 'ENGINEER' }]),
  acct('to.africa.1', 'Hesham Saber', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-AFRICA', position: 'ENGINEER' }]),
  acct('to.africa.2', 'Reem Atef', 'TECHNICAL_OFFICE_ENGINEER', 'Technical Office', [{ code: 'TO-AFRICA', position: 'ENGINEER' }]),
  // Costing, Procurement, Planning, Finance
  acct('costing.flow.manager', 'Ayman Shawky', 'COSTING_MANAGER', 'Costing', [{ code: 'COSTING-MAIN', position: 'MANAGER' }]),
  acct('costing.flow.1', 'Dina Maher', 'COSTING_USER', 'Costing', [{ code: 'COSTING-MAIN', position: 'ENGINEER' }]),
  acct('procurement.flow.manager', 'Sherif Badr', 'PROCUREMENT_MANAGER', 'Procurement', [{ code: 'PROCUREMENT-MAIN', position: 'MANAGER' }]),
  acct('procurement.flow.1', 'Laila Hamdy', 'PROCUREMENT_USER', 'Procurement', [{ code: 'PROCUREMENT-MAIN', position: 'ENGINEER' }]),
  acct('costing.flow.head', 'Hany Lotfy', 'COSTING_USER', 'Costing', [{ code: 'COSTING-MAIN', position: 'SUPERVISOR' }]),
  acct('costing.flow.2', 'Yara Sobhy', 'COSTING_USER', 'Costing', [{ code: 'COSTING-MAIN', position: 'ENGINEER' }]),
  acct('procurement.flow.head', 'Magdy Anwar', 'PROCUREMENT_USER', 'Procurement', [{ code: 'PROCUREMENT-MAIN', position: 'SUPERVISOR' }]),
  acct('procurement.flow.2', 'Salma Tarek', 'PROCUREMENT_USER', 'Procurement', [{ code: 'PROCUREMENT-MAIN', position: 'ENGINEER' }]),
  // Planning has no manager role: its manager is the team's Manager position.
  acct('planning.flow.manager', 'Ashraf Galal', 'PLANNING_USER', 'Planning', [{ code: 'PLANNING-MAIN', position: 'MANAGER' }]),
  acct('planning.flow.head', 'Rasha Emad', 'PLANNING_USER', 'Planning', [{ code: 'PLANNING-MAIN', position: 'SUPERVISOR' }]),
  acct('planning.flow.1', 'Islam Fathy', 'PLANNING_USER', 'Planning', [{ code: 'PLANNING-MAIN', position: 'ENGINEER' }]),
  acct('planning.flow.2', 'Menna Ashraf', 'PLANNING_USER', 'Planning', [{ code: 'PLANNING-MAIN', position: 'ENGINEER' }]),
  acct('finance.flow.manager', 'Osama Kamel', 'FINANCE_MANAGER', 'Finance', [{ code: 'FINANCE-MAIN', position: 'MANAGER' }]),
  acct('finance.flow.head', 'Noha Sami', 'FINANCE_USER', 'Finance', [{ code: 'FINANCE-MAIN', position: 'SUPERVISOR' }]),
  acct('finance.flow.1', 'Amr Diab Fawzy', 'FINANCE_USER', 'Finance', [{ code: 'FINANCE-MAIN', position: 'ENGINEER' }]),
  acct('finance.flow.2', 'Shaimaa Hassan', 'FINANCE_USER', 'Finance', [{ code: 'FINANCE-MAIN', position: 'ENGINEER' }]),
];

export async function seedQuotationFlowAccounts(password: string, options: { accounts?: FlowAccountDef[]; teams?: FlowTeamDef[] } = {}) {
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');
  const teams = options.teams ?? FLOW_TEAMS;
  const accounts = options.accounts ?? FLOW_ACCOUNTS;
  await ensureIdentitySeed();

  const teamIds = new Map<string, string>();
  for (const t of teams) {
    const department = await prisma.orgDepartment.upsert({
      where: { code: t.department },
      create: { code: t.department, name: t.department.replace('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) },
      update: {},
    });
    const team = await prisma.orgTeam.upsert({
      where: { code: t.code },
      create: { code: t.code, name: t.name, departmentId: department.id, marketRegion: t.marketRegion, isActive: true },
      update: { name: t.name, departmentId: department.id, marketRegion: t.marketRegion, isActive: true },
    });
    teamIds.set(t.code, team.id);
  }

  const passwordHash = await hashPassword(password);
  const done: Array<{ username: string; email: string; role: string; teams: string[] }> = [];
  for (const a of accounts) {
    const role = await prisma.role.findUnique({ where: { code: a.role } });
    if (!role) throw new Error(`Role ${a.role} is missing after identity seed.`);
    if (a.createOnly && (await prisma.userAccount.findUnique({ where: { email: a.email }, select: { id: true } }))) continue;
    const user = await prisma.userAccount.upsert({
      where: { email: a.email },
      create: {
        email: a.email,
        username: a.username,
        fullName: a.fullName,
        passwordHash,
        passwordChangedAt: new Date(),
        userType: 'internal',
        department: a.department,
        createdBy: CREATED_BY,
        ...(a.sectionHead ? { isTechnicalOfficeSectionHead: true } : {}),
        isActive: true,
        status: 'ACTIVE',
        isLocked: false,
        failedLoginAttempts: 0,
      },
      update: { ...(a.sectionHead ? { isTechnicalOfficeSectionHead: true } : {}), fullName: a.fullName, passwordHash, passwordChangedAt: new Date(), department: a.department, isActive: true, status: 'ACTIVE', isLocked: false, failedLoginAttempts: 0 },
    });
    const hasRole = await prisma.userRole.findFirst({ where: { userId: user.id, roleId: role.id } });
    if (!hasRole) await prisma.userRole.create({ data: { userId: user.id, roleId: role.id, assignedBy: CREATED_BY } });
    for (const m of a.teams) {
      const teamId = teamIds.get(m.code);
      if (!teamId) throw new Error(`Team ${m.code} is not defined.`);
      await prisma.orgTeamMember.upsert({
        where: { teamId_userId: { teamId, userId: user.id } },
        create: { teamId, userId: user.id, position: m.position, isActive: true },
        update: { position: m.position, isActive: true },
      });
    }
    done.push({ username: a.username, email: a.email, role: a.role, teams: a.teams.map((t) => t.code) });
  }
  return done;
}
