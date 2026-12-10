/**
 * Display labels for the role of an internal comment author (pure, no I/O).
 * The Technical Office manager is shown as "Tech Lead" and the engineer as "Technical Engineer".
 */

/** Most specific role first: the label of a user who holds several roles follows this order. */
const ROLE_PRIORITY: readonly string[] = [
  'SYSTEM_ADMINISTRATOR',
  'TECHNICAL_OFFICE_MANAGER',
  'TECHNICAL_OFFICE_ENGINEER',
  'COSTING_MANAGER',
  'COSTING_USER',
  'SALES_MANAGER',
  'SALES_REPRESENTATIVE',
];

const ROLE_LABELS: Readonly<Record<string, string>> = {
  SYSTEM_ADMINISTRATOR: 'Administrator',
  TECHNICAL_OFFICE_MANAGER: 'Tech Lead',
  TECHNICAL_OFFICE_ENGINEER: 'Technical Engineer',
  COSTING_MANAGER: 'Costing Manager',
  COSTING_USER: 'Costing',
  SALES_MANAGER: 'Sales Manager',
  SALES_REPRESENTATIVE: 'Sales',
};

function normalize(code: string): string {
  return String(code || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
}

/** The role code stored with a comment: the most specific known role, else the first one, else INTERNAL. */
export function primaryStaffRole(roles: readonly string[]): string {
  const codes = roles.map(normalize).filter(Boolean);
  return ROLE_PRIORITY.find((code) => codes.includes(code)) ?? codes[0] ?? 'INTERNAL';
}

/** Label shown next to the author name; unknown codes fall back to "Staff". */
export function staffRoleLabel(roleCode: string | null | undefined): string {
  return ROLE_LABELS[normalize(roleCode || '')] ?? 'Staff';
}
