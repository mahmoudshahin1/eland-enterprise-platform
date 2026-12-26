/** What the Administration sections share: the rows the server sends and the calls the page hands to each section. */
import { roleDisplayName } from '../../../domain/userProfileView';
import type { BusinessRuleRow } from '../BusinessRulesPanel';

export type SafeUser = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  jobTitle?: string;
  department?: string;
  section?: string;
  company?: string;
  reportToUserId?: string | null;
  isTechnicalOfficeDepartmentHead?: boolean;
  isHeadOfSales?: boolean;
  isTechnicalOfficeSectionHead?: boolean;
  customerId?: string;
  userType: string;
  status: string;
  isActive: boolean;
  isLocked: boolean;
  failedLoginAttempts: number;
  lastLoginAt?: string | null;
  roles?: string[];
  role?: string;
};

export type SafeRole = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isActive: boolean;
  isSystem: boolean;
  userCount: number;
  permissionCount: number;
};

export type PermissionRow = { module: string; resource: string; action: string; description: string };
export type AdminSettingRow = BusinessRuleRow & { persisted: boolean };

export type AdminApi = (path: string, init?: RequestInit) => Promise<any>;
/** Runs one change, reloads the lists, and shows a refusal. True when the server accepted it. */
export type RunAction = (work: () => Promise<void>) => Promise<boolean>;

/** Labels of the Create user form (the keys are what the server expects). */
export const CREATE_USER_FIELD_LABEL: Record<
  'fullName' | 'email' | 'username' | 'password' | 'department' | 'jobTitle' | 'mobile' | 'employeeNumber' | 'customerId',
  string
> = {
  fullName: 'Full name',
  email: 'Email',
  username: 'Username',
  password: 'Initial password (never shown again)',
  department: 'Department',
  jobTitle: 'Job title',
  mobile: 'Mobile',
  employeeNumber: 'Employee number',
  customerId: 'Customer ID (customer accounts only)',
};

/** A role in a picker: its display name; the value stays the role code. */
export function roleOptionLabel(role: { code: string; name?: string | null }): string {
  const name = String(role.name || '').trim();
  return name && name !== role.code ? name : roleDisplayName(role.code);
}

/** A stored code in words: "ASSIGN_ROLE" reads "Assign role". */
export function codeInWords(code: string | null | undefined): string {
  const words = String(code || '').trim().replace(/_/g, ' ').toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '—';
}
