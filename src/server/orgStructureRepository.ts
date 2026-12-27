/** Reads of the org structure (teams, members, customer links) used to scope Technical Office work. */

import { getPrisma } from './db';
import type { RequestActor } from './auth';
import {
  resolveTechnicalOfficeVisibility,
  type OrgDepartmentCode,
  type OrgMembership,
  type OrgPosition,
  type OrgTeamRoster,
  type TechnicalOfficeVisibility,
} from '../domain/orgStructure';

export function actorRoleCodes(actor: RequestActor): string[] {
  return [...(actor.roles || []), actor.role || ''].map((r) => String(r).trim().toUpperCase()).filter(Boolean);
}

/** Active memberships of the user plus the rosters (members, engineers, customers) of those teams. */
export async function loadOrgContext(userId: string): Promise<{ memberships: OrgMembership[]; rosters: OrgTeamRoster[] }> {
  const prisma = getPrisma();
  if (!prisma || !userId) return { memberships: [], rosters: [] };
  const rows = await prisma.orgTeamMember.findMany({
    where: { userId, isActive: true, team: { isActive: true } },
    select: { teamId: true, position: true, team: { select: { department: { select: { code: true } } } } },
  });
  const memberships: OrgMembership[] = rows.map((r) => ({
    teamId: r.teamId,
    departmentCode: r.team.department.code as OrgDepartmentCode,
    position: r.position as OrgPosition,
  }));
  const teamIds = [...new Set(memberships.map((m) => m.teamId))];
  if (teamIds.length === 0) return { memberships, rosters: [] };
  const [members, customers] = await Promise.all([
    prisma.orgTeamMember.findMany({
      where: { teamId: { in: teamIds }, isActive: true, user: { isActive: true } },
      select: { teamId: true, userId: true, position: true },
    }),
    prisma.orgTeamCustomer.findMany({ where: { teamId: { in: teamIds } }, select: { teamId: true, customerId: true } }),
  ]);
  const rosters: OrgTeamRoster[] = teamIds.map((teamId) => ({
    teamId,
    memberUserIds: members.filter((m) => m.teamId === teamId).map((m) => m.userId),
    engineerUserIds: members.filter((m) => m.teamId === teamId && m.position === 'ENGINEER').map((m) => m.userId),
    customerIds: customers.filter((c) => c.teamId === teamId).map((c) => c.customerId),
  }));
  return { memberships, rosters };
}

export async function findTeamIdForCustomer(customerId: string, departmentCode: OrgDepartmentCode): Promise<string | null> {
  const prisma = getPrisma();
  if (!prisma) return null;
  const link = await prisma.orgTeamCustomer.findFirst({
    where: { customerId, team: { isActive: true, department: { code: departmentCode } } },
    orderBy: { team: { createdAt: 'asc' } },
    select: { teamId: true },
  });
  return link?.teamId ?? null;
}

/** Active users of the active SALES teams linked to the customer. */
export async function findSalesOwnerUserIds(customerId: string): Promise<string[]> {
  const prisma = getPrisma();
  if (!prisma) return [];
  const members = await prisma.orgTeamMember.findMany({
    where: {
      isActive: true,
      user: { isActive: true },
      team: { isActive: true, department: { code: 'SALES' }, customers: { some: { customerId } } },
    },
    select: { userId: true },
  });
  return [...new Set(members.map((m) => m.userId))];
}

/** Customers linked to the SALES teams the user belongs to (Sales sees these requests from the first step). */
export async function findSalesCustomerIds(userId: string): Promise<string[]> {
  const prisma = getPrisma();
  if (!prisma || !userId) return [];
  const links = await prisma.orgTeamCustomer.findMany({
    where: { team: { isActive: true, department: { code: 'SALES' }, members: { some: { userId, isActive: true } } } },
    select: { customerId: true },
  });
  return [...new Set(links.map((l) => l.customerId))];
}

export async function resolveActorVisibility(actor: RequestActor): Promise<TechnicalOfficeVisibility> {
  const roles = actorRoleCodes(actor);
  const userId = actor.id || '';
  if (roles.includes('SYSTEM_ADMINISTRATOR') || roles.includes('TECHNICAL_OFFICE_MANAGER')) return { kind: 'unrestricted' };
  const { memberships, rosters } = await loadOrgContext(userId);
  return resolveTechnicalOfficeVisibility({ userId, roles, memberships, rosters });
}

export interface DepartmentLeaders {
  /** Active leaders: holders of the leader roles plus team MANAGER positions of the department. */
  userIds: string[];
  /** Leader role codes of the department (used as the notification audience when no user resolves). */
  roleCodes: string[];
}

const DEPARTMENT_LEADER_ROLES: Record<OrgDepartmentCode, string[]> = {
  TECHNICAL_OFFICE: ['TECHNICAL_OFFICE_MANAGER'],
  COSTING: ['COSTING_MANAGER'],
  SALES: ['SALES_MANAGER'],
  PROCUREMENT: ['PROCUREMENT_MANAGER'],
  PLANNING: [],
  FINANCE: ['FINANCE_MANAGER'],
};

/**
 * Leaders of a department for one customer. Technical Office / Costing: users holding the manager role and the
 * MANAGER positions of the department's teams linked to the customer. Sales: the customer's sales owners
 * (`findSalesOwnerUserIds`), else the SALES_MANAGER role holders.
 */
export async function findDepartmentLeaders(departmentCode: OrgDepartmentCode, customerId: string | null): Promise<DepartmentLeaders> {
  const roleCodes = DEPARTMENT_LEADER_ROLES[departmentCode];
  const prisma = getPrisma();
  if (!prisma) return { userIds: [], roleCodes };
  const roleHolders = async (): Promise<string[]> => {
    const rows = await prisma.userRole.findMany({
      where: { role: { code: { in: roleCodes } }, user: { isActive: true } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  };
  if (departmentCode === 'SALES') {
    const owners = customerId ? await findSalesOwnerUserIds(customerId) : [];
    return { userIds: owners.length > 0 ? owners : [...new Set(await roleHolders())], roleCodes };
  }
  const managers = await prisma.orgTeamMember.findMany({
    where: {
      isActive: true,
      position: 'MANAGER',
      user: { isActive: true },
      team: { isActive: true, department: { code: departmentCode }, ...(customerId ? { customers: { some: { customerId } } } : {}) },
    },
    select: { userId: true },
  });
  return { userIds: [...new Set([...managers.map((m) => m.userId), ...(await roleHolders())])], roleCodes };
}
