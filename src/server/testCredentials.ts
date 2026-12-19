/**
 * Passwords for tests and scripts (S1 password cleanup): no password is written in a test.
 * - A user the test creates itself gets randomTestPassword(), new on every run.
 * - A persona the development seed creates (admin@energya.com, sales@energya.com, ...) signs in with the password its
 *   environment variable holds (seedPasswordPolicy PERSONA_PASSWORD_ENV); when that variable is unset the seed does
 *   not create the persona, so the test is skipped with the reason seededPersonaCredentials gives.
 * Never logs a value.
 */
import { randomBytes } from 'node:crypto';
import {
  personaPassword,
  personaPasswordVariables,
  type PersonaPasswordKey,
} from './seedPasswordPolicy';

/**
 * A random password for one run (upper and lower case, digits and a symbol, 28+ characters), so it passes any
 * password rule of the app. `label` only makes failures easier to read; it is not secret.
 */
export function randomTestPassword(label = 'Test'): string {
  return `${label}-${randomBytes(18).toString('base64url')}-Aa9!`;
}

export type SeededPersonaCredentials = {
  /** false when every listed persona has its password variable set; otherwise the reason to skip. */
  skip: false | string;
  /** The persona password (throws when it is unset; only call it in a test that is not skipped). */
  password(key: PersonaPasswordKey): string;
};

/** The seeded personas' passwords from the environment, and whether a test that needs them must be skipped. */
export function seededPersonaCredentials(
  keys: readonly PersonaPasswordKey[],
  env: NodeJS.ProcessEnv = process.env
): SeededPersonaCredentials {
  const missing = keys.filter((key) => !personaPassword(key, env));
  const skip = missing.length
    ? `needs ${missing.map(personaPasswordVariables).join('; ')} set in the shell (the development seed creates these ` +
      'personas only from environment passwords; see docs/handoff/TESTING_GUIDE.md)'
    : false;
  return {
    skip,
    password(key) {
      const value = personaPassword(key, env);
      if (!value) throw new Error(`Persona password not set: ${personaPasswordVariables(key)}`);
      return value;
    },
  };
}
