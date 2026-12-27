/**
 * A section head is a "Supervisor" of a department's team (the owner, 27 December 2026: every department has a manager and a section head).
 * They get the mail their manager gets; the region rule (regionalMail.ts) then leaves out a section head of another region.
 */
import type { Prisma } from '@prisma/client';

const DEPARTMENT_OF_MANAGER_ROLE: Readonly<Record<string, string>> = {
  SALES_MANAGER: 'SALES',
  TECHNICAL_OFFICE_MANAGER: 'TECHNICAL_OFFICE',
  COSTING_MANAGER: 'COSTING',
  PROCUREMENT_MANAGER: 'PROCUREMENT',
  FINANCE_MANAGER: 'FINANCE',
};

/** The section heads that go with these roles, as a condition on the account; null when the roles name no department's manager. */
export function sectionHeadsWhere(roles: readonly string[]): Prisma.UserAccountWhereInput | null {
  const departments = [...new Set(roles.map((r) => DEPARTMENT_OF_MANAGER_ROLE[r]).filter(Boolean))];
  if (!departments.length) return null;
  return { orgTeamMemberships: { some: { isActive: true, position: 'SUPERVISOR', team: { isActive: true, department: { code: { in: departments } } } } } };
}
