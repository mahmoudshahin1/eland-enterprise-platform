// Passwords for scripts and the e2e harness come only from the environment (S1 password cleanup). The persona
// variables follow src/server/seedPasswordPolicy.ts PERSONA_PASSWORD_ENV (the development seed creates each persona
// from the same variables). Never logs a value.

/** The development persona variables, in the order the seed reads them. */
export const PERSONA_PASSWORD_VARIABLES = Object.freeze({
  admin: ['ADMIN_SEED_PASSWORD'],
  sales: ['DEMO_SALES_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  tech: ['DEMO_TECH_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  costing: ['DEMO_COSTING_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  procurement: ['DEMO_PROCUREMENT_PASSWORD', 'DEMO_COSTING_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  customer: ['DEMO_CUSTOMER_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
});

/** The first non-empty variable of `names`, or undefined (pure). */
export function envPassword(names, env = process.env) {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

/** Like envPassword, but throws a clear error naming the variables (never a value) when none is set. */
export function requireEnvPassword(names, purpose, env = process.env) {
  const value = envPassword(names, env);
  if (!value) {
    throw new Error(`${purpose}: set ${names.join(' or ')} in the shell first (no password is kept in the repository).`);
  }
  return value;
}

/** A persona's password (see PERSONA_PASSWORD_VARIABLES); throws a clear error when unset. */
export function requirePersonaPassword(key, env = process.env) {
  const names = PERSONA_PASSWORD_VARIABLES[key];
  if (!names) throw new Error(`Unknown persona password key: ${key}`);
  return requireEnvPassword(names, `Signing in as the ${key} development persona`, env);
}
