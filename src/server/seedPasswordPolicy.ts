/**
 * Where every development / demo persona password comes from, and which seed and production secrets are refused (S1
 * password cleanup). No password is written in code: each persona reads its password from the environment, in the
 * order listed in personaPasswordRules.mjs, and a persona whose variables are all unset is not created (development
 * seed, demo seed) and cannot sign in (no-database demo fallback). The refusal rules below name shapes, never a value.
 * Pure.
 */
import {
  MIN_PERSONA_PASSWORD_LENGTH as SHARED_MIN_LENGTH,
  PERSONA_PASSWORD_ENV as SHARED_PERSONA_PASSWORD_ENV,
  firstUsablePassword,
  isInsecureSeedPassword as sharedIsInsecureSeedPassword,
} from './personaPasswordRules.mjs';

export type PersonaPasswordKey = 'admin' | 'sales' | 'tech' | 'costing' | 'procurement' | 'customer';

/**
 * Environment variables each persona group reads, first usable value wins (personaPasswordRules.mjs, shared with the
 * scripts and the e2e harness). The administrators read only ADMIN_SEED_PASSWORD. The other personas read their own
 * DEMO_*_PASSWORD and otherwise the shared TEST_ACCOUNTS_PASSWORD.
 */
export const PERSONA_PASSWORD_ENV: Readonly<Record<PersonaPasswordKey, readonly string[]>> = SHARED_PERSONA_PASSWORD_ENV;

/** Shortest persona password the seed accepts (hashPassword refuses shorter ones). */
export const MIN_PERSONA_PASSWORD_LENGTH: number = SHARED_MIN_LENGTH;

/**
 * The persona's password from the environment, or undefined when none of its variables holds a usable value. A value
 * that is shorter than MIN_PERSONA_PASSWORD_LENGTH or that isInsecureSeedPassword refuses (empty or trivial) counts as
 * unset, and the next variable is read.
 */
export function personaPassword(key: PersonaPasswordKey, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return firstUsablePassword(PERSONA_PASSWORD_ENV[key], env);
}

/** "DEMO_SALES_PASSWORD or TEST_ACCOUNTS_PASSWORD": the variable names for a log line (never the value). */
export function personaPasswordVariables(key: PersonaPasswordKey): string {
  return PERSONA_PASSWORD_ENV[key].join(' or ');
}

/** Whether a development / demo / test seed password must be refused: empty or trivial. */
export function isInsecureSeedPassword(value: string | undefined | null): boolean {
  return sharedIsInsecureSeedPassword(value);
}

/**
 * Development-key markers ("super secret" / "dev secret" in any case, with or without a separator). The former fixed
 * development JWT key had this shape: it is refused as a production JWT secret and as a production administrator
 * password at any length. The rule names no value.
 */
export const DEV_JWT_SECRET_MARKER = /super[-_ ]?secret|dev[-_ ]?secret/i;

/**
 * Weak shapes refused for the production administrator seed password when it is shorter than
 * WEAK_SHAPE_MAX_LENGTH: a word followed by a year or by a short number, with at most one separator before the number
 * and up to two symbols after it ("Word" + "2026" + "!", "Word" + "123" + "!"). The rule names no value.
 */
const WEAK_PRODUCTION_PASSWORD_SHAPES: readonly RegExp[] = [
  /^[A-Za-z]+[^A-Za-z0-9]?(19|20)\d{2}[^A-Za-z0-9]{0,2}$/,
  /^[A-Za-z]+[^A-Za-z0-9]?\d{1,3}[^A-Za-z0-9]{0,2}$/,
];

/**
 * The Word + number shapes apply only below this length (every retired fixed password was 16 characters or fewer), so
 * a long passphrase of that shape is not refused.
 */
export const WEAK_SHAPE_MAX_LENGTH = 20;

/**
 * Whether a production administrator password must be refused (production seed, scripts/users/createUsers.ts): empty
 * or trivial at any length; carrying the development-key marker at any length; a Word + year or Word + short number
 * shape when shorter than WEAK_SHAPE_MAX_LENGTH. Together these cover the shape of every retired fixed default
 * (passwords and the former development JWT key).
 */
export function isWeakProductionAdminPassword(value: string | undefined | null): boolean {
  const trimmed = (value || '').trim();
  if (isInsecureSeedPassword(trimmed)) return true;
  if (DEV_JWT_SECRET_MARKER.test(trimmed)) return true;
  if (trimmed.length >= WEAK_SHAPE_MAX_LENGTH) return false;
  return WEAK_PRODUCTION_PASSWORD_SHAPES.some((shape) => shape.test(trimmed));
}
