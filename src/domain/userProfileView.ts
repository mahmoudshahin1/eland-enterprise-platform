import { UserAccount } from '../types';
import { ROLE_JOB_TITLES } from './roleJobTitles';
import { normalizeStaffRoleCode } from './staffRoleLabel';

export type ProfileField = {
  key: string;
  label: string;
  value: string;
};

function display(value: string | undefined | null, fallback = '—'): string {
  const trimmed = (value || '').trim();
  return trimmed || fallback;
}

function formatUserType(userType: UserAccount['userType']): string {
  return userType === 'customer' ? 'Customer' : 'Internal';
}

/** A staff role's display name ("Sales Manager"); an unknown code reads in words ("Planning User"). */
export function roleDisplayName(code: string | null | undefined): string {
  const normalized = normalizeStaffRoleCode(code || '');
  if (!normalized) return '—';
  return (
    ROLE_JOB_TITLES[normalized] ??
    normalized
      .split('_')
      .filter(Boolean)
      .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
      .join(' ')
  );
}

/** All of an internal user's roles by display name, comma separated. */
export function staffRolesDisplay(user: Pick<UserAccount, 'role' | 'roles'>): string {
  const codes = user.roles && user.roles.length > 0 ? user.roles : user.role ? [user.role] : [];
  const names = [...new Set(codes.map(roleDisplayName).filter((n) => n !== '—'))];
  return names.length ? names.join(', ') : '—';
}

/** A stored date and time in the reader's own format ("17 Dec 2026, 09:30"); text that is not a date stays as it is. */
export function formatProfileDateTime(value: string | undefined | null): string {
  const raw = (value || '').trim();
  if (!raw) return '—';
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return raw;
  return at.toLocaleString(undefined, /T\d/.test(raw) ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
}

/** Fields shown on the authenticated profile page. Customers never receive internal-only rows. */
export function visibleProfileFields(user: UserAccount): ProfileField[] {
  const fields: ProfileField[] = [
    { key: 'fullName', label: 'Full name', value: display(user.fullName) },
    { key: 'email', label: 'Email', value: display(user.email) },
    { key: 'userName', label: 'Username', value: display(user.userName) },
    { key: 'userType', label: 'Account type', value: formatUserType(user.userType) },
    { key: 'status', label: 'Status', value: display(user.status) },
    { key: 'lastLogin', label: 'Last sign-in', value: display(user.lastLogin) },
  ];

  if (user.userType === 'customer') {
    fields.splice(4, 0, { key: 'role', label: 'Role', value: display(user.role, 'Customer') });
    fields.splice(5, 0, { key: 'companyName', label: 'Company', value: display(user.companyName) });
    if (user.customerCode) {
      fields.splice(6, 0, { key: 'customerCode', label: 'Customer code', value: user.customerCode });
    }
    return fields;
  }

  // Staff read role names and a formatted sign-in time (the customer rows above stay as they were).
  const lastLogin = fields.find((f) => f.key === 'lastLogin');
  if (lastLogin) lastLogin.value = formatProfileDateTime(user.lastLogin);
  fields.splice(4, 0,
    { key: 'role', label: 'Role', value: staffRolesDisplay(user) },
    { key: 'department', label: 'Department', value: display(user.department) },
    { key: 'jobTitle', label: 'Job title', value: display(user.jobTitle) },
    { key: 'employeeNumber', label: 'Employee number', value: display(user.employeeNumber) },
    { key: 'mobile', label: 'Mobile', value: display(user.mobile) },
  );
  return fields;
}

export function profileExposesInternalOnlyFields(user: UserAccount): boolean {
  const keys = new Set(visibleProfileFields(user).map((f) => f.key));
  return keys.has('employeeNumber') || keys.has('jobTitle') || keys.has('department') || keys.has('mobile');
}
