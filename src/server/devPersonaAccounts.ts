/**
 * The development personas next to the role test accounts (src/server/testAccounts.ts): who they are, and which
 * existing users the one test-account seed (scripts/seedAllTestAccounts.ts) may touch. Kept apart from
 * testAccounts.ts because roleJobTitles.test.ts counts the 15 role test account names in that file. Pure.
 */
/**
 * The development personas (identityService seedDevelopmentUsers / seedDemoPersonaUsers, customerMigration
 * seedStandardTestCustomer) with the role, name and department the account list gives them. Name and department are
 * the org hierarchy matrix's (scripts/backfillOrgHierarchy.ts PHASE3B_ORG_ACCOUNT_MATRIX; phase3bOrgBackfill.test.ts
 * keeps the two equal).
 */
export const DEV_PERSONA_ACCOUNTS: ReadonlyArray<{ email: string; role: string; fullName: string; department: string }> = [
  { email: 'admin@energya.com', role: 'SYSTEM_ADMINISTRATOR', fullName: 'Development Bootstrap Administrator', department: 'Administration' },
  { email: 'ehab.maher@energya.com', role: 'SYSTEM_ADMINISTRATOR', fullName: 'Ehab Maher', department: 'Administration' },
  { email: 'sales@energya.com', role: 'SALES_MANAGER', fullName: 'Eng. Mohamed Ahmed', department: 'Sales' },
  { email: 'm.ahmed@energya.com', role: 'SALES_MANAGER', fullName: 'Mohamed Ahmed', department: 'Sales' },
  { email: 'technical@energya.com', role: 'TECHNICAL_OFFICE_ENGINEER', fullName: 'Eng. Tarek Hasan', department: 'Technical Office' },
  { email: 'k.salem@energya.com', role: 'COSTING_MANAGER', fullName: 'Khaled Salem', department: 'Costing' },
  { email: 'n.nabil@energya.com', role: 'PROCUREMENT_MANAGER', fullName: 'Nader Nabil', department: 'Procurement' },
  { email: 'david.smith@elandcables.com', role: 'CUSTOMER_USER', fullName: 'Eng. David Smith', department: 'External Customer' },
  { email: 'standard.test@energya.local', role: 'CUSTOMER_USER', fullName: 'Wael Mansour', department: 'External Customer' },
];

/** Name and department a persona is listed with, or null for an email that is not a persona. */
export function devPersonaProfile(email: string): { fullName: string; department: string } | null {
  const persona = DEV_PERSONA_ACCOUNTS.find((p) => p.email.toLowerCase() === email.toLowerCase());
  return persona ? { fullName: persona.fullName, department: persona.department } : null;
}

/** The markers the development and demo seeds put on the users they create. */
const DEV_SEED_CREATORS = new Set(['dev-seed', 'demo-seed']);

/**
 * Whether a user was created by the development or demo seed, so the test-account seed may rename it and give it a
 * role. A user with a persona's email that some other path created (the production administrator, prod-admin-1 /
 * prod-seed, or a real account) is never touched.
 */
export function isDevSeededUser(user: { id: string; createdBy: string | null }): boolean {
  if (user.createdBy && DEV_SEED_CREATORS.has(user.createdBy)) return true;
  return user.id.startsWith('dev-') || user.id.startsWith('demo-');
}
