/** Org structure administration and read models (teams, members, customer links). Writes are audited. */

import { lastRegionManagerRefusal } from './salesRegionCoverage';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { loadOrgContext, resolveActorVisibility } from './orgStructureRepository';
import type { QuotationMarketRegion } from '@prisma/client';
import { isMarketRegion } from '../domain/quotationFlow';
import { isTechnicalOfficeSupervisor, type OrgDepartmentCode, type OrgPosition } from '../domain/orgStructure';
import { actorRoleCodes } from './orgStructureRepository';

type CodedError = Error & { code: string };

function fail(code: 'NOT_FOUND' | 'VALIDATION_FAILED', message: string): never {
  throw Object.assign(new Error(message), { code }) as CodedError;
}

function prisma() {
  const client = getPrisma();
  if (!client) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return client;
}

const DEPARTMENTS: readonly OrgDepartmentCode[] = ['TECHNICAL_OFFICE', 'SALES', 'COSTING', 'PROCUREMENT', 'PLANNING', 'FINANCE'];
/** Only these departments are split by market region. */
const REGIONAL_DEPARTMENTS: readonly string[] = ['TECHNICAL_OFFICE', 'SALES'];

function regionOf(value: unknown): QuotationMarketRegion | null {
  if (value === null || value === undefined || value === '') return null;
  if (!isMarketRegion(value)) fail('VALIDATION_FAILED', 'Choose a market region.');
  return value as QuotationMarketRegion;
}
const POSITIONS: readonly OrgPosition[] = ['MANAGER', 'SUPERVISOR', 'ENGINEER'];

export interface OrgMeView {
  visibility: 'unrestricted' | 'teams' | 'own';
  isSupervisor: boolean;
  coworkers: Array<{ userId: string; name: string }>;
}

export async function getOrgMe(actor: RequestActor): Promise<OrgMeView> {
  const visibility = await resolveActorVisibility(actor);
  const { memberships } = await loadOrgContext(actor.id || '');
  const isSupervisor = isTechnicalOfficeSupervisor(actorRoleCodes(actor), memberships);
  let userIds: string[] = [];
  if (visibility.kind === 'teams') userIds = visibility.memberUserIds.filter((id) => id !== actor.id);
  if (visibility.kind === 'unrestricted') {
    const members = await prisma().orgTeamMember.findMany({
      where: { isActive: true, team: { isActive: true, department: { code: 'TECHNICAL_OFFICE' } } },
      select: { userId: true },
    });
    userIds = [...new Set(members.map((m) => m.userId))];
  }
  const users = userIds.length
    ? await prisma().userAccount.findMany({ where: { id: { in: userIds }, isActive: true }, select: { id: true, fullName: true }, orderBy: { fullName: 'asc' } })
    : [];
  return { visibility: visibility.kind, isSupervisor, coworkers: users.map((u) => ({ userId: u.id, name: u.fullName })) };
}

/** Engineers a supervisor may assign work to (every Technical Office engineer for unrestricted actors). */
export async function listAssignableEngineers(actor: RequestActor): Promise<Array<{ userId: string; name: string }>> {
  const visibility = await resolveActorVisibility(actor);
  const where =
    visibility.kind === 'unrestricted'
      ? { isActive: true, team: { isActive: true, department: { code: 'TECHNICAL_OFFICE' } } }
      : visibility.kind === 'teams'
        ? { isActive: true, teamId: { in: [...visibility.teamIds] } }
        : null;
  if (!where) return [];
  const members = await prisma().orgTeamMember.findMany({
    where: { ...where, user: { isActive: true } },
    select: { userId: true, position: true, user: { select: { fullName: true } } },
  });
  const seen = new Map<string, string>();
  for (const m of members) if (!seen.has(m.userId)) seen.set(m.userId, m.user.fullName);
  return [...seen].map(([userId, name]) => ({ userId, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export interface OrgStructureView {
  departments: Array<{
    code: OrgDepartmentCode;
    name: string;
    teams: Array<{
      id: string;
      code: string;
      name: string;
      isActive: boolean;
      marketRegion: QuotationMarketRegion | null;
      members: Array<{ userId: string; name: string; email: string; position: OrgPosition }>;
      customers: Array<{ customerId: string; code: string; name: string }>;
    }>;
  }>;
  users: Array<{ id: string; name: string; email: string }>;
  customers: Array<{ id: string; code: string; name: string }>;
}

export async function getOrgStructure(): Promise<OrgStructureView> {
  const client = prisma();
  const [departments, users, customers] = await Promise.all([
    client.orgDepartment.findMany({
      orderBy: { code: 'asc' },
      include: {
        teams: {
          orderBy: { createdAt: 'asc' },
          include: {
            members: { where: { isActive: true }, include: { user: { select: { id: true, fullName: true, email: true } } } },
            customers: { include: { customer: { select: { id: true, code: true, name: true } } } },
          },
        },
      },
    }),
    client.userAccount.findMany({ where: { isActive: true, userType: 'internal' }, select: { id: true, fullName: true, email: true }, orderBy: { fullName: 'asc' } }),
    client.customer.findMany({ where: { status: 'ACTIVE' }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' }, take: 1000 }),
  ]);
  return {
    departments: departments.map((d) => ({
      code: d.code as OrgDepartmentCode,
      name: d.name,
      teams: d.teams.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        isActive: t.isActive,
        marketRegion: t.marketRegion,
        members: t.members.map((m) => ({ userId: m.userId, name: m.user.fullName, email: m.user.email, position: m.position as OrgPosition })),
        customers: t.customers.map((c) => ({ customerId: c.customerId, code: c.customer.code, name: c.customer.name })),
      })),
    })),
    users: users.map((u) => ({ id: u.id, name: u.fullName, email: u.email })),
    customers,
  };
}

async function audit(actor: RequestActor, action: string, entityId: string, newValue: Record<string, unknown>, message: string) {
  await appendServerAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'OrgTeam', entityId, action, newValue, message });
}

export async function createOrgTeam(input: { departmentCode: string; code: string; name: string; marketRegion?: string | null }, actor: RequestActor) {
  const departmentCode = String(input.departmentCode || '').toUpperCase() as OrgDepartmentCode;
  const code = String(input.code || '').trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_');
  const name = String(input.name || '').trim();
  if (!DEPARTMENTS.includes(departmentCode)) fail('VALIDATION_FAILED', 'Choose a department.');
  if (!code || code.length > 40) fail('VALIDATION_FAILED', 'Team code is required (up to 40 characters).');
  if (!name || name.length > 80) fail('VALIDATION_FAILED', 'Team name is required (up to 80 characters).');
  const client = prisma();
  const marketRegion = REGIONAL_DEPARTMENTS.includes(departmentCode) ? regionOf(input.marketRegion) : null;
  const departmentName = departmentCode.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  const department = await client.orgDepartment.upsert({ where: { code: departmentCode }, update: {}, create: { code: departmentCode, name: departmentName } });
  if (await client.orgTeam.findUnique({ where: { code } })) fail('VALIDATION_FAILED', `Team code ${code} already exists.`);
  const team = await client.orgTeam.create({ data: { departmentId: department.id, code, name, marketRegion } });
  await audit(actor, 'ORG_TEAM_CREATE', team.id, { departmentCode, code, name, marketRegion }, `Created team ${name}`);
  return { id: team.id };
}

/** The market region a Sales or Technical Office team serves; it limits what its people open (empty: every region). */
export async function setOrgTeamRegion(teamId: string, input: { marketRegion?: unknown }, actor: RequestActor) {
  const client = prisma();
  const team = await client.orgTeam.findUnique({ where: { id: teamId }, select: { id: true, name: true, marketRegion: true, department: { select: { code: true } } } });
  if (!team) fail('NOT_FOUND', 'Team not found.');
  if (!REGIONAL_DEPARTMENTS.includes(team.department.code)) fail('VALIDATION_FAILED', 'Only Sales and Technical Office teams have a market region.');
  const marketRegion = regionOf(input.marketRegion);
  await client.orgTeam.update({ where: { id: team.id }, data: { marketRegion } });
  await audit(actor, 'ORG_TEAM_REGION', team.id, { marketRegion, previous: team.marketRegion }, `Market region of ${team.name}: ${marketRegion ?? 'every region'}`);
}

export async function setOrgTeamMember(teamId: string, input: { userId: string; position: string }, actor: RequestActor) {
  const position = String(input.position || '').toUpperCase() as OrgPosition;
  if (!POSITIONS.includes(position)) fail('VALIDATION_FAILED', 'Position must be Manager, Supervisor or Engineer.');
  const client = prisma();
  const [team, user] = await Promise.all([
    client.orgTeam.findUnique({ where: { id: teamId }, select: { id: true, name: true } }),
    client.userAccount.findUnique({ where: { id: String(input.userId || '') }, select: { id: true, fullName: true, isActive: true } }),
  ]);
  if (!team) fail('NOT_FOUND', 'Team not found.');
  if (!user || !user.isActive) fail('VALIDATION_FAILED', 'Choose an active user.');
  await client.orgTeamMember.upsert({
    where: { teamId_userId: { teamId, userId: user.id } },
    create: { teamId, userId: user.id, position, isActive: true },
    update: { position, isActive: true },
  });
  await audit(actor, 'ORG_MEMBER_SET', teamId, { userId: user.id, position }, `${user.fullName} is ${position} of ${team.name}`);
}

export async function removeOrgTeamMember(teamId: string, userId: string, actor: RequestActor) {
  // R13-5: the last active Sales Manager of a region stays until another one is in the team.
  const refusal = await lastRegionManagerRefusal(userId, { kind: 'LEAVE_TEAM', teamId });
  if (refusal) fail('VALIDATION_FAILED', refusal);
  const result = await prisma().orgTeamMember.updateMany({ where: { teamId, userId }, data: { isActive: false } });
  if (result.count === 0) fail('NOT_FOUND', 'Member not found in this team.');
  await audit(actor, 'ORG_MEMBER_REMOVE', teamId, { userId }, `Removed member ${userId} from team ${teamId}`);
}

export async function linkOrgTeamCustomer(teamId: string, customerId: string, actor: RequestActor) {
  const client = prisma();
  const [team, customer] = await Promise.all([
    client.orgTeam.findUnique({ where: { id: teamId }, select: { id: true, name: true } }),
    client.customer.findUnique({ where: { id: String(customerId || '') }, select: { id: true, name: true } }),
  ]);
  if (!team) fail('NOT_FOUND', 'Team not found.');
  if (!customer) fail('VALIDATION_FAILED', 'Choose a customer.');
  await client.orgTeamCustomer.upsert({
    where: { teamId_customerId: { teamId, customerId: customer.id } },
    create: { teamId, customerId: customer.id },
    update: {},
  });
  await audit(actor, 'ORG_CUSTOMER_LINK', teamId, { customerId: customer.id }, `Linked ${customer.name} to ${team.name}`);
}

export async function unlinkOrgTeamCustomer(teamId: string, customerId: string, actor: RequestActor) {
  const result = await prisma().orgTeamCustomer.deleteMany({ where: { teamId, customerId } });
  if (result.count === 0) fail('NOT_FOUND', 'Customer is not linked to this team.');
  await audit(actor, 'ORG_CUSTOMER_UNLINK', teamId, { customerId }, `Unlinked customer ${customerId} from team ${teamId}`);
}
