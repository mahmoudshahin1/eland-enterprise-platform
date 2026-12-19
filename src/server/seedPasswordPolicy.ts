/**
 * Where every development / demo persona password comes from, and which seed passwords are refused (S1 password
 * cleanup). No password is written in code: each persona reads its password from the environment, in the order
 * listed below, and a persona whose variables are all unset is not created (development seed, demo seed) and cannot
 * sign in (no-database demo fallback). Pure apart from node:crypto.
 */
import { createHash } from 'node:crypto';

export type PersonaPasswordKey = 'admin' | 'sales' | 'tech' | 'costing' | 'procurement' | 'customer';

/**
 * Environment variables each persona group reads, first non-empty wins. The administrators read only
 * ADMIN_SEED_PASSWORD (as before). The other personas read their own DEMO_*_PASSWORD and otherwise the shared
 * TEST_ACCOUNTS_PASSWORD that every other test account already uses (procurement first falls back to the costing
 * variable, as the demo seed always did).
 */
export const PERSONA_PASSWORD_ENV: Readonly<Record<PersonaPasswordKey, readonly string[]>> = {
  admin: ['ADMIN_SEED_PASSWORD'],
  sales: ['DEMO_SALES_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  tech: ['DEMO_TECH_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  costing: ['DEMO_COSTING_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  procurement: ['DEMO_PROCUREMENT_PASSWORD', 'DEMO_COSTING_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
  customer: ['DEMO_CUSTOMER_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'],
};

/** Shortest persona password the seed accepts (hashPassword refuses shorter ones). */
export const MIN_PERSONA_PASSWORD_LENGTH = 8;

/**
 * The persona's password from the environment, or undefined when none of its variables holds a usable value. A value
 * that is shorter than MIN_PERSONA_PASSWORD_LENGTH or that isInsecureSeedPassword refuses (trivial, or a retired fixed
 * value) counts as unset.
 */
export function personaPassword(key: PersonaPasswordKey, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const name of PERSONA_PASSWORD_ENV[key]) {
    const value = env[name]?.trim();
    if (value && value.length >= MIN_PERSONA_PASSWORD_LENGTH && !isInsecureSeedPassword(value)) return value;
  }
  return undefined;
}

/** "DEMO_SALES_PASSWORD or TEST_ACCOUNTS_PASSWORD": the variable names for a log line (never the value). */
export function personaPasswordVariables(key: PersonaPasswordKey): string {
  return PERSONA_PASSWORD_ENV[key].join(' or ');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * SHA-256 fingerprints of the retired fixed values that used to be written in this repository (the development
 * persona and administrator defaults, the parity-script administrator default and the former development JWT key).
 * Only fingerprints are kept so the values are no longer in the code; they are refused wherever a seed or production
 * secret is validated. Those values are still in Git history, so any environment seeded with them must rotate them
 * (docs/handoff/HANDOVER_REPORT.md, "Password cleanup (S1)").
 */
export const RETIRED_DEFAULT_SECRET_SHA256: readonly string[] = [
  '01932b3563c9d15b742d09bf5de800728eaf4c39241b731b7db85165ec68bfc4',
  'f0ce0e86206541c60bc47be815f83eba98004f63c883e6d71ff5cc929cb5f9ca',
  '8647cb14039d4b624446994cc4baeb414433bad1b23466076cb167db540640f8',
  'f20c0cb38d4530f17ce5f9b3df72d0fa6064c0ef71912e314fc6ac5b915d16be',
  'f7c7c43481799bc35120aa2361fff65931f8840e51906755a365b46aa0fa9500',
  'fc95ffa5431170d72ed83a014e70e37dd268a7dae8d980dcde9ee0d9a46dd6fe',
  '2185f53ec0a36a95aa3faa929c9362529b0cc11576c06bc2a5eb2b66c6b6a9c2',
  'a109e36947ad56de1dca1cc49f0ef8ac9ad9a7b1aa0df41fb3c4cb73c1ff01ea',
  '062ddaccc6976bf2efbaf58224f3d8ca06d5d85f86adc5226de491c03bdfd2a8',
];

/** Trivial values refused as seed passwords (generic words, not credentials of this system). */
const TRIVIAL_SEED_PASSWORDS: readonly string[] = ['admin', 'password', '123456'];

/** Whether a value is one of the retired fixed values (compared by fingerprint). */
export function isRetiredDefaultSecret(
  value: string,
  retired: readonly string[] = RETIRED_DEFAULT_SECRET_SHA256
): boolean {
  return retired.includes(sha256Hex(value.trim()));
}

/** Whether a seed password must be refused: empty, trivial, or one of the retired fixed values. */
export function isInsecureSeedPassword(value: string | undefined | null): boolean {
  const trimmed = (value || '').trim();
  if (!trimmed) return true;
  if (TRIVIAL_SEED_PASSWORDS.includes(trimmed)) return true;
  return isRetiredDefaultSecret(trimmed);
}
