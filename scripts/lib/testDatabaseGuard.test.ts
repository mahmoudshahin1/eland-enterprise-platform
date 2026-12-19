import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decideE2eRun,
  decideFullTestRun,
  decideTestAccountSeed,
  fullTestStepEnv,
  isTestAccountSeedOptIn,
  isTestDatabaseName,
  normalizeNodeEnv,
  parseDatabaseUrl,
} from './testDatabaseGuard.mjs';

const url = (name: string, host = 'localhost') => `postgresql://u:p@${host}:5432/${name}?schema=public`;

describe('test database guard: names', () => {
  it('test, dev and e2e databases match; others do not', () => {
    for (const name of ['eland_test', 'energya_dev', 'eland_e2e', 'test', 'dev', 'e2e', 'a_b_test']) assert.equal(isTestDatabaseName(name), true, name);
    for (const name of ['eland', 'energya', 'eland_prod', 'latest', 'devices', 'eland_test_copy', 'eland-test', 'mytest', 'eland_dev2']) {
      assert.equal(isTestDatabaseName(name), false, name);
    }
  });

  it('reads the name and host from a URL', () => {
    assert.deepEqual(parseDatabaseUrl(url('eland_e2e', 'db.example.com')), { name: 'eland_e2e', host: 'db.example.com' });
    assert.equal(parseDatabaseUrl(undefined), null);
    assert.equal(parseDatabaseUrl('not a url'), null);
  });
});

describe('test database guard: npm run test:full', () => {
  it('runs on a local test database with no warning', () => {
    assert.deepEqual(decideFullTestRun({ databaseUrl: url('eland_test') }), { ok: true, dbName: 'eland_test', warnings: [] });
    assert.equal(decideFullTestRun({ databaseUrl: url('energya_dev', '127.0.0.1') }).ok, true);
  });

  it('refuses in production, even on a test database or with the confirmation', () => {
    const d = decideFullTestRun({ databaseUrl: url('eland_test'), nodeEnv: 'production', confirmDb: 'eland_test' });
    assert.equal(d.ok, false);
    assert.match(!d.ok ? d.reason : '', /production/);
  });

  it('refuses a database whose name is not a test name unless TEST_FULL_CONFIRM_DB names it', () => {
    const refused = decideFullTestRun({ databaseUrl: url('eland') });
    assert.equal(refused.ok, false);
    assert.match(!refused.ok ? refused.reason : '', /TEST_FULL_CONFIRM_DB=eland/);
    assert.equal(decideFullTestRun({ databaseUrl: url('eland'), confirmDb: 'energya' }).ok, false);
    assert.equal(decideFullTestRun({ databaseUrl: url('eland'), confirmDb: '' }).ok, false);
    assert.deepEqual(decideFullTestRun({ databaseUrl: url('eland'), confirmDb: 'eland' }), { ok: true, dbName: 'eland', warnings: [] });
  });

  it('refuses a missing or invalid URL, or one with no database', () => {
    assert.equal(decideFullTestRun({}).ok, false);
    assert.equal(decideFullTestRun({ databaseUrl: 'nonsense' }).ok, false);
    assert.equal(decideFullTestRun({ databaseUrl: 'postgresql://u:p@localhost:5432/' }).ok, false);
  });

  it('reads NODE_ENV trimmed and in any case', () => {
    assert.equal(normalizeNodeEnv(' Production\n'), 'production');
    assert.equal(normalizeNodeEnv(undefined), '');
    for (const nodeEnv of ['Production', 'PRODUCTION', ' production ', '\tproduction\n']) {
      assert.equal(decideFullTestRun({ databaseUrl: url('eland_test'), nodeEnv, confirmDb: 'eland_test' }).ok, false, JSON.stringify(nodeEnv));
    }
    assert.equal(decideFullTestRun({ databaseUrl: url('eland_test'), nodeEnv: ' Test ' }).ok, true);
  });

  it('runs when DATABASE_URL_UNPOOLED is unset or names the same database on the same host', () => {
    assert.equal(decideFullTestRun({ databaseUrl: url('eland_test') }).ok, true);
    assert.equal(decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: '' }).ok, true);
    // Another user, password, port or query still reaches the same database.
    const same = decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: 'postgresql://other:pw@localhost:6543/eland_test' });
    assert.deepEqual(same, { ok: true, dbName: 'eland_test', warnings: [] });
    assert.equal(decideFullTestRun({ databaseUrl: url('eland'), databaseUrlUnpooled: url('eland'), confirmDb: 'eland' }).ok, true);
  });

  it('refuses when DATABASE_URL_UNPOOLED names another database or host, even a test one or with the confirmation', () => {
    const otherDb = decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: url('energya') });
    assert.equal(otherDb.ok, false);
    assert.match(!otherDb.ok ? otherDb.reason : '', /DATABASE_URL_UNPOOLED names database "energya"/);
    assert.equal(decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: url('eland_e2e') }).ok, false);
    assert.equal(decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: url('energya'), confirmDb: 'energya' }).ok, false);
    assert.equal(decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: url('energya'), confirmDb: 'eland_test' }).ok, false);
    const otherHost = decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: url('eland_test', 'prod.example.com') });
    assert.equal(otherHost.ok, false);
    assert.match(!otherHost.ok ? otherHost.reason : '', /prod\.example\.com/);
  });

  it('refuses a DATABASE_URL_UNPOOLED that is not a URL or names no database', () => {
    for (const bad of ['nonsense', 'postgresql://u:p@localhost:5432/']) {
      const d = decideFullTestRun({ databaseUrl: url('eland_test'), databaseUrlUnpooled: bad });
      assert.equal(d.ok, false, bad);
      assert.match(!d.ok ? d.reason : '', /DATABASE_URL_UNPOOLED/);
    }
  });

  it('warns when the host is not localhost', () => {
    const d = decideFullTestRun({ databaseUrl: url('eland_e2e', 'db.internal.example') });
    assert.equal(d.ok, true);
    assert.equal(d.ok ? d.warnings.length : 0, 1);
    assert.match(d.ok ? d.warnings[0] : '', /db\.internal\.example/);
  });
});

describe('test database guard: the environment of each test:full step', () => {
  it('sets DATABASE_URL_UNPOOLED to DATABASE_URL when it is unset or empty, so .env cannot fill it', () => {
    assert.equal(fullTestStepEnv({ DATABASE_URL: url('eland_test') }).DATABASE_URL_UNPOOLED, url('eland_test'));
    assert.equal(fullTestStepEnv({ DATABASE_URL: url('eland_test'), DATABASE_URL_UNPOOLED: '' }).DATABASE_URL_UNPOOLED, url('eland_test'));
  });

  it('keeps a DATABASE_URL_UNPOOLED that is set, keeps the rest of the environment and adds the step extras', () => {
    const direct = 'postgresql://u:p@localhost:6543/eland_test';
    const env = fullTestStepEnv({ DATABASE_URL: url('eland_test'), DATABASE_URL_UNPOOLED: direct, PATH: '/bin' }, { SEED_TEST_ACCOUNTS: '1' });
    assert.deepEqual(env, { DATABASE_URL: url('eland_test'), DATABASE_URL_UNPOOLED: direct, PATH: '/bin', SEED_TEST_ACCOUNTS: '1' });
  });
});

describe('test database guard: npm run seed:test-accounts', () => {
  it('seeds a dev, test or e2e database', () => {
    for (const name of ['energya_dev', 'eland_test', 'eland_e2e']) assert.deepEqual(decideTestAccountSeed({ databaseUrl: url(name) }), { ok: true }, name);
  });

  it('refuses any other database unless SEED_TEST_ACCOUNTS=1', () => {
    const d = decideTestAccountSeed({ databaseUrl: url('energya') });
    assert.equal(d.ok, false);
    assert.match(!d.ok ? d.reason : '', /SEED_TEST_ACCOUNTS=1/);
    assert.equal(decideTestAccountSeed({ databaseUrl: url('energya'), optIn: '1' }).ok, true);
    assert.equal(decideTestAccountSeed({ databaseUrl: undefined }).ok, false);
  });

  it('takes SEED_TEST_ACCOUNTS=1 or true, like scripts/seedTestAccounts.ts, and nothing else', () => {
    for (const optIn of ['1', 'true', 'TRUE', ' True ', ' 1 ']) {
      assert.equal(isTestAccountSeedOptIn(optIn), true, optIn);
      assert.equal(decideTestAccountSeed({ databaseUrl: url('energya'), optIn }).ok, true, optIn);
    }
    for (const optIn of [undefined, '', '0', 'false', 'yes', 'on', '2', 'truee']) {
      assert.equal(isTestAccountSeedOptIn(optIn), false, String(optIn));
      assert.equal(decideTestAccountSeed({ databaseUrl: url('energya'), optIn }).ok, false, String(optIn));
    }
  });

  it('reads the name from DATABASE_URL_UNPOOLED when DATABASE_URL is unset, as src/server/db.ts connects', () => {
    assert.equal(decideTestAccountSeed({ databaseUrlUnpooled: url('eland_test') }).ok, true);
    const d = decideTestAccountSeed({ databaseUrlUnpooled: url('energya') });
    assert.equal(d.ok, false);
    assert.match(!d.ok ? d.reason : '', /"energya" \(from DATABASE_URL_UNPOOLED\)/);
    assert.equal(decideTestAccountSeed({ databaseUrl: '', databaseUrlUnpooled: url('energya') }).ok, false);
    // DATABASE_URL wins when set, as in db.ts.
    assert.equal(decideTestAccountSeed({ databaseUrl: url('eland_test'), databaseUrlUnpooled: url('energya') }).ok, true);
    assert.equal(decideTestAccountSeed({ databaseUrl: url('energya'), databaseUrlUnpooled: url('eland_test') }).ok, false);
  });

  it('refuses in production whatever else is set', () => {
    assert.equal(decideTestAccountSeed({ databaseUrl: url('energya_dev'), nodeEnv: 'production', optIn: '1' }).ok, false);
  });

  it('reads NODE_ENV trimmed and in any case', () => {
    for (const nodeEnv of ['Production', 'PRODUCTION', ' production ', 'production\n']) {
      assert.equal(decideTestAccountSeed({ databaseUrl: url('energya_dev'), nodeEnv, optIn: '1' }).ok, false, JSON.stringify(nodeEnv));
    }
    assert.equal(decideTestAccountSeed({ databaseUrl: url('energya_dev'), nodeEnv: ' Development ' }).ok, true);
  });
});

describe('test database guard: the e2e button harness', () => {
  it('runs only on a database ending in _e2e, with the test:full rules', () => {
    const ok = decideE2eRun({ databaseUrl: url('eland_e2e') });
    assert.deepEqual(ok, { ok: true, dbName: 'eland_e2e', warnings: [] });
    for (const name of ['energya_dev', 'eland_test', 'eland', 'eland_e2e_copy']) {
      const r = decideE2eRun({ databaseUrl: url(name) });
      assert.equal(r.ok, false, name);
    }
    const dev = decideE2eRun({ databaseUrl: url('energya_dev') });
    assert.match('reason' in dev ? dev.reason : '', /deletes every quotation.*ends in _e2e.*"energya_dev"/);
    const prod = decideE2eRun({ databaseUrl: url('eland'), confirmDb: 'eland' } as Parameters<typeof decideE2eRun>[0]);
    assert.equal(prod.ok, false);
    assert.doesNotMatch('reason' in prod ? prod.reason : '', /TEST_FULL_CONFIRM_DB/);
    assert.match('reason' in prod ? prod.reason : '', /ends in _e2e.*"eland"/);
  });

  it('keeps the test:full refusals: production, an unpooled URL on another database or host, no URL', () => {
    assert.equal(decideE2eRun({ databaseUrl: url('eland_e2e'), nodeEnv: ' Production ' }).ok, false);
    assert.equal(decideE2eRun({ databaseUrl: url('eland_e2e'), databaseUrlUnpooled: url('eland_e2e', 'other-host') }).ok, false);
    assert.equal(decideE2eRun({ databaseUrl: url('eland_e2e'), databaseUrlUnpooled: url('energya_dev') }).ok, false);
    assert.equal(decideE2eRun({ databaseUrl: undefined }).ok, false);
    const remote = decideE2eRun({ databaseUrl: url('eland_e2e', 'db.example.com') });
    assert.equal(remote.ok, true);
    assert.match(remote.ok ? remote.warnings[0] : '', /not localhost/);
  });
});
