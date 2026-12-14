import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { signTestToken, type RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { mapErrorToHttp, sendHttpError } from './httpErrorMapper';
import { customCableRouter } from './customCableRequestRoutes';
import { masterDataRouter } from './masterDataRoutes';

async function withServer(
  mountPath: string,
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use(mountPath, router);
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

function makeToken(actor: RequestActor) {
  return signTestToken(actor);
}

describe('Phase 2 httpErrorMapper (PLAN.md Section 6A)', () => {
  it('maps every semantic domain/workflow error code to its canonical HTTP status and JSON code', () => {
    assert.equal(mapErrorToHttp(issue('UNAUTHORIZED', 'Sign in')).status, 401);
    assert.equal(mapErrorToHttp(issue('UNAUTHORIZED', 'Sign in')).body.code, 'UNAUTHORIZED');

    assert.equal(mapErrorToHttp(issue('FORBIDDEN', 'Denied')).status, 403);
    assert.equal(mapErrorToHttp(issue('FORBIDDEN', 'Denied')).body.code, 'FORBIDDEN');

    const notHolder = mapErrorToHttp({ code: 'NOT_HOLDER', message: 'Not holder' });
    assert.equal(notHolder.status, 403);
    assert.equal(notHolder.body.code, 'FORBIDDEN');
    assert.equal(notHolder.body.details?.code, 'NOT_HOLDER');

    const notInTeam = mapErrorToHttp({ code: 'NOT_IN_TEAM', message: 'Outside team' });
    assert.equal(notInTeam.status, 403);
    assert.equal(notInTeam.body.code, 'FORBIDDEN');
    assert.equal(notInTeam.body.details?.code, 'NOT_IN_TEAM');

    assert.equal(mapErrorToHttp(issue('NOT_FOUND', 'Missing')).status, 404);
    assert.equal(mapErrorToHttp(issue('NOT_FOUND', 'Missing')).body.code, 'NOT_FOUND');

    assert.equal(mapErrorToHttp(issue('CONFLICT', 'Dup')).status, 409);
    assert.equal(mapErrorToHttp(issue('CONFLICT', 'Dup')).body.code, 'CONFLICT');

    const invalidState = mapErrorToHttp({ code: 'INVALID_STATE', message: 'Wrong state' });
    assert.equal(invalidState.status, 409);
    assert.equal(invalidState.body.code, 'CONFLICT');
    assert.equal(invalidState.body.details?.code, 'INVALID_STATE');

    for (const c422 of [
      'VALIDATION_FAILED',
      'REASON_REQUIRED',
      'ASSIGNEE_REQUIRED',
      'DATA_REQUIRED',
      'BUSINESS_RULE_REQUIRED',
      'CONFIGURATION_REQUIRED',
      'INVALID_CONFIGURATION',
      'PRICE_NOT_CONFIGURED',
      'TECHNICALLY_VALID_NOT_MASTER',
    ] as const) {
      const mapped = mapErrorToHttp({ code: c422, message: `Invalid: ${c422}` });
      assert.equal(mapped.status, 422);
      assert.equal(mapped.body.code, 'UNPROCESSABLE_ENTITY');
      assert.equal(mapped.body.details?.code, c422);
    }

    const dbErr = mapErrorToHttp({ code: 'DB_UNAVAILABLE', message: 'DB down' });
    assert.equal(dbErr.status, 503);
    assert.equal(dbErr.body.code, 'DB_UNAVAILABLE');
  });

  it('asserts BOTH res.status AND body.code on sendHttpError Express middleware (incl. NOT_HOLDER -> 403)', async () => {
    const r = express.Router();
    r.post('/not-holder', (_req, res) =>
      sendHttpError(res, { code: 'NOT_HOLDER', message: 'Not holder' }, { authenticated: true })
    );
    r.post('/not-in-team', (_req, res) =>
      sendHttpError(res, { code: 'NOT_IN_TEAM', message: 'Not in team' }, { authenticated: true })
    );
    r.post('/conflict', (_req, res) =>
      sendHttpError(res, { code: 'INVALID_STATE', message: 'Wrong state' }, { authenticated: true })
    );
    await withServer('/api/test-errors', r, async (base) => {
      const nh = await fetch(`${base}/api/test-errors/not-holder`, { method: 'POST' });
      const nhBody = await nh.json();
      assert.equal(nh.status, 403);
      assert.equal(nhBody.code, 'FORBIDDEN');
      assert.equal(nhBody.details?.code, 'NOT_HOLDER');

      const nt = await fetch(`${base}/api/test-errors/not-in-team`, { method: 'POST' });
      const ntBody = await nt.json();
      assert.equal(nt.status, 403);
      assert.equal(ntBody.code, 'FORBIDDEN');
      assert.equal(ntBody.details?.code, 'NOT_IN_TEAM');

      const cf = await fetch(`${base}/api/test-errors/conflict`, { method: 'POST' });
      const cfBody = await cf.json();
      assert.equal(cf.status, 409);
      assert.equal(cfBody.code, 'CONFLICT');
    });
  });

  it('asserts BOTH res.status AND body.code on Technical Office routes', async () => {
    const uniq = Date.now();
    const custToken = makeToken({
      id: `u-mapper-cust-${uniq}`,
      email: 'cust-mapper@test.local',
      name: 'Customer User',
      userType: 'customer',
      roles: ['CUSTOMER_USER'],
    });
    const internalToken = makeToken({
      id: `u-mapper-eng-${uniq}`,
      email: 'eng-mapper@test.local',
      name: 'Engineer User',
      userType: 'internal',
      roles: ['TECHNICAL_OFFICE_ENGINEER'],
    });

    await withServer('/api/custom-cable-requests', customCableRouter, async (base) => {
      const unauth = await fetch(`${base}/api/custom-cable-requests`);
      assert.equal(unauth.status, 401);
      assert.equal((await unauth.json()).code, 'UNAUTHORIZED');

      const custQueue = await fetch(`${base}/api/custom-cable-requests`, {
        headers: { Authorization: `Bearer ${custToken}` },
      });
      assert.equal(custQueue.status, 403);
      assert.equal((await custQueue.json()).code, 'FORBIDDEN');

      const staffCancel = await fetch(`${base}/api/custom-cable-requests/req-1/customer_cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${internalToken}`, 'Content-Type': 'application/json' },
      });
      assert.equal(staffCancel.status, 403);
      assert.equal((await staffCancel.json()).code, 'FORBIDDEN');

      const badAction = await fetch(`${base}/api/custom-cable-requests/req-1/does_not_exist`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${internalToken}`, 'Content-Type': 'application/json' },
      });
      assert.equal(badAction.status, 404);
      assert.equal((await badAction.json()).code, 'NOT_FOUND');
    });
  });

  it('asserts BOTH res.status AND body.code on touched Master Data governance routes', async () => {
    const uniq = Date.now();
    const custToken = makeToken({
      id: `u-gov-cust-${uniq}`,
      email: 'cust-gov@test.local',
      name: 'Customer User',
      userType: 'customer',
      roles: ['CUSTOMER_USER'],
    });
    const engToken = makeToken({
      id: `u-gov-eng-${uniq}`,
      email: 'eng-gov@test.local',
      name: 'Engineer User',
      userType: 'internal',
      roles: ['TECHNICAL_OFFICE_ENGINEER'],
    });
    const mgrToken = makeToken({
      id: `u-gov-mgr-${uniq}`,
      email: 'mgr-gov@test.local',
      name: 'Manager User',
      userType: 'internal',
      roles: ['TECHNICAL_OFFICE_MANAGER'],
    });

    await withServer('/api/master', masterDataRouter, async (base) => {
      const unauthList = await fetch(`${base}/api/master/engineering-mappings`);
      assert.equal(unauthList.status, 401);
      assert.equal((await unauthList.json()).code, 'UNAUTHORIZED');

      const custEdit = await fetch(`${base}/api/master/engineering-mappings/10009559`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${custToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(custEdit.status, 403);
      assert.equal((await custEdit.json()).code, 'FORBIDDEN');

      const engApprove = await fetch(`${base}/api/master/engineering-mappings/10009559/actions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${engToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE' }),
      });
      assert.equal(engApprove.status, 403);
      assert.equal((await engApprove.json()).code, 'FORBIDDEN');

      const invalidMapAction = await fetch(`${base}/api/master/engineering-mappings/10009559/actions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BOGUS' }),
      });
      assert.equal(invalidMapAction.status, 422);
      assert.equal((await invalidMapAction.json()).code, 'UNPROCESSABLE_ENTITY');

      const custBom = await fetch(`${base}/api/master/bom-conflicts/c-1/actions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${custToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE' }),
      });
      assert.equal(custBom.status, 403);
      assert.equal((await custBom.json()).code, 'FORBIDDEN');

      const invalidBomAction = await fetch(`${base}/api/master/bom-conflicts/c-1/actions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'NOPE' }),
      });
      assert.equal(invalidBomAction.status, 422);
      assert.equal((await invalidBomAction.json()).code, 'UNPROCESSABLE_ENTITY');
    });
  });
});
