// scripts/users/createUsers.ts (npm run users:create) creates real accounts and overwrites an existing account's
// password, so a CSV row is refused with the same rule as the production administrator (S1). Pure; every sample value
// is built at run time.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { parseCsv } from './usersCsv';
import { isWeakProductionAdminPassword } from '../../src/server/seedPasswordPolicy';
import { randomTestPassword } from '../../src/server/testCredentials';

const HEADER = 'email,name,role,customerCode,password';
const letters = (n = 6) => randomBytes(n).toString('hex').replace(/[0-9]/g, 'q');
const year = () => String(1990 + (randomBytes(1)[0] % 40));
const csv = (password: string) => `${HEADER}\nuser.one@demo.local,User One,SALES_MANAGER,,${password}\n`;
const REFUSED = /Invalid row \(set a real password, not the example placeholder or a retired default\): user\.one@demo\.local/;

describe('users:create refuses the passwords the production administrator refuses', () => {
  it('accepts a strong random password and keeps the row', () => {
    const strong = randomTestPassword('Csv');
    const rows = parseCsv(csv(strong));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].password, strong);
    assert.equal(rows[0].email, 'user.one@demo.local');
  });

  it('refuses the example placeholder and trivial values', () => {
    assert.throws(() => parseCsv(csv(`<${letters()}-${letters()}>`)), REFUSED);
    assert.throws(() => parseCsv(csv('password')), REFUSED);
    assert.throws(() => parseCsv(csv('admin')), REFUSED);
  });

  it('refuses the retired Word + year / Word + short number shapes and the development-key marker', () => {
    const samples = [
      `${letters()}Q@${year()}!`,
      `Q${letters()}${year()}`,
      `Q${letters()}${100 + (randomBytes(1)[0] % 900)}!`,
      `${randomBytes(16).toString('base64url')}_dev_secret_${randomBytes(8).toString('hex')}`,
      `${randomBytes(16).toString('hex')}SuperSecret${randomBytes(8).toString('hex')}`,
    ];
    for (const weak of samples) {
      assert.equal(isWeakProductionAdminPassword(weak), true);
      assert.throws(() => parseCsv(csv(weak)), REFUSED, `shape ${weak.replace(/[a-z]/gi, 'a').replace(/[0-9]/g, '9')}`);
    }
  });

  it('a refused row stops the whole file (no account of the file is written)', () => {
    const strong = randomTestPassword('Csv');
    const text = `${HEADER}\nfirst@demo.local,First,SALES_MANAGER,,${strong}\nuser.one@demo.local,User One,SALES_MANAGER,,Q${letters()}${year()}\n`;
    assert.throws(() => parseCsv(text), REFUSED);
  });
});
