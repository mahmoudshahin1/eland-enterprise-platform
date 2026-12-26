import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { isOpenPath } from '../domain/accessPolicy';
import { doorsOf, type Door } from '../testSupport/routeDoors';

/**
 * Nobody reads or writes anything without a session. The routes come from the running application itself, so a route added later is tried here
 * without anyone adding it to a list: it answers 401, or its path is named in OPEN_PATHS (src/domain/accessPolicy.ts) for a reason.
 */
describe('Every route of the server needs a session', () => {
  const previousVercel = process.env.VERCEL;
  let server: Server;
  let base = '';
  let doors: Door[] = [];

  before(async () => {
    process.env.VERCEL = '1';
    const { app } = await import('../../server');
    doors = doorsOf(app).map((d) => ({ ...d, path: d.path.replace(/:[A-Za-z]+/g, 'x') })).filter((d) => d.path.startsWith('/api/'));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
  });

  it('answers 401 on every one of them, but for the few that are open', async () => {
    assert.ok(doors.length > 800, `only ${doors.length} routes were found`);
    const open: string[] = [];
    const wrong: string[] = [];
    for (const { method, path } of doors) {
      if (isOpenPath(path.slice('/api'.length))) {
        open.push(`${method} ${path}`);
        continue;
      }
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: ['GET', 'HEAD'].includes(method) ? undefined : '{}' });
      await res.arrayBuffer();
      if (res.status !== 401) wrong.push(`${method} ${path} ${res.status}`);
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual([...new Set(open)].sort(), [
      'GET /api/auth/me', 'GET /api/health', 'GET /api/mail/bridge/next', 'GET /api/platform/health', 'POST /api/auth/change-password', 'POST /api/auth/forgot-password', 'POST /api/auth/login', 'POST /api/auth/logout',
      'POST /api/auth/refresh-token', 'POST /api/auth/register', 'POST /api/auth/reset-password', 'POST /api/mail/bridge/x/done', 'POST /api/mail/bridge/x/fail',
    ]);
  });

  it('a made-up or damaged token is no session, however the path is written', async () => {
    for (const path of ['/api/inquiries', '/API/Inquiries/', '/api//inquiries', '/api/notifications/emails/', '/api/notifications/%65mails', '/api/master/raw-materials?x=1']) {
      const res = await fetch(base + path, { headers: { authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1Iiwicm9sZXMiOlsiU1lTVEVNX0FETUlOSVNUUkFUT1IiXX0.' } });
      assert.ok(res.status === 401 || res.status === 404, `${path} ${res.status}`);
    }
  });
});
