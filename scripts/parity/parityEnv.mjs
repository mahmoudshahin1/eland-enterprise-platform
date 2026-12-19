// Parity scripts (legacy vs NestJS) take every password and database URL from the environment (S1 password
// cleanup); nothing is kept in the repository and no value is logged.
//
//   PARITY_PASSWORD        password of the parity personas that seed-auth.mjs creates. The runners that seed in the
//                          same process (run-full-parity.mjs, run-phase2a-parity.mjs) make a random one for the run
//                          when it is unset; the stand-alone verify-* scripts need it set to what the seed used.
//   DATABASE_URL_LEGACY    energya_legacy     DATABASE_URL_TARGET  energya_nest     DATABASE_URL_SOURCE  energya_connect
import { randomBytes } from 'node:crypto';

const DATABASE_URL_VARIABLE = Object.freeze({
  energya_legacy: 'DATABASE_URL_LEGACY',
  energya_nest: 'DATABASE_URL_TARGET',
  energya_connect: 'DATABASE_URL_SOURCE',
});

/** A random password for one run (letters, digits and a symbol). */
export function randomParityPassword(label = 'Parity') {
  return `${label}-${randomBytes(18).toString('base64url')}-Aa9!`;
}

/** PARITY_PASSWORD, or a clear error naming the variable. */
export function parityPassword(env = process.env) {
  const value = env.PARITY_PASSWORD?.trim();
  if (!value) {
    throw new Error('PARITY_PASSWORD is not set: set it in the shell to the password the parity seed used (no password is kept in the repository).');
  }
  return value;
}

/** For runners that seed and test in one process: PARITY_PASSWORD, or a random one set for this run. */
export function ensureParityPassword(env = process.env) {
  if (!env.PARITY_PASSWORD?.trim()) env.PARITY_PASSWORD = randomParityPassword();
  return env.PARITY_PASSWORD.trim();
}

/** The connection string of one parity database from its variable, or a clear error naming it. */
export function parityDatabaseUrl(database, env = process.env) {
  const name = DATABASE_URL_VARIABLE[database];
  if (!name) throw new Error(`No connection-string variable is defined for parity database ${database}.`);
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set: set it in the shell to the ${database} connection string (no credentials are kept in the repository).`);
  return value;
}
