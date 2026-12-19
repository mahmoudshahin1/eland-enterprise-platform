import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decideE2eServer, processIsAlive } from '../docs/handoff/e2e/e2eEnv.mjs';

// run.mjs drives only the server server.sh started: its pid file must exist and the process must be running.
describe('decideE2eServer (e2e run.mjs refuses without the server server.sh started)', () => {
  const alive = (pids: number[]) => (pid: number) => pids.includes(pid);

  it('refuses when there is no pid file', () => {
    const d = decideE2eServer({ pidText: null, isAlive: alive([1]), pidFile: '/w/server.pid', platform: 'linux' });
    assert.equal(d.ok, false);
    assert.match(d.ok ? '' : d.reason, /no \/w\/server\.pid: start the e2e server with server\.sh first/);
  });

  it('refuses when the pid file holds no pid', () => {
    const d = decideE2eServer({ pidText: ' \n', isAlive: alive([1]), platform: 'linux' });
    assert.equal(d.ok, false);
    assert.match(d.ok ? '' : d.reason, /holds no pid/);
  });

  it('refuses when the started server is no longer running', () => {
    const d = decideE2eServer({ pidText: '4242\n', isAlive: alive([1]), platform: 'linux' });
    assert.equal(d.ok, false);
    assert.match(d.ok ? '' : d.reason, /pid 4242\) is not running/);
  });

  it('passes when the started server runs', () => {
    assert.deepEqual(decideE2eServer({ pidText: '4242\n', isAlive: alive([4242]), platform: 'linux' }), { ok: true, pid: 4242 });
  });

  it('on Windows checks the Windows pid Git Bash wrote, and falls back to server.pid without it', () => {
    assert.deepEqual(decideE2eServer({ pidText: '12', winPidText: '9876\n', isAlive: alive([9876]), platform: 'win32' }), { ok: true, pid: 9876 });
    assert.deepEqual(decideE2eServer({ pidText: '12', winPidText: '9876', isAlive: alive([12]), platform: 'linux' }), { ok: true, pid: 12 });
    assert.deepEqual(decideE2eServer({ pidText: '12', winPidText: null, isAlive: alive([12]), platform: 'win32' }), { ok: true, pid: 12 });
  });

  it('processIsAlive: this process runs; a pid that cannot exist does not', () => {
    assert.equal(processIsAlive(process.pid), true);
    assert.equal(processIsAlive(2 ** 22 + 12345), false);
  });
});
