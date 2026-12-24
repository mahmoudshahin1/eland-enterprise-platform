/**
 * Centralized role-to-job-title display mapping (display-only, zero authorization effect).
 * Precedence: verified explicit English UserAccount.jobTitle -> ROLE_JOB_TITLES[primaryStaffRole] -> fallback.
 */
import { normalizeStaffRoleCode, primaryStaffRole } from './staffRoleLabel';

export const ROLE_JOB_TITLES: Readonly<Record<string, string>> = {
  SYSTEM_ADMINISTRATOR: 'System Administrator',
  TECHNICAL_OFFICE_MANAGER: 'Technical Office Manager',
  TECHNICAL_OFFICE_ENGINEER: 'Technical Office Engineer',
  SALES_MANAGER: 'Sales Manager',
  SALES_REPRESENTATIVE: 'Sales Representative',
  COSTING_MANAGER: 'Costing Manager',
  COSTING_USER: 'Costing Engineer',
  PROCUREMENT_MANAGER: 'Procurement Manager',
  PROCUREMENT_USER: 'Procurement Specialist',
  FINANCE_MANAGER: 'Finance Manager',
  FINANCE_USER: 'Finance Specialist',
  REPORT_VIEWER: 'Management Report Viewer',
  AUDITOR: 'Internal Auditor',
  CUSTOMER_USER: 'Customer Portal User',
};

const PLACEHOLDER_TITLE_RE = /^(?:test|demo|sample|pending)\b/i;

export function jobTitleForRole(roleCode: string | null | undefined): string {
  const normalized = normalizeStaffRoleCode(roleCode || '');
  return ROLE_JOB_TITLES[normalized] ?? 'Staff Member';
}

export function resolveUserJobTitle(input: {
  jobTitle?: string | null;
  role?: string | null;
  roles?: readonly (string | null | undefined)[] | null;
}): string {
  const explicit = String(input.jobTitle ?? '').trim();
  if (explicit && !PLACEHOLDER_TITLE_RE.test(explicit)) {
    return explicit;
  }
  const candidateRoles = [
    ...(input.roles || []).filter((r): r is string => Boolean(r && r.trim())),
    ...(input.role ? [input.role] : []),
  ];
  if (candidateRoles.length === 0) return 'Staff Member';
  return jobTitleForRole(primaryStaffRole(candidateRoles));
}
