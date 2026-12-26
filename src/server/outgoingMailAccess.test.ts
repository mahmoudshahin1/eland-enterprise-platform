import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { mayUseOutgoingMail, notificationRouter } from './notificationRoutes';

describe('The outgoing mail is not readable by whoever asks', () => {
  let server: http.Server;
  let base = '';
  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/notifications', notificationRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/notifications`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  for (const [method, path] of [['GET', '/emails'], ['POST', '/emails/drain'], ['POST', '/emails/any/retry']] as const) {
    it(`${method} ${path} without a session is 401`, async () => {
      const res = await fetch(`${base}${path}`, { method });
      assert.equal(res.status, 401);
      assert.deepEqual(Object.keys(await res.json()).sort(), ['code', 'error']);
    });
  }

  it('only the administrator may use it', () => {
    assert.equal(mayUseOutgoingMail({}), false);
    assert.equal(mayUseOutgoingMail({ id: 'c', userType: 'customer', roles: ['CUSTOMER_USER'] }), false);
    for (const role of ['SALES_MANAGER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_MANAGER', 'FINANCE_MANAGER', 'AUDITOR']) assert.equal(mayUseOutgoingMail({ id: 'u', userType: 'internal', roles: [role] }), false, role);
    assert.equal(mayUseOutgoingMail({ id: 'u', userType: 'internal', roles: ['SYSTEM_ADMINISTRATOR'] }), true);
    assert.equal(mayUseOutgoingMail({ id: 'u', userType: 'internal', role: 'System Administrator' }), true);
  });
});
