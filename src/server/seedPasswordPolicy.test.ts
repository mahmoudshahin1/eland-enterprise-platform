// S1 password cleanup: every development / demo persona password comes from the environment, a persona without one
// is not created, and no test or script keeps a fixed password. Pure (no database).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  MIN_PERSONA_PASSWORD_LENGTH,
  PERSONA_PASSWORD_ENV,
  RETIRED_DEFAULT_SECRET_SHA256,
  isInsecureSeedPassword,
  isRetiredDefaultSecret,
  personaPassword,
  personaPasswordVariables,
} from './seedPasswordPolicy';
import { randomTestPassword, seededPersonaCredentials } from './testCredentials';
import {
  FALLBACK_DEV_PERSONAS,
  availableFallbackDevPersonas,
  buildDemoPersonaDefinitions,
  planDevelopmentPersonas,
  validateProductionAdminSeedPassword,
} from './identityService';
import { PERSONA_PASSWORD_VARIABLES, envPassword, requireEnvPassword, requirePersonaPassword } from '../../scripts/lib/envPassword.mjs';
import { ensureParityPassword, parityDatabaseUrl, parityPassword } from '../../scripts/parity/parityEnv.mjs';
import { validateProductionJwtSecret } from './auth';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const ALL_PERSONA_VARIABLES = [...new Set(Object.values(PERSONA_PASSWORD_ENV).flat())];

/** An environment with none of the persona variables set. */
function emptyEnv(): NodeJS.ProcessEnv {
  return { NODE_ENV: 'test' };
}

describe('S1 persona passwords come only from the environment', () => {
  it('a persona has no password when none of its variables is set', () => {
    for (const key of Object.keys(PERSONA_PASSWORD_ENV) as Array<keyof typeof PERSONA_PASSWORD_ENV>) {
      assert.equal(personaPassword(key, emptyEnv()), undefined, key);
    }
  });

  it('reads the persona variable first, then the shared TEST_ACCOUNTS_PASSWORD (admin only ADMIN_SEED_PASSWORD)', () => {
    const shared = randomTestPassword('Shared');
    const own = randomTestPassword('Own');
    assert.equal(personaPassword('sales', { TEST_ACCOUNTS_PASSWORD: shared }), shared);
    assert.equal(personaPassword('sales', { TEST_ACCOUNTS_PASSWORD: shared, DEMO_SALES_PASSWORD: own }), own);
    assert.equal(personaPassword('customer', { TEST_ACCOUNTS_PASSWORD: shared }), shared);
    assert.equal(personaPassword('procurement', { DEMO_COSTING_PASSWORD: own, TEST_ACCOUNTS_PASSWORD: shared }), own);
    assert.equal(personaPassword('admin', { TEST_ACCOUNTS_PASSWORD: shared }), undefined);
    assert.equal(personaPassword('admin', { ADMIN_SEED_PASSWORD: own }), own);
    assert.equal(personaPasswordVariables('customer'), 'DEMO_CUSTOMER_PASSWORD or TEST_ACCOUNTS_PASSWORD');
  });

  it('a short, trivial or retired value counts as unset', () => {
    assert.equal(personaPassword('sales', { DEMO_SALES_PASSWORD: 'x'.repeat(MIN_PERSONA_PASSWORD_LENGTH - 1) }), undefined);
    assert.equal(personaPassword('sales', { DEMO_SALES_PASSWORD: 'password' }), undefined);
    assert.equal(personaPassword('sales', { DEMO_SALES_PASSWORD: '   ' }), undefined);
    const fallback = randomTestPassword('Fallback');
    assert.equal(personaPassword('sales', { DEMO_SALES_PASSWORD: 'password', TEST_ACCOUNTS_PASSWORD: fallback }), fallback);
  });

  it('the mjs helper for scripts and the harness reads the same variables in the same order', () => {
    assert.deepEqual(PERSONA_PASSWORD_VARIABLES, PERSONA_PASSWORD_ENV);
    const value = randomTestPassword('Script');
    assert.equal(envPassword(['DEMO_CUSTOMER_PASSWORD', 'TEST_ACCOUNTS_PASSWORD'], { TEST_ACCOUNTS_PASSWORD: value }), value);
    assert.equal(envPassword(['DEMO_CUSTOMER_PASSWORD'], {}), undefined);
    assert.throws(() => requireEnvPassword(['DEMO_CUSTOMER_PASSWORD'], 'Customer login', {}), /set DEMO_CUSTOMER_PASSWORD in the shell/);
    assert.throws(() => requirePersonaPassword('customer', {}), /DEMO_CUSTOMER_PASSWORD or TEST_ACCOUNTS_PASSWORD/);
    assert.equal(requirePersonaPassword('customer', { DEMO_CUSTOMER_PASSWORD: value }), value);
  });
});

describe('S1 development and demo seeds create no persona without its password', () => {
  it('with no variable set, the development seed plans no persona and names every variable it needs', () => {
    const plan = planDevelopmentPersonas(emptyEnv(), false);
    assert.equal(plan.bootstrap.length, 0);
    const skippedEmails = plan.skipped.flatMap((s) => s.emails).sort();
    assert.deepEqual(skippedEmails, [
      'admin@energya.com',
      'david.smith@elandcables.com',
      'ehab.maher@energya.com',
      'k.salem@energya.com',
      'm.ahmed@energya.com',
      'n.nabil@energya.com',
      'sales@energya.com',
      'technical@energya.com',
    ]);
    const message = JSON.stringify(plan.skipped);
    for (const name of ['ADMIN_SEED_PASSWORD', 'DEMO_SALES_PASSWORD', 'DEMO_CUSTOMER_PASSWORD', 'TEST_ACCOUNTS_PASSWORD']) {
      assert.ok(message.includes(name), name);
    }
  });

  it('only the personas whose variables are set are created, each with its own environment password', () => {
    const admin = randomTestPassword('Admin');
    const shared = randomTestPassword('Shared');
    const plan = planDevelopmentPersonas({ ADMIN_SEED_PASSWORD: admin, DEMO_CUSTOMER_PASSWORD: shared }, false);
    const byEmail = new Map(plan.bootstrap.map((p) => [p.email, p.password]));
    assert.deepEqual([...byEmail.keys()].sort(), ['admin@energya.com', 'david.smith@elandcables.com', 'ehab.maher@energya.com']);
    assert.equal(byEmail.get('admin@energya.com'), admin);
    assert.equal(byEmail.get('david.smith@elandcables.com'), shared);

    const all = planDevelopmentPersonas({ ADMIN_SEED_PASSWORD: admin, TEST_ACCOUNTS_PASSWORD: shared }, false);
    assert.equal(all.bootstrap.length, 8);
    assert.equal(all.skipped.length, 0);
    assert.ok(all.bootstrap.filter((p) => p.passwordKey !== 'admin').every((p) => p.password === shared));
  });

  it('in production only the administrator is a candidate (and only with ADMIN_SEED_PASSWORD)', () => {
    const shared = randomTestPassword('Shared');
    assert.equal(planDevelopmentPersonas({ TEST_ACCOUNTS_PASSWORD: shared }, true).bootstrap.length, 0);
    const admin = randomTestPassword('Admin');
    assert.deepEqual(
      planDevelopmentPersonas({ ADMIN_SEED_PASSWORD: admin, TEST_ACCOUNTS_PASSWORD: shared }, true).bootstrap.map((p) => p.email),
      ['admin@energya.com']
    );
  });

  it('demo persona and no-database persona definitions carry no password, only the variable group', () => {
    for (const persona of [...buildDemoPersonaDefinitions(), ...FALLBACK_DEV_PERSONAS]) {
      assert.equal('password' in persona, false, persona.email);
      assert.ok(persona.passwordKey in PERSONA_PASSWORD_ENV, persona.email);
    }
  });

  it('the no-database demo knows only the personas whose variables are set', () => {
    assert.equal(availableFallbackDevPersonas(emptyEnv()).length, 0);
    const customers = availableFallbackDevPersonas({ DEMO_CUSTOMER_PASSWORD: randomTestPassword('Cust') });
    assert.deepEqual(customers.map((p) => p.id).sort(), ['dev-cust-aramco', 'dev-cust-eland']);
  });
});

describe('S1 retired defaults are refused by fingerprint only', () => {
  it('keeps only well-formed, unique SHA-256 fingerprints (no plaintext)', () => {
    assert.ok(RETIRED_DEFAULT_SECRET_SHA256.length >= 1);
    assert.equal(new Set(RETIRED_DEFAULT_SECRET_SHA256).size, RETIRED_DEFAULT_SECRET_SHA256.length);
    for (const fingerprint of RETIRED_DEFAULT_SECRET_SHA256) assert.match(fingerprint, /^[0-9a-f]{64}$/);
  });

  it('a value whose fingerprint is listed is refused; others are not', () => {
    const value = randomTestPassword('Retired');
    assert.equal(isRetiredDefaultSecret(value, [sha256(value)]), true);
    assert.equal(isRetiredDefaultSecret(` ${value} `, [sha256(value)]), true);
    assert.equal(isRetiredDefaultSecret(value, []), false);
    assert.equal(isInsecureSeedPassword(value), false);
    assert.equal(isInsecureSeedPassword(''), true);
    assert.equal(isInsecureSeedPassword('admin'), true);
    assert.equal(isInsecureSeedPassword('123456'), true);
  });

  it('production administrator and JWT secret checks keep their messages', () => {
    assert.throws(() => validateProductionAdminSeedPassword('password'), /default development fallback/);
    const strong = randomTestPassword('Prod');
    assert.equal(validateProductionAdminSeedPassword(strong), strong);
    const key = randomTestPassword('Key').repeat(2);
    assert.throws(() => validateProductionJwtSecret(key, [sha256(key)]), /non-default value/);
    assert.equal(validateProductionJwtSecret(key, []), key);
  });
});

describe('S1 test and script helpers', () => {
  it('randomTestPassword is new on every call and long enough for every password rule', () => {
    const a = randomTestPassword('A');
    const b = randomTestPassword('A');
    assert.notEqual(a, b);
    assert.ok(a.length >= 20);
    assert.match(a, /[A-Z]/);
    assert.match(a, /[a-z]/);
    assert.match(a, /[0-9]/);
    assert.match(a, /[^A-Za-z0-9]/);
  });

  it('seededPersonaCredentials skips with the variable names when a persona password is unset', () => {
    const missing = seededPersonaCredentials(['admin', 'sales'], emptyEnv());
    assert.equal(typeof missing.skip, 'string');
    assert.match(String(missing.skip), /ADMIN_SEED_PASSWORD/);
    assert.match(String(missing.skip), /DEMO_SALES_PASSWORD or TEST_ACCOUNTS_PASSWORD/);
    assert.throws(() => missing.password('admin'), /ADMIN_SEED_PASSWORD/);

    const admin = randomTestPassword('Admin');
    const ready = seededPersonaCredentials(['admin'], { ADMIN_SEED_PASSWORD: admin });
    assert.equal(ready.skip, false);
    assert.equal(ready.password('admin'), admin);
  });

  it('parity scripts take PARITY_PASSWORD and database URLs from the environment only', () => {
    assert.throws(() => parityPassword({}), /PARITY_PASSWORD is not set/);
    const env: Record<string, string | undefined> = {};
    const generated = ensureParityPassword(env);
    assert.ok(generated.length >= 20);
    assert.equal(env.PARITY_PASSWORD, generated);
    assert.equal(parityPassword(env), generated);
    assert.throws(() => parityDatabaseUrl('energya_legacy', {}), /DATABASE_URL_LEGACY is not set/);
    assert.equal(parityDatabaseUrl('energya_nest', { DATABASE_URL_TARGET: 'postgresql://host/energya_nest' }), 'postgresql://host/energya_nest');
  });

  it('the persona variable list names only environment variables', () => {
    for (const name of ALL_PERSONA_VARIABLES) assert.match(name, /^[A-Z_]+_PASSWORD$/);
  });
});
