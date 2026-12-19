// Which environment variables hold each development / demo persona password, and which values count as unset (S1
// password cleanup). Plain JavaScript so that the server (through seedPasswordPolicy.ts), the scripts
// (scripts/lib/envPassword.mjs) and the e2e harness (docs/handoff/e2e/harness.mjs) share one rule and sign in with the
// same password the seed used. Pure; never logs a value.

/**
 * Environment variables each persona group reads, first usable value wins. The administrators read only
 * ADMIN_SEED_PASSWORD. The other personas read their own DEMO_*_PASSWORD and otherwise the shared
 * TEST_ACCOUNTS_PASSWORD (procurement first falls back to the costing variable, as the demo seed always did).
 */
export const PERSONA_PASSWORD_ENV = Object.freeze({
  admin: Object.freeze(['ADMIN_SEED_PASSWORD']),
  sales: Object.freeze(['DEMO_SALES_PASSWORD', 'TEST_ACCOUNTS_PASSWORD']),
  tech: Object.freeze(['DEMO_TECH_PASSWORD', 'TEST_ACCOUNTS_PASSWORD']),
  costing: Object.freeze(['DEMO_COSTING_PASSWORD', 'TEST_ACCOUNTS_PASSWORD']),
  procurement: Object.freeze(['DEMO_PROCUREMENT_PASSWORD', 'DEMO_COSTING_PASSWORD', 'TEST_ACCOUNTS_PASSWORD']),
  customer: Object.freeze(['DEMO_CUSTOMER_PASSWORD', 'TEST_ACCOUNTS_PASSWORD']),
});

/** Shortest persona password the seed accepts (hashPassword refuses shorter ones). */
export const MIN_PERSONA_PASSWORD_LENGTH = 8;

/** Trivial values refused as seed passwords (generic words, not credentials of this system). */
export const TRIVIAL_SEED_PASSWORDS = Object.freeze(['admin', 'password', '123456']);

/**
 * Whether a seed password must be refused: empty or trivial.
 * @param {string | undefined | null} value
 * @returns {boolean}
 */
export function isInsecureSeedPassword(value) {
  const trimmed = (value || '').trim();
  if (!trimmed) return true;
  return TRIVIAL_SEED_PASSWORDS.includes(trimmed.toLowerCase());
}

/**
 * Whether a persona variable's value can be used: at least MIN_PERSONA_PASSWORD_LENGTH characters and not refused by
 * isInsecureSeedPassword. Anything else counts as unset, and the next variable is read.
 * @param {string | undefined | null} value
 * @returns {boolean}
 */
export function isUsablePersonaPassword(value) {
  const trimmed = (value || '').trim();
  return trimmed.length >= MIN_PERSONA_PASSWORD_LENGTH && !isInsecureSeedPassword(trimmed);
}

/**
 * The first usable value among the variables `names`, trimmed, or undefined.
 * @param {readonly string[]} names
 * @param {Record<string, string | undefined>} env
 * @returns {string | undefined}
 */
export function firstUsablePassword(names, env) {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value && isUsablePersonaPassword(value)) return value;
  }
  return undefined;
}

/**
 * The persona groups other than the administrators that have no usable value in `env`, each with the variables it
 * reads (for a message naming the variables, never a value). npm run test:full stops early when this is not empty,
 * because the suites that sign in as those personas would otherwise skip without failing.
 * @param {Record<string, string | undefined>} env
 * @returns {Array<{ key: string, variables: readonly string[] }>}
 */
export function nonAdminPersonaGroupsWithoutPassword(env) {
  return Object.entries(PERSONA_PASSWORD_ENV)
    .filter(([key, names]) => key !== 'admin' && !firstUsablePassword(names, env))
    .map(([key, names]) => ({ key, variables: names }));
}
