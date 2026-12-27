/**
 * Organization structure rules for the Technical Office (pure, no I/O).
 * "Supervisor" and "engineer" are team positions, not RBAC roles.
 */

export type OrgDepartmentCode = 'TECHNICAL_OFFICE' | 'SALES' | 'COSTING' | 'PROCUREMENT' | 'PLANNING' | 'FINANCE';
export type OrgPosition = 'MANAGER' | 'SUPERVISOR' | 'ENGINEER';

export interface OrgMembership {
  teamId: string;
  departmentCode: OrgDepartmentCode;
  position: OrgPosition;
}

export interface OrgTeamRoster {
  teamId: string;
  memberUserIds: readonly string[];
  engineerUserIds: readonly string[];
  customerIds: readonly string[];
}

export type TechnicalOfficeVisibility =
  | { kind: 'unrestricted' }
  | { kind: 'teams'; teamIds: readonly string[]; memberUserIds: readonly string[]; engineerUserIds: readonly string[]; customerIds: readonly string[] }
  | { kind: 'own'; userId: string };

export interface ResolveVisibilityInput {
  userId: string;
  roles: readonly string[];
  memberships: readonly OrgMembership[];
  rosters: readonly OrgTeamRoster[];
}

const unique = (values: readonly string[]): string[] => Array.from(new Set(values));

export function isSystemAdministrator(roles: readonly string[]): boolean {
  return roles.includes('SYSTEM_ADMINISTRATOR');
}

function toMemberships(memberships: readonly OrgMembership[]): readonly OrgMembership[] {
  return memberships.filter((m) => m.departmentCode === 'TECHNICAL_OFFICE');
}

export function isTechnicalOfficeSupervisor(roles: readonly string[], memberships: readonly OrgMembership[]): boolean {
  if (isSystemAdministrator(roles) || roles.includes('TECHNICAL_OFFICE_MANAGER')) return true;
  return toMemberships(memberships).some((m) => m.position === 'SUPERVISOR' || m.position === 'MANAGER');
}

export function resolveTechnicalOfficeVisibility(input: ResolveVisibilityInput): TechnicalOfficeVisibility {
  const { userId, roles, memberships, rosters } = input;
  if (isSystemAdministrator(roles) || roles.includes('TECHNICAL_OFFICE_MANAGER')) return { kind: 'unrestricted' };

  const own = toMemberships(memberships);
  const rosterOf = (teamId: string) => rosters.find((r) => r.teamId === teamId);

  if (own.some((m) => m.position === 'MANAGER')) return { kind: 'unrestricted' };

  const supervised = own.filter((m) => m.position === 'SUPERVISOR');
  if (supervised.length > 0) {
    const teamRosters = supervised.map((m) => rosterOf(m.teamId)).filter((r): r is OrgTeamRoster => Boolean(r));
    return {
      kind: 'teams',
      teamIds: unique(supervised.map((m) => m.teamId)),
      memberUserIds: unique(teamRosters.flatMap((r) => r.memberUserIds)),
      engineerUserIds: unique(teamRosters.flatMap((r) => r.engineerUserIds)),
      customerIds: unique(teamRosters.flatMap((r) => r.customerIds)),
    };
  }

  // A plain engineer only ever sees the requests assigned to them.
  return { kind: 'own', userId };
}

export function canFilterByCoworker(visibility: TechnicalOfficeVisibility, coworkerUserId: string): boolean {
  if (visibility.kind === 'unrestricted') return true;
  if (visibility.kind === 'teams') return visibility.memberUserIds.includes(coworkerUserId);
  return false;
}
