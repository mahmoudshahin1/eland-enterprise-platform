// Passwords for scripts and the e2e harness come only from the environment (S1 password cleanup). The persona
// variables and the rule for which values count as unset are shared with the development seed
// (src/server/personaPasswordRules.mjs), so a script signs in with the same password the seed used. Never logs a value.
import { PERSONA_PASSWORD_ENV, firstUsablePassword } from '../../src/server/personaPasswordRules.mjs';

/** The development persona variables, in the order the seed reads them. */
export const PERSONA_PASSWORD_VARIABLES = PERSONA_PASSWORD_ENV;

/**
 * The first usable value among the variables `names`, or undefined (pure). As in the seed, a value shorter than
 * 8 characters or trivial counts as unset and the next variable is read.
 */
export function envPassword(names, env = process.env) {
  return firstUsablePassword(names, env);
}

/** Like envPassword, but throws a clear error naming the variables (never a value) when none is set. */
export function requireEnvPassword(names, purpose, env = process.env) {
  const value = envPassword(names, env);
  if (!value) {
    throw new Error(
      `${purpose}: set ${names.join(' or ')} in the shell first, at least 8 characters and not trivial (no password is kept in the repository).`
    );
  }
  return value;
}

/** A persona's password (see PERSONA_PASSWORD_VARIABLES); throws a clear error when unset. */
export function requirePersonaPassword(key, env = process.env) {
  const names = PERSONA_PASSWORD_VARIABLES[key];
  if (!names) throw new Error(`Unknown persona password key: ${key}`);
  return requireEnvPassword(names, `Signing in as the ${key} development persona`, env);
}
