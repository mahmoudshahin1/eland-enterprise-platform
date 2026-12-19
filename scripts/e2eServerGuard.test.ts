import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decideE2eServer, processIsAlive } from '../docs/handoff/e2e/e2eEnv.mjs';

// run.mjs drives only the server server.sh started: its pid file must exist, the process must be running, and the
// address it was started on (server.base) must be this run's E2E_BASE.
describe('decideE2eServer (e2e run.mjs refuses without the server server.sh started)', () => {
  const alive = (pids: number[]) => (pid: number) => pids.includes(pid);
  const base = 'http://127.0.0.1:3847';

  it('refuses when there is no pid file', () => {
    const d = decideE2eServer({ pidText: null, baseText: base, base, isAlive: alive([1]), pidFile: '/w/server.pid', platform: 'linux' });
    assert.equal(d.ok, false);
    assert.match(d.ok ? '' : d.reason, /no \/w\/server\.pid: start the e2e server with server\.sh first/);
  });

  it('refuses when the pid file holds no pid', () => {
    const d = decideE2eServer({ pidText: ' \n', baseText: base, base, isAlive: alive([1]), platform: 'linux' });
    assert.equal(d.ok, false);
    assert.match(d.ok ? '' : d.reason, /holds no pid/);
  });

  it('refuses when the started server is no longer running', () => {
    const d = decideE2eServer({ pidText: '4242\n', baseText: base, base, isAlive: alive([1]), platform: 'linux' });
    assert.equal(d.ok, false);
    assert.match(d.ok ? '' : d.reason, /pid 4242\) is not running/);
  });

  it('passes when the started server runs on this run\'s base', () => {
    assert.deepEqual(decideE2eServer({ pidText: '4242\n', baseText: `${base}\n`, base, isAlive: alive([4242]), platform: 'linux' }), { ok: true, pid: 4242 });
  });

  it('refuses when the started server runs on another base (E2E_PORT set only for server.sh)', () => {
    const d = decideE2eServer({ pidText: '4242', baseText: 'http://127.0.0.1:3850\n', base, isAlive: alive([4242]), platform: 'linux' });
    assert.equal(d.ok, false);
    assert.match(
      d.ok ? '' : d.reason,
      /the e2e server runs on http:\/\/127\.0\.0\.1:3850, but E2E_BASE is http:\/\/127\.0\.0\.1:3847; export the same E2E_PORT/,
    );
  });

  it('refuses when the base file is missing or empty (a server started before server.base existed)', () => {
    for (const baseText of [null, '', ' \n']) {
      const d = decideE2eServer({ pidText: '4242', baseText, base, isAlive: alive([4242]), platform: 'linux' });
      assert.equal(d.ok, false);
      assert.match(d.ok ? '' : d.reason, /did not record the address it runs on \(server\.base\): restart it with server\.sh/);
    }
    // Without a baseText input at all, too.
    assert.equal(decideE2eServer({ pidText: '4242', base, isAlive: alive([4242]), platform: 'linux' }).ok, false);
  });

  it('on Windows checks the Windows pid Git Bash wrote, and refuses without it (never the MSYS pid)', () => {
    assert.deepEqual(decideE2eServer({ pidText: '12', winPidText: '9876\n', baseText: base, base, isAlive: alive([9876]), platform: 'win32' }), { ok: true, pid: 9876 });
    assert.deepEqual(decideE2eServer({ pidText: '12', winPidText: '9876', baseText: base, base, isAlive: alive([12]), platform: 'linux' }), { ok: true, pid: 12 });
    for (const winPidText of [null, '', ' \n']) {
      const d = decideE2eServer({ pidText: '12', winPidText, baseText: base, base, isAlive: alive([12]), platform: 'win32' });
      assert.equal(d.ok, false);
      assert.match(d.ok ? '' : d.reason, /run server\.sh from Git Bash so it records server\.winpid/);
    }
  });

  it('processIsAlive: this process runs; a pid that cannot exist does not', () => {
    assert.equal(processIsAlive(process.pid), true);
    assert.equal(processIsAlive(2 ** 22 + 12345), false);
  });
});
