import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import http from 'node:http';
import { addressGroup, applySecurityHeaders, createRequestRateLimit, isLoginRateLimitEnabled, loginRateLimit, resetLoginRateLimitForTests, trustedProxyHops } from './httpSecurity';

function listen(app: express.Express): Promise<{ server: http.Server; base: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

describe('HTTP security headers and login rate limit', () => {
  it('sets nosniff and DENY frame headers', async () => {
    const app = express();
    app.use(applySecurityHeaders);
    app.get('/ping', (_req, res) => res.json({ ok: true }));
    const { server, base } = await listen(app);
    try {
      const res = await fetch(`${base}/ping`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('rate-limits login when LOGIN_RATE_LIMIT=true', async () => {
    process.env.LOGIN_RATE_LIMIT = 'true';
    process.env.LOGIN_RATE_MAX = '2';
    process.env.LOGIN_RATE_WINDOW_MS = '60000';
    resetLoginRateLimitForTests();
    assert.equal(isLoginRateLimitEnabled(), true);
    const app = express();
    app.use(express.json());
    app.post('/login', loginRateLimit, (_req, res) => res.json({ ok: true }));
    const { server, base } = await listen(app);
    try {
      const post = () =>
        fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal((await post()).status, 200);
      assert.equal((await post()).status, 200);
      assert.equal((await post()).status, 429);
    } finally {
      delete process.env.LOGIN_RATE_LIMIT;
      delete process.env.LOGIN_RATE_MAX;
      resetLoginRateLimitForTests();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  /** Runs `work` against an app with these settings, and puts the settings back. */
  async function served(env: Record<string, string>, build: (app: express.Express) => void, work: (base: string) => Promise<void>) {
    const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    resetLoginRateLimitForTests();
    const app = express();
    app.use(express.json());
    build(app);
    const { server, base } = await listen(app);
    try {
      await work(base);
    } finally {
      for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
      resetLoginRateLimitForTests();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  }

  it('one person guessing does not shut the sign-in of the rest of the office, and names do not multiply the tries', async () => {
    const login = (base: string, email: string) => fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) }).then((r) => r.status);
    await served({ LOGIN_RATE_LIMIT: 'true', LOGIN_RATE_MAX: '2' }, (app) => app.post('/login', loginRateLimit, (_req, res) => res.json({ ok: true })), async (base) => {
      assert.deepEqual([await login(base, 'a@x'), await login(base, 'A@x '), await login(base, 'a@x')], [200, 200, 429]);
      assert.equal(await login(base, 'b@x'), 200);
      // Another spelling of the page is the same page.
      assert.equal(await fetch(`${base}/LOGIN/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@x' }) }).then((r) => r.status), 429);
      // Ten times the limit of one person is the limit of the address.
      const others = [];
      for (let i = 0; i < 17; i += 1) others.push(await login(base, `c${i}@x`));
      assert.equal(others.at(-1), 429);
    });
  });

  it('an office changing its passwords together is not refused: each session counts for itself', async () => {
    await served({ LOGIN_RATE_LIMIT: 'true', LOGIN_RATE_MAX: '2' }, (app) => app.post('/change-password', loginRateLimit, (_req, res) => res.json({ ok: true })), async (base) => {
      const change = (person: string) => fetch(`${base}/change-password`, { method: 'POST', headers: { authorization: `Bearer ${person}` } }).then((r) => r.status);
      for (let i = 0; i < 10; i += 1) assert.equal(await change(`person${i}`), 200);
      assert.deepEqual([await change('person1'), await change('person1')], [200, 429]);
    });
  });

  it('an address is counted once however it is written, and an IPv6 connection by its block', () => {
    assert.equal(addressGroup('::ffff:10.0.0.7'), '10.0.0.7');
    assert.equal(addressGroup('2001:db8:1:2:aaaa::1'), addressGroup('2001:0DB8:1:2:bbbb:0:0:9'));
    assert.notEqual(addressGroup('2001:db8:1:3::1'), addressGroup('2001:db8:1:2::1'));
    assert.equal(addressGroup('::1'), '0:0:0:0');
  });

  it('a person or an address asking without end is slowed down; the pages of the app are not counted', async () => {
    const env = { REQUEST_RATE_LIMIT: 'true', REQUEST_RATE_MAX: '3', REQUEST_RATE_MAX_SIGNED_OUT: '1' };
    const build = (app: express.Express) => {
      app.use(createRequestRateLimit((authorization) => authorization?.replace('Bearer ', '')));
      app.use((_req, res) => res.json({ ok: true }));
    };
    await served(env, build, async (base) => {
      const get = (path: string, person?: string) => fetch(base + path, { headers: person ? { authorization: `Bearer ${person}` } : {} }).then((r) => r.status);
      assert.deepEqual([await get('/api/a', 'mona'), await get('/api/b', 'mona'), await get('/api/c', 'mona'), await get('/api/d', 'mona')], [200, 200, 200, 429]);
      assert.equal(await get('/api/a', 'ali'), 200);
      assert.deepEqual([await get('/api/a'), await get('/API/a')], [200, 429]);
      assert.equal(await get('/assets/index.js'), 200);
    });
  });

  it('the address of a person is read from the proxies the server is told about, never from whatever a caller writes', () => {
    assert.equal(trustedProxyHops(undefined), false);
    assert.equal(trustedProxyHops('1'), 1);
    for (const value of ['true', '0', '-1', '99', 'x']) assert.equal(trustedProxyHops(value), false, value);
  });

  it('the built app may load only its own scripts', async () => {
    await served({ NODE_ENV: 'production' }, (app) => { app.use(applySecurityHeaders); app.get('/', (_req, res) => res.json({})); }, async (base) => {
      const policy = (await fetch(base)).headers.get('content-security-policy') ?? '';
      assert.match(policy, /script-src 'self';/);
      assert.match(policy, /frame-ancestors 'none'/);
      // A customer's logo may be on that company's own site.
      assert.match(policy, /img-src [^;]*https:/);
    });
  });
});
