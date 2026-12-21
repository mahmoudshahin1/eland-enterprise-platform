import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { checkDatabase, getPrisma } from './db';
import { identityAuthRouter } from './identityAuthRoutes';
import { adminIdentityRouter } from './adminIdentityRoutes';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { masterDataRouter } from './masterDataRoutes';
import { masterDataCutoverRouter } from './masterDataCutoverRoutes';
import { marketMetalImportRouter } from './marketMetalImportRoutes';
import { cableAuthorityRouter } from './cableAuthorityRoutes';
import { postAiAssistant, __setAiAssistantModelClientForTests } from './aiAssistantHandler';
import { seedDevelopmentUsers, isDevelopmentIdentitySeedAllowed, validateProductionAdminSeedPassword } from './identityService';
import { validateProductionJwtSecret } from './auth';
import { randomBytes } from 'node:crypto';
import { includeAdminResetTokenInResponse } from './identityAdminRepository';
import { hashPassword, hashOpaqueToken } from '../domain/passwordService';
import { SYSTEM_ADMIN_ROLE_CODE } from '../domain/permissionCatalog';
import { DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES } from './customerPortalPermissions';
import { randomTestPassword, seededPersonaCredentials } from './testCredentials';

const SEEDED = seededPersonaCredentials(['admin', 'sales']);
const PW_LOCKSESS = randomTestPassword('Locksess');
const PW_RESETONE = randomTestPassword('Resetone');
const PW_RESETTWO = randomTestPassword('ResetTwo');
const PW_RESETTHREE = randomTestPassword('ResetThree');
const PW_CUSTISO = randomTestPassword('CustIso');

dotenv.config();

function listen(app: express.Express): Promise<{ server: http.Server; base: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function json(base: string, path: string, init?: RequestInit) {
  const res = await fetch(`${base}${path}`, init);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

describe('Increment 12 B1 — Hardening gate', { skip: SEEDED.skip }, () => {
  let base = '';
  let server: http.Server;
  let adminToken = '';
  let adminRefresh = '';
  let adminId = '';
  const suffix = `h1-${Date.now()}`;
  const prevResetFlag = process.env.ADMIN_RESET_TOKEN_IN_RESPONSE;
  const prevAiFlag = process.env.ENABLE_AI_QUOTATION_ASSISTANT;

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    process.env.ADMIN_RESET_TOKEN_IN_RESPONSE = 'true';
    process.env.ENABLE_AI_QUOTATION_ASSISTANT = 'true';
    await seedDevelopmentUsers();
    const { resetSeedUserLoginState } = await import('./testNumberSequenceIsolation');
    const prisma = getPrisma();
    if (prisma) await resetSeedUserLoginState(prisma, ['admin@energya.com', 'sales@energya.com']);
    const app = express();
    app.use(express.json());
    app.use('/api/auth', identityAuthRouter);
    app.use('/api/admin', adminIdentityRouter);
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/quotations', quotationsRouter);
    app.use('/api/master', masterDataRouter);
    app.use('/api/master', masterDataCutoverRouter);
    app.use('/api/master', marketMetalImportRouter);
    app.use('/api/cables', cableAuthorityRouter);
    app.post('/api/ai/assistant', postAiAssistant);
    const listening = await listen(app);
    server = listening.server;
    base = listening.base;
    const login = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@energya.com', password: SEEDED.password('admin') }),
    });
    assert.equal(login.status, 200, login.body.error);
    adminToken = login.body.accessToken;
    adminRefresh = login.body.refreshToken;
    adminId = login.body.user.id;
  });

  after(async () => {
    if (prevResetFlag === undefined) delete process.env.ADMIN_RESET_TOKEN_IN_RESPONSE;
    else process.env.ADMIN_RESET_TOKEN_IN_RESPONSE = prevResetFlag;
    if (prevAiFlag === undefined) delete process.env.ENABLE_AI_QUOTATION_ASSISTANT;
    else process.env.ENABLE_AI_QUOTATION_ASSISTANT = prevAiFlag;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it('revoked refresh token cannot mint a new access token', async () => {
    const login = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sales@energya.com', password: SEEDED.password('sales') }),
    });
    const refresh = login.body.refreshToken;
    const logout = await json(base, '/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    assert.equal(logout.status, 200);
    const again = await json(base, '/api/auth/refresh-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    assert.equal(again.status, 401);
  });

  it('rotated refresh token cannot be reused', async () => {
    const login = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sales@energya.com', password: SEEDED.password('sales') }),
    });
    const first = login.body.refreshToken;
    const rotated = await json(base, '/api/auth/refresh-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: first }),
    });
    assert.equal(rotated.status, 200);
    const reuse = await json(base, '/api/auth/refresh-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: first }),
    });
    assert.equal(reuse.status, 401);
  });

  it('locking a user revokes refresh and blocks authorization', async () => {
    const email = `lock-sess-${suffix}@energya.test`;
    const created = await json(base, '/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fullName: 'Lock Session',
        email,
        username: email,
        password: PW_LOCKSESS,
        roleCodes: ['REPORT_VIEWER'],
      }),
    });
    const login = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PW_LOCKSESS }),
    });
    assert.equal(login.status, 200);
    await json(base, `/api/admin/users/${created.body.user.id}/lock`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const refresh = await json(base, '/api/auth/refresh-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: login.body.refreshToken }),
    });
    assert.equal(refresh.status, 401);
    const me = await json(base, '/api/auth/me', {
      headers: { Authorization: `Bearer ${login.body.accessToken}` },
    });
    assert.equal(me.status, 401);
    const relogin = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PW_LOCKSESS }),
    });
    assert.equal(relogin.status, 401);
  });

  it('password reset ticket is hashed, single-use, and expires after use', async () => {
    const email = `reset-${suffix}@energya.test`;
    const created = await json(base, '/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fullName: 'Reset User',
        email,
        username: email,
        password: PW_RESETONE,
        roleCodes: ['REPORT_VIEWER'],
      }),
    });
    const issued = await json(base, `/api/admin/users/${created.body.user.id}/reset-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(issued.status, 200);
    assert.ok(issued.body.resetToken);
    assert.equal(JSON.stringify(issued.body).toLowerCase().includes('password'), false);
    const prisma = getPrisma()!;
    const tickets = await prisma.passwordResetTicket.findMany({ where: { userId: created.body.user.id } });
    assert.ok(tickets.some((t) => t.tokenHash === hashOpaqueToken(issued.body.resetToken)));
    assert.ok(tickets.every((t) => t.tokenHash !== issued.body.resetToken));
    const consume = await json(base, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: issued.body.resetToken, newPassword: PW_RESETTWO }),
    });
    assert.equal(consume.status, 200);
    const reuse = await json(base, '/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: issued.body.resetToken, newPassword: PW_RESETTHREE }),
    });
    assert.equal(reuse.status, 400);
    const loginNew = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PW_RESETTWO }),
    });
    assert.equal(loginNew.status, 200);
  });

  it('forgot-password does not reveal whether an email exists', async () => {
    const a = await json(base, '/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@energya.com' }),
    });
    const b = await json(base, '/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `missing-${suffix}@nope.test` }),
    });
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(a.body.message, b.body.message);
    assert.equal(a.body.resetToken, undefined);
    assert.equal(b.body.resetToken, undefined);
  });

  it('user cannot grant themselves a role or permissions on their own role', async () => {
    const selfRole = await json(base, `/api/admin/users/${adminId}/roles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ roleCode: 'AUDITOR' }),
    });
    assert.equal(selfRole.status, 403);
    const roles = await json(base, '/api/admin/roles', { headers: { Authorization: `Bearer ${adminToken}` } });
    const mine = (roles.body.roles || []).find((r: any) => r.code === SYSTEM_ADMIN_ROLE_CODE);
    assert.ok(mine);
    const perms = await json(base, `/api/admin/roles/${mine.id}/permissions`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ permissions: [{ module: 'REPORT', resource: 'REPORT', action: 'VIEW' }] }),
    });
    assert.equal(perms.status, 403);
  });

  it('non-admin cannot modify another user or grant SYSTEM_ADMINISTRATOR', async () => {
    const sales = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sales@energya.com', password: SEEDED.password('sales') }),
    });
    const patch = await json(base, `/api/admin/users/${adminId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sales.body.accessToken}` },
      body: JSON.stringify({ fullName: 'Hijacked' }),
    });
    assert.equal(patch.status, 403);
    const grant = await json(base, `/api/admin/users/${sales.body.user.id}/roles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sales.body.accessToken}` },
      body: JSON.stringify({ roleCode: SYSTEM_ADMIN_ROLE_CODE }),
    });
    assert.equal(grant.status, 403);
  });

  it('admin APIs return 401 unauthenticated and 403 unauthorized', async () => {
    const paths = ['/api/admin/users', '/api/admin/roles', '/api/admin/permissions', '/api/admin/security'];
    for (const path of paths) {
      const unauth = await json(base, path);
      assert.equal(unauth.status, 401, path);
    }
    const sales = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sales@energya.com', password: SEEDED.password('sales') }),
    });
    for (const path of paths) {
      const forbidden = await json(base, path, { headers: { Authorization: `Bearer ${sales.body.accessToken}` } });
      assert.equal(forbidden.status, 403, path);
    }
  });

  it('customer A cannot read or steal customer B inquiry or quotation via URL, query, or body', async () => {
    const prisma = getPrisma()!;
    const role = await prisma.role.findUnique({ where: { code: 'CUSTOMER_USER' } });
    assert.ok(role);
    const pass = await hashPassword(PW_CUSTISO);
    const a = await prisma.userAccount.create({
      data: {
        email: `cust-a-${suffix}@iso.test`,
        username: `cust-a-${suffix}`,
        fullName: 'Customer A',
        passwordHash: pass,
        userType: 'customer',
        customerId: `iso-a-${suffix}`,
      },
    });
    const b = await prisma.userAccount.create({
      data: {
        email: `cust-b-${suffix}@iso.test`,
        username: `cust-b-${suffix}`,
        fullName: 'Customer B',
        passwordHash: pass,
        userType: 'customer',
        customerId: `iso-b-${suffix}`,
      },
    });
    await prisma.userRole.createMany({
      data: [
        { userId: a.id, roleId: role.id },
        { userId: b.id, roleId: role.id },
      ],
    });
    const custA = await prisma.customer.create({ data: { code: `ISOA-${suffix}`, name: 'Iso A' } });
    const custB = await prisma.customer.create({ data: { code: `ISOB-${suffix}`, name: 'Iso B' } });
    await prisma.customerUser.createMany({
      data: [
        { customerId: custA.id, userAccountId: a.id, status: 'ACTIVE' },
        { customerId: custB.id, userAccountId: b.id, status: 'ACTIVE' },
      ],
    });
    const portalLinks = await prisma.customerUser.findMany({
      where: { userAccountId: { in: [a.id, b.id] }, status: 'ACTIVE' },
      select: { id: true },
    });
    await prisma.customerUserPermission.createMany({
      data: portalLinks.flatMap((link) =>
        DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES.map((permissionCode) => ({
          customerUserId: link.id,
          permissionCode,
          active: true,
          createdBy: 'increment12b1-test',
        }))
      ),
    });
    const loginA = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: a.email, password: PW_CUSTISO }),
    });
    const loginB = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: b.email, password: PW_CUSTISO }),
    });
    assert.equal(loginA.status, 200, loginA.body.error);
    assert.equal(loginB.status, 200, loginB.body.error);
    const created = await json(base, '/api/inquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginA.body.accessToken}` },
      body: JSON.stringify({ customerId: b.id, customerName: 'Stolen', projectName: 'Iso' }),
    });
    assert.equal(created.status, 201, created.body.error);
    assert.equal(created.body.inquiry.customerMasterId, custA.id);
    assert.notEqual(created.body.inquiry.customerMasterId, custB.id);
    assert.equal(created.body.inquiry.customerName, 'Iso A');
    assert.notEqual(created.body.inquiry.customerName, 'Stolen');
    const stealGet = await json(base, `/api/inquiries/${created.body.inquiry.id}`, {
      headers: { Authorization: `Bearer ${loginB.body.accessToken}` },
    });
    assert.equal(stealGet.status, 403);
    const stealList = await json(base, `/api/inquiries?customerId=${encodeURIComponent(a.id)}`, {
      headers: { Authorization: `Bearer ${loginB.body.accessToken}` },
    });
    assert.equal(stealList.status, 200, JSON.stringify(stealList.body));
    const ids = (stealList.body.inquiries || []).map((i: any) => i.id);
    assert.equal(ids.includes(created.body.inquiry.id), false);
    const stealLine = await json(base, `/api/inquiries/${created.body.inquiry.id}/lines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginB.body.accessToken}` },
      body: JSON.stringify({ cableDescription: 'x', requestedQuantity: 1 }),
    });
    assert.equal(stealLine.status, 403);
  });

  it('B1 security audit events never contain passwords, JWTs, or reset tokens', async () => {
    const prisma = getPrisma()!;
    const events = await prisma.auditEvent.findMany({
      where: {
        action: { in: ['LOGIN_SUCCESS', 'LOGIN_FAILURE', 'RESET_PASSWORD', 'LOCK_USER', 'LOGOUT', 'CREATE_USER'] },
      },
      take: 80,
      orderBy: { at: 'desc' },
    });
    const dumped = JSON.stringify(events).toLowerCase();
    assert.equal(dumped.includes('passwordhash'), false);
    // The passwords this suite signs in and resets with must be absent from the dump (compared in lower case, as it is).
    for (const used of [SEEDED.password('admin'), PW_RESETONE, PW_RESETTWO, PW_RESETTHREE, PW_LOCKSESS]) {
      assert.equal(dumped.includes(used.toLowerCase()), false);
    }
    assert.equal(/"eyj[a-z0-9_-]+\.[a-z0-9_-]+/i.test(dumped), false);
  });

  it('AuditEvent has no update or delete admin API', async () => {
    const prisma = getPrisma()!;
    const event = await prisma.auditEvent.findFirst({ orderBy: { at: 'desc' } });
    assert.ok(event);
    const del = await json(base, `/api/admin/audit/${event.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.notEqual(del.status, 200);
    const patch = await json(base, `/api/admin/audit/${event.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'TAMPER' }),
    });
    assert.notEqual(patch.status, 200);
    const still = await prisma.auditEvent.findUnique({ where: { id: event.id } });
    assert.equal(still?.action, event.action);
  });

  it('GET /api/master/cables requires JWT', async () => {
    const unauth = await json(base, '/api/master/cables?page=1&pageSize=1');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.body.code, 'UNAUTHORIZED');
    const authed = await json(base, '/api/master/cables?page=1&pageSize=1', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(authed.status, 200, authed.body.error);
    assert.ok(Array.isArray(authed.body.cables));
  });

  it('GET /api/cables/search requires JWT', async () => {
    const unauth = await json(base, '/api/cables/search?q=10009487');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.body.code, 'UNAUTHORIZED');
  });

  it('POST /api/ai/assistant requires JWT before Gemini', async () => {
    const unauth = await json(base, '/api/ai/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'recommend a cable' }),
    });
    assert.equal(unauth.status, 401);
    assert.equal(unauth.body.code, 'UNAUTHORIZED');
    const missingPrompt = await json(base, '/api/ai/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(missingPrompt.status, 400);
  });

  it('POST /api/ai/assistant is 404 when ENABLE_AI_QUOTATION_ASSISTANT is not enabled, and never calls the model', async () => {
    const prev = process.env.ENABLE_AI_QUOTATION_ASSISTANT;
    delete process.env.ENABLE_AI_QUOTATION_ASSISTANT;
    let calls = 0;
    __setAiAssistantModelClientForTests({ models: { generateContent: async () => { calls += 1; return { text: 'unused' }; } } });
    try {
      const res = await json(base, '/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ prompt: 'recommend a cable' }),
      });
      assert.equal(res.status, 404);
      assert.equal(calls, 0, 'the flag check must refuse before the model client is ever reached');
    } finally {
      __setAiAssistantModelClientForTests(null);
      if (prev === undefined) delete process.env.ENABLE_AI_QUOTATION_ASSISTANT;
      else process.env.ENABLE_AI_QUOTATION_ASSISTANT = prev;
    }
  });

  it('POST /api/ai/assistant: with the flag on, an internal user gets a reply and the free-form context is never sent to the model', async () => {
    let calls = 0;
    let sentContents = '';
    __setAiAssistantModelClientForTests({
      models: {
        generateContent: async (args: unknown) => {
          calls += 1;
          sentContents = JSON.stringify(args);
          return { text: 'Use MV-33KV-CU-3C-240-XLPE-PVC-SWA-PVC.' };
        },
      },
    });
    try {
      const res = await json(base, '/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ prompt: 'recommend a cable', context: 'SECRET-INTERNAL-MARGIN-DATA' }),
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.ok(res.body.reply);
      assert.equal(calls, 1);
      assert.ok(!sentContents.includes('SECRET-INTERNAL-MARGIN-DATA'), 'the context field must never reach the model');
    } finally {
      __setAiAssistantModelClientForTests(null);
    }
  });

  it('POST /api/ai/assistant refuses customer users even when enabled', async () => {
    const prisma = getPrisma()!;
    const role = await prisma.role.findUnique({ where: { code: 'CUSTOMER_USER' } });
    assert.ok(role);
    const pass = await hashPassword(PW_CUSTISO);
    const custUser = await prisma.userAccount.create({
      data: {
        email: `cust-ai-${suffix}@iso.test`,
        username: `cust-ai-${suffix}`,
        fullName: 'Customer AI',
        passwordHash: pass,
        userType: 'customer',
        customerId: `iso-ai-${suffix}`,
      },
    });
    await prisma.userRole.create({ data: { userId: custUser.id, roleId: role.id } });
    const loginCust = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: custUser.email, password: PW_CUSTISO }),
    });
    assert.equal(loginCust.status, 200, loginCust.body.error);
    const res = await json(base, '/api/ai/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginCust.body.accessToken}` },
      body: JSON.stringify({ prompt: 'recommend a cable' }),
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'UNAUTHORIZED');
  });
});

describe('D11: customer master-data allowlist replaces the blanket customer bypass', { skip: SEEDED.skip }, () => {
  let base = '';
  let server: http.Server;
  let adminToken = '';
  let customerToken = '';
  let globalMaterialNumber = '';
  let otherCustomerMaterialNumber = '';
  let otherCustomerAttachmentId = '';
  const suffix = `d11-${Date.now()}`;
  const pwCust = randomTestPassword('D11Cust');

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    await seedDevelopmentUsers();
    const prisma = getPrisma()!;

    const cable = await prisma.cableMaster.create({
      data: {
        materialNumber: `D11-${suffix}`,
        itemCode: `D11-ITEM-${suffix}`,
        customerCode: 'GLOBAL',
        description: 'D11 allowlist test cable',
        diameter: 10,
        weight: 100,
        // visibilityScope left at its default (GLOBAL): visible to every customer catalog.
      },
    });
    globalMaterialNumber = cable.materialNumber;

    // A drum priced for internal costing (CostSheet's OneFlow drum plan price) — the catalog read must never
    // include it, for staff or a customer alike (drumFromRow never maps it onto DrumMasterRecord).
    await prisma.drumMaster.create({
      data: {
        drumCode: `D11-DRUM-${suffix}`,
        flange: 1000,
        barrel: 500,
        innerWidth: 400,
        outerWidth: 600,
        capacity: 2000,
        unitPrice: 1234.56,
        priceCurrency: 'USD',
      },
    });

    // A second cable scoped to a different customer, with its own attachment — proves the D11 allowlist and the
    // pre-existing per-customer catalog scope compose: an allowlisted route still 404s a cable this customer cannot see.
    const otherCustomer = await prisma.customer.create({ data: { code: `D11-OTHER-${suffix}`, name: 'D11 Other Customer', status: 'ACTIVE' } });
    const otherCable = await prisma.cableMaster.create({
      data: {
        materialNumber: `D11-OTHER-${suffix}`,
        itemCode: `D11-OTHER-ITEM-${suffix}`,
        customerCode: otherCustomer.code,
        description: 'D11 other-customer cable',
        diameter: 10,
        weight: 100,
        visibilityScope: 'CUSTOMER_ONLY',
        ownerCustomerId: otherCustomer.id,
      },
    });
    otherCustomerMaterialNumber = otherCable.materialNumber;
    const otherAttachment = await prisma.cableMasterAttachment.create({
      data: {
        materialNumber: otherCable.materialNumber,
        kind: 'DATASHEET',
        fileName: 'other-customer.pdf',
        mimeType: 'application/pdf',
        byteSize: 3,
        content: Buffer.from('pdf'),
      },
    });
    otherCustomerAttachmentId = otherAttachment.id;

    const role = await prisma.role.findUnique({ where: { code: 'CUSTOMER_USER' } });
    assert.ok(role);
    const custUser = await prisma.userAccount.create({
      data: {
        email: `cust-${suffix}@d11.test`,
        username: `cust-${suffix}`,
        fullName: 'D11 Customer',
        passwordHash: await hashPassword(pwCust),
        userType: 'customer',
        customerId: `d11-cust-${suffix}`,
        // No customerUsers link to otherCustomer: this actor's customerMasterIds stays empty, so the CUSTOMER_ONLY
        // cable above is out of scope for it regardless of the D11 allowlist.
      },
    });
    await prisma.userRole.create({ data: { userId: custUser.id, roleId: role.id } });

    const app = express();
    app.use(express.json());
    app.use('/api/auth', identityAuthRouter);
    app.use('/api/master', masterDataRouter);
    app.use('/api/master', masterDataCutoverRouter);
    app.use('/api/master', marketMetalImportRouter);
    const listening = await listen(app);
    server = listening.server;
    base = listening.base;

    const adminLogin = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@energya.com', password: SEEDED.password('admin') }),
    });
    assert.equal(adminLogin.status, 200, adminLogin.body.error);
    adminToken = adminLogin.body.accessToken;

    const custLogin = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: custUser.email, password: pwCust }),
    });
    assert.equal(custLogin.status, 200, custLogin.body.error);
    customerToken = custLogin.body.accessToken;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it('customer is refused (403) on every master-data route not on the allowlist', async () => {
    const paths = [
      '/api/master/boms',
      '/api/master/raw-materials',
      '/api/master/raw-material-prices',
      '/api/master/raw-material-prices/DOES-NOT-EXIST',
      '/api/master/reference',
      '/api/master/readiness',
      '/api/master/bom-identical-pairs',
      '/api/master/costing-readiness',
      '/api/master/raw-material-price-readiness',
      '/api/master/keys',
      '/api/master/uniqueness',
      '/api/master/bom-duplicate-observations',
      '/api/master/imports',
      '/api/master/imports/DOES-NOT-EXIST/report',
      '/api/master/quality',
      '/api/master/sot-status',
    ];
    for (const path of paths) {
      const res = await json(base, path, { headers: { Authorization: `Bearer ${customerToken}` } });
      assert.equal(res.status, 403, path);
      assert.equal(res.body.code, 'UNAUTHORIZED', path);
    }
  });

  // marketMetalImportRoutes.ts' own error mapping (handle()) answers every DomainError coded UNAUTHORIZED with 401,
  // not 403 — unlike the other master-data routers, which look at the message to tell "sign in" from "forbidden"
  // apart. Pre-existing and unrelated to D11 (assertCanViewMasterDataCatalog refuses the same way as everywhere
  // else); documented here as the status this signed-in, refused customer actually gets, not fixed in this round.
  it('customer is refused on the market-metal-import routes not on the allowlist (401, this router\'s own status mapping)', async () => {
    const paths = ['/api/master/market-metals/imports', '/api/master/market-metals/imports/does-not-exist', '/api/master/market-metals/imports/does-not-exist/image'];
    for (const path of paths) {
      const res = await json(base, path, { headers: { Authorization: `Bearer ${customerToken}` } });
      assert.equal(res.status, 401, path);
      assert.equal(res.body.code, 'UNAUTHORIZED', path);
    }
  });

  it('customer keeps allowlisted access: drums and cable read', async () => {
    const drums = await json(base, '/api/master/drums', { headers: { Authorization: `Bearer ${customerToken}` } });
    assert.equal(drums.status, 200, JSON.stringify(drums.body));
    const cable = await json(base, `/api/master/cables/${globalMaterialNumber}`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.equal(cable.status, 200, JSON.stringify(cable.body));
    const attachments = await json(base, `/api/master/cables/${globalMaterialNumber}/attachments`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.equal(attachments.status, 200, JSON.stringify(attachments.body));
  });

  it('the drum catalog read never includes a priced (unitPrice) field, for a customer or staff', async () => {
    for (const token of [customerToken, adminToken]) {
      const drums = await json(base, '/api/master/drums', { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(drums.status, 200, JSON.stringify(drums.body));
      assert.ok(Array.isArray(drums.body.drums) && drums.body.drums.length > 0);
      for (const drum of drums.body.drums) {
        assert.equal(Object.prototype.hasOwnProperty.call(drum, 'unitPrice'), false, JSON.stringify(drum));
        assert.equal(Object.prototype.hasOwnProperty.call(drum, 'priceCurrency'), false, JSON.stringify(drum));
      }
    }
  });

  it('a customer cannot reach another customer\'s cable or its attachment through the allowlisted routes', async () => {
    const cable = await json(base, `/api/master/cables/${otherCustomerMaterialNumber}`, { headers: { Authorization: `Bearer ${customerToken}` } });
    assert.equal(cable.status, 404, JSON.stringify(cable.body));
    const list = await json(base, `/api/master/cables/${otherCustomerMaterialNumber}/attachments`, { headers: { Authorization: `Bearer ${customerToken}` } });
    assert.equal(list.status, 404, JSON.stringify(list.body));
    const byId = await json(base, `/api/master/cables/${otherCustomerMaterialNumber}/attachments/${otherCustomerAttachmentId}`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.equal(byId.status, 404, JSON.stringify(byId.body));
  });

  it('GET cable attachments requires sign-in: anonymous is refused (401) on the list and by-id routes', async () => {
    const list = await json(base, `/api/master/cables/${globalMaterialNumber}/attachments`);
    assert.equal(list.status, 401);
    const byId = await json(base, `/api/master/cables/${globalMaterialNumber}/attachments/does-not-exist`);
    assert.equal(byId.status, 401);
  });

  it('internal (non-customer) access to the non-allowlisted routes is unaffected', async () => {
    const res = await json(base, '/api/master/boms', { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });
});

describe('Production identity seed and reset-token guards', () => {
  it('demo-style identity seed cannot run in production even with ALLOW_DEV_IDENTITY_SEED', () => {
    assert.equal(isDevelopmentIdentitySeedAllowed('development', 'true'), true);
    assert.equal(isDevelopmentIdentitySeedAllowed('production', 'true'), false);
    assert.equal(isDevelopmentIdentitySeedAllowed('production', undefined), false);
  });

  it('ADMIN_RESET_TOKEN_IN_RESPONSE cannot take effect in production', () => {
    assert.equal(includeAdminResetTokenInResponse('development', 'true'), true);
    assert.equal(includeAdminResetTokenInResponse('production', 'true'), false);
    assert.equal(includeAdminResetTokenInResponse('production', 'false'), false);
  });

  it('validateProductionAdminSeedPassword enforces explicit non-default password', () => {
    assert.throws(() => validateProductionAdminSeedPassword(undefined), /must be explicitly configured/);
    assert.throws(() => validateProductionAdminSeedPassword(''), /must be explicitly configured/);
    assert.throws(() => validateProductionAdminSeedPassword('   '), /must be explicitly configured/);
    // A weak Word + year shape (the shape of the retired defaults) is refused; the sample is built at run time.
    const wordYear = `${randomBytes(4).toString('hex').replace(/[0-9]/g, 'q')}Admin@20${10 + (randomBytes(1)[0] % 90)}!`;
    assert.throws(() => validateProductionAdminSeedPassword(wordYear), /default development fallback/);
    assert.throws(() => validateProductionAdminSeedPassword('password'), /default development fallback/);
    const strongAdmin = randomTestPassword('ProdAdmin');
    assert.equal(validateProductionAdminSeedPassword(strongAdmin), strongAdmin);
  });

  it('validateProductionJwtSecret rejects missing, default, and weak secrets', () => {
    assert.throws(() => validateProductionJwtSecret(undefined), /non-default value/);
    assert.throws(() => validateProductionJwtSecret(''), /non-default value/);
    assert.throws(() => validateProductionJwtSecret('   '), /non-default value/);
    // A long key carrying a development marker (the shape of the former fixed development key) is refused.
    const devMarked = `${randomBytes(12).toString('hex')}_Super_Secret_${randomBytes(12).toString('hex')}`;
    assert.ok(devMarked.length >= 32);
    assert.throws(() => validateProductionJwtSecret(devMarked), /non-default value/);
    assert.throws(() => validateProductionJwtSecret('short-but-not-default'), /at least 32 characters/);
    const strong = randomBytes(40).toString('base64url');
    assert.equal(validateProductionJwtSecret(strong), strong);
  });
});
