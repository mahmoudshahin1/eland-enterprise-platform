// S1 password cleanup: every development / demo persona password comes from the environment, a persona without one
// is not created, and no test or script keeps a fixed password. Pure (no database).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  MIN_PERSONA_PASSWORD_LENGTH,
  PERSONA_PASSWORD_ENV,
  isInsecureSeedPassword,
  WEAK_SHAPE_MAX_LENGTH,
  isWeakProductionAdminPassword,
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
import { nonAdminPersonaGroupsWithoutPassword } from './personaPasswordRules.mjs';

/** A run-time letters-only word (no value is written in this file). */
const letters = (n = 6) => randomBytes(n).toString('hex').replace(/[0-9]/g, 'q');
const year = () => String(1990 + (randomBytes(1)[0] % 40));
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

  it('a short or trivial value counts as unset, and the next variable is read', () => {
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
    // Same rule as the seed: a short or trivial value counts as unset and the next variable is read.
    const short = 'x'.repeat(MIN_PERSONA_PASSWORD_LENGTH - 1);
    const fallbackEnv = { DEMO_CUSTOMER_PASSWORD: short, TEST_ACCOUNTS_PASSWORD: value };
    assert.equal(envPassword(PERSONA_PASSWORD_VARIABLES.customer, fallbackEnv), value);
    assert.equal(envPassword(PERSONA_PASSWORD_VARIABLES.customer, fallbackEnv), personaPassword('customer', fallbackEnv));
    assert.equal(envPassword(['DEMO_SALES_PASSWORD'], { DEMO_SALES_PASSWORD: 'password' }), undefined);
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

describe('S1 seed and production secrets are refused by shape, never by a stored value', () => {
  it('development / demo / test seeds refuse only empty and trivial values (no Word + year rule)', () => {
    assert.equal(isInsecureSeedPassword(randomTestPassword('Seed')), false);
    assert.equal(isInsecureSeedPassword(''), true);
    assert.equal(isInsecureSeedPassword('   '), true);
    assert.equal(isInsecureSeedPassword('admin'), true);
    assert.equal(isInsecureSeedPassword('123456'), true);
    // A Word + year value stays usable for TEST_ACCOUNTS_PASSWORD and the persona variables.
    const wordYear = `${letters()}Q@${year()}!`;
    assert.equal(isInsecureSeedPassword(wordYear), false);
    assert.equal(personaPassword('sales', { TEST_ACCOUNTS_PASSWORD: wordYear }), wordYear);
  });

  it('the production administrator refuses Word + year and Word + short number shapes below 20 characters, any case', () => {
    // Every sample is shorter than WEAK_SHAPE_MAX_LENGTH (a 9-character word, as the retired values had).
    for (const weak of [
      `${letters(4)}Q@${year()}!`,
      `${letters(4).toLowerCase()}@${year()}!`,
      `Q${letters(4)}${year()}`,
      `Q${letters(4)}#${year()}!!`,
      `Q${letters(4)}${100 + (randomBytes(1)[0] % 900)}!`,
    ]) {
      assert.ok(weak.length < WEAK_SHAPE_MAX_LENGTH);
      assert.equal(isWeakProductionAdminPassword(weak), true, `shape ${weak.replace(/[a-z]/gi, 'a').replace(/[0-9]/g, '9')}`);
      assert.throws(() => validateProductionAdminSeedPassword(weak), /default development fallback/);
    }
    assert.throws(() => validateProductionAdminSeedPassword('password'), /default development fallback/);
    assert.throws(() => validateProductionAdminSeedPassword(''), /must be explicitly configured/);
    const strong = randomTestPassword('Prod');
    assert.equal(isWeakProductionAdminPassword(strong), false);
    assert.equal(validateProductionAdminSeedPassword(strong), strong);
  });

  it('the Word + number shapes stop at 20 characters; the trivial list still applies at any length', () => {
    assert.equal(WEAK_SHAPE_MAX_LENGTH, 20);
    // Word + year, 19 characters: refused. Same shape, 20 or more characters: accepted (a long passphrase).
    const word15 = `Q${letters(7)}`.slice(0, 15);
    const below = `${word15}${year()}`;
    assert.equal(below.length, 19);
    assert.equal(isWeakProductionAdminPassword(below), true);
    const atLimit = `${word15}@${year()}`;
    assert.equal(atLimit.length, 20);
    assert.equal(isWeakProductionAdminPassword(atLimit), false);
    const longShort = `Q${letters(12)}${100 + (randomBytes(1)[0] % 900)}!`;
    assert.ok(longShort.length >= 20);
    assert.equal(isWeakProductionAdminPassword(longShort), false);
    assert.equal(validateProductionAdminSeedPassword(longShort), longShort);
    // Trivial values (any length the list holds) and surrounding spaces stay refused.
    assert.equal(isWeakProductionAdminPassword(`   password   `), true);
  });

  it('the production administrator refuses a value carrying the development-key marker, at any length', () => {
    for (const marker of ['super_secret', 'SuperSecret', 'super-secret', 'dev_secret', 'Dev-Secret', 'devsecret']) {
      // Long, mixed and random around the marker: no shape rule would refuse it, only the marker does.
      const value = `${randomBytes(16).toString('base64url')}_${marker}_${randomBytes(16).toString('hex')}`;
      assert.ok(value.length >= WEAK_SHAPE_MAX_LENGTH);
      assert.equal(isWeakProductionAdminPassword(value), true, marker);
      assert.throws(() => validateProductionAdminSeedPassword(value), /default development fallback/, marker);
    }
    const short = `Q${letters(2)}devsecret`;
    assert.ok(short.length < WEAK_SHAPE_MAX_LENGTH);
    assert.equal(isWeakProductionAdminPassword(short), true);
  });

  it('the production JWT secret refuses empty, short and development-marked keys', () => {
    assert.throws(() => validateProductionJwtSecret(''), /non-default value/);
    assert.throws(() => validateProductionJwtSecret(randomBytes(8).toString('hex')), /at least 32 characters/);
    for (const marker of ['super_secret', 'SuperSecret', 'super-secret', 'dev_secret', 'Dev-Secret', 'devsecret']) {
      const key = `${randomBytes(12).toString('hex')}_${marker}_${randomBytes(12).toString('hex')}`;
      assert.ok(key.length >= 32);
      assert.throws(() => validateProductionJwtSecret(key), /non-default value/, marker);
    }
    const key = randomBytes(40).toString('base64url');
    assert.equal(validateProductionJwtSecret(key), key);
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

  it('test:full names every non-admin persona group without a usable value (also with TEST_FULL_SKIP_PREPARE)', () => {
    assert.deepEqual(
      nonAdminPersonaGroupsWithoutPassword({}).map((g) => g.key),
      ['sales', 'tech', 'costing', 'procurement', 'customer']
    );
    assert.deepEqual(nonAdminPersonaGroupsWithoutPassword({ TEST_ACCOUNTS_PASSWORD: randomTestPassword('All') }), []);
    // A short value counts as unset; only the groups that still lack a usable value are named, with their variables.
    const short = 'x'.repeat(MIN_PERSONA_PASSWORD_LENGTH - 1);
    const sales = randomTestPassword('Sales');
    const costing = randomTestPassword('Cost');
    const env = { TEST_ACCOUNTS_PASSWORD: short, DEMO_SALES_PASSWORD: sales, DEMO_COSTING_PASSWORD: costing };
    const missing = nonAdminPersonaGroupsWithoutPassword(env);
    assert.deepEqual(missing.map((g) => g.key), ['tech', 'customer']);
    assert.deepEqual(missing[0].variables, ['DEMO_TECH_PASSWORD', 'TEST_ACCOUNTS_PASSWORD']);
    // The administrator group is never listed here (test:full checks ADMIN_SEED_PASSWORD on its own).
    assert.ok(nonAdminPersonaGroupsWithoutPassword({}).every((g) => g.key !== 'admin'));
  });

  it('the persona variable list names only environment variables', () => {
    for (const name of ALL_PERSONA_VARIABLES) assert.match(name, /^[A-Z_]+_PASSWORD$/);
  });
});
