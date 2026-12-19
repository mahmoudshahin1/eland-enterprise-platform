import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decideFullTestRun, decideTestAccountSeed, isTestDatabaseName, parseDatabaseUrl } from './testDatabaseGuard.mjs';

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

  it('warns when the host is not localhost', () => {
    const d = decideFullTestRun({ databaseUrl: url('eland_e2e', 'db.internal.example') });
    assert.equal(d.ok, true);
    assert.equal(d.ok ? d.warnings.length : 0, 1);
    assert.match(d.ok ? d.warnings[0] : '', /db\.internal\.example/);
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
    assert.equal(decideTestAccountSeed({ databaseUrl: url('energya'), optIn: 'true' }).ok, false);
    assert.equal(decideTestAccountSeed({ databaseUrl: url('energya'), optIn: '1' }).ok, true);
    assert.equal(decideTestAccountSeed({ databaseUrl: undefined }).ok, false);
  });

  it('refuses in production whatever else is set', () => {
    assert.equal(decideTestAccountSeed({ databaseUrl: url('energya_dev'), nodeEnv: 'production', optIn: '1' }).ok, false);
  });
});
