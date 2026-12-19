import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken, type RequestActor } from './auth';
import { ensureDefaultCustomerPortalPermissions } from './customerPortalPermissions';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { customerPortalRouter } from './customerPortalRoutes';
import { customerCableRequestRouter } from './customerCableRequestRoutes';
import { customerServiceRouter } from './customerServiceRoutes';
import { commercialCommitmentsRouter, epcSalesOrdersRouter, salesAgreementsRouter } from './commercialCommitmentRoutes';
import { v2InquiryConfigurationRouter } from './v2InquiryConfigurationRoutes';
import { cableAuthorityRouter, technicalOfficeRouter } from './cableAuthorityRoutes';
import { technicalClarificationRouter } from './technicalClarificationRoutes';
import { resolveCustomerScope } from './customerScope';
import { listInquiries, listQuotations } from './commercialRepository';
import { listCommitments, listSalesAgreements, listSalesOrders } from './commercialCommitmentRepository';
import { DomainError } from '../platform/errors/domainError';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * P4 regression: a customer user linked to two (or no active) companies gets 403 on every customer endpoint and never
 * sees another company's data; the second guard holds where the customer filter is built even when the route gate is
 * skipped; a single-company customer and staff keep their behaviour. Passwords are random; no fixed value is used.
 */
describe('multi-company customer scope fails closed', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `MCS${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  let server: Server;
  let base = '';
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const inquiryIds: string[] = [];
  const threadIds: Record<'a' | 'b', string> = { a: '', b: '' };
  const toRequestIds: string[] = [];
  const approvedCableIds: Record<'a' | 'b', string> = { a: '', b: '' };
  const company: Record<'a' | 'b', { id: string; code: string; inquiryId: string; inquiryNumber: string }> = {
    a: { id: '', code: '', inquiryId: '', inquiryNumber: '' },
    b: { id: '', code: '', inquiryId: '', inquiryNumber: '' },
  };
  const users: Record<'multi' | 'inactiveOnly' | 'single' | 'staff', { id: string; email: string; token: string }> = {
    multi: { id: '', email: '', token: '' },
    inactiveOnly: { id: '', email: '', token: '' },
    single: { id: '', email: '', token: '' },
    staff: { id: '', email: '', token: '' },
  };

  /** A random password hash placeholder: these accounts never sign in with a password. */
  const randomSecret = () => `${randomUUID()}${randomBytes(16).toString('hex')}`;

  async function sessionToken(user: { id: string; fullName: string; email: string | null; userType: string }, extra: Partial<RequestActor> = {}) {
    const session = await getPrisma()!.userSession.create({
      data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    return signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: user.userType, sessionId: session.id, ...extra });
  }

  async function createCompany(key: 'a' | 'b') {
    const prisma = getPrisma()!;
    const code = `C-${stamp}-${key}`.toUpperCase();
    const customer = await prisma.customer.create({ data: { code, name: `Company ${key} ${stamp}`, status: 'ACTIVE' } });
    customerIds.push(customer.id);
    const inquiryNumber = `INQ-${stamp}-${key}`.toUpperCase();
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber,
        customerId: code,
        customerMasterId: customer.id,
        customerName: `Company ${key} ${stamp}`,
        status: 'DRAFT',
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'VIP_FAST_TRACK', submittedToSales: true },
      },
    });
    inquiryIds.push(inquiry.id);
    company[key] = { id: customer.id, code, inquiryId: inquiry.id, inquiryNumber };
  }

  async function createCustomerUser(key: 'multi' | 'inactiveOnly' | 'single', links: Array<{ customerId: string; status: 'ACTIVE' | 'INACTIVE' }>) {
    const prisma = getPrisma()!;
    const email = `${key}-${stamp}@test.local`.toLowerCase();
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email,
        fullName: `Buyer ${key} ${stamp}`,
        passwordHash: randomSecret(),
        userType: 'customer',
        customerUsers: { create: links.map((link) => ({ customerId: link.customerId, status: link.status })) },
      },
      include: { customerUsers: true },
    });
    userIds.push(user.id);
    for (const link of user.customerUsers) await ensureDefaultCustomerPortalPermissions(prisma, link.id, 'test');
    users[key] = { id: user.id, email, token: await sessionToken(user) };
  }

  const request = (path: string, token: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
    });

  /** 403, and nothing of either company is sent back. */
  async function assertDenied(path: string, token: string, init: RequestInit = {}) {
    const res = await request(path, token, init);
    const text = await res.text();
    assert.equal(res.status, 403, `${init.method || 'GET'} ${path} must be 403, got ${res.status}: ${text.slice(0, 200)}`);
    for (const key of ['a', 'b'] as const) {
      assert.equal(text.includes(company[key].inquiryNumber), false, `${path} leaks inquiry ${key}`);
      assert.equal(text.includes(company[key].inquiryId), false, `${path} leaks inquiry id ${key}`);
    }
    const body = JSON.parse(text) as { code?: string };
    assert.ok(
      body.code === 'CONFIGURATION_REQUIRED' || body.code === 'FORBIDDEN',
      `${path} denies for the customer scope (got ${body.code})`
    );
  }

  const customerEndpoints = (): Array<[string, RequestInit?]> => [
    ['/api/inquiries?pageSize=200'],
    ['/api/inquiries/kpis'],
    [`/api/inquiries/${company.a.inquiryId}`],
    [`/api/inquiries/${company.b.inquiryId}`],
    ['/api/quotations'],
    ['/api/quotations/kpis'],
    ['/api/customer/profile'],
    ['/api/customer/inquiries'],
    [`/api/customer/inquiries/${company.a.inquiryId}`],
    [`/api/customer/inquiries/${company.b.inquiryId}`],
    ['/api/customer/quotations'],
    ['/api/customer/documents'],
    ['/api/customer/users'],
    ['/api/customer/accessories'],
    ['/api/customer/cable-requests'],
    ['/api/customer-service/cases'],
    ['/api/customer-service/cases/summary'],
    ['/api/customer-service/references/inquiries'],
    [`/api/customer-service/references/inquiries/${company.b.inquiryId}/lines`],
    ['/api/customer-service/chat'],
    ['/api/commercial-commitments'],
    ['/api/sales-orders'],
    ['/api/sales-agreements'],
    ['/api/v2/inquiries'],
    [`/api/v2/inquiries/${company.b.inquiryId}`],
    [`/api/cables/search?customerCode=${encodeURIComponent(company.b.code)}`],
    ['/api/cables/evaluate', { method: 'POST', body: JSON.stringify({ config: { customerCode: company.b.code } }) }],
    ['/api/commercial/clarifications/threads'],
    [`/api/commercial/clarifications/threads?inquiryId=${company.b.inquiryId}`],
    ['/api/commercial/clarifications/threads', { method: 'POST', body: JSON.stringify({ topic: 'Scope check', message: 'Hello' }) }],
    [`/api/commercial/clarifications/threads/${threadIds.b}/messages`, { method: 'POST', body: JSON.stringify({ content: 'Hello' }) }],
    ['/api/technical-office/approved-custom-cables'],
    [`/api/technical-office/approved-custom-cables?customerId=${encodeURIComponent(company.b.id)}`],
    ['/api/technical-office/requests', { method: 'POST', body: JSON.stringify({ reason: 'Scope check', customerId: company.b.id }) }],
  ];

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    await createCompany('a');
    await createCompany('b');
    await createCustomerUser('multi', [
      { customerId: company.a.id, status: 'ACTIVE' },
      { customerId: company.b.id, status: 'ACTIVE' },
    ]);
    await createCustomerUser('inactiveOnly', [{ customerId: company.a.id, status: 'INACTIVE' }]);
    await createCustomerUser('single', [{ customerId: company.a.id, status: 'ACTIVE' }]);
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES_MANAGER' } });
    const staff = await prisma.userAccount.create({
      data: {
        username: `staff-${stamp}`.toLowerCase(),
        email: `staff-${stamp}@test.local`.toLowerCase(),
        fullName: `Staff ${stamp}`,
        passwordHash: randomSecret(),
        userType: 'internal',
        roles: { create: { roleId: role.id } },
      },
    });
    userIds.push(staff.id);
    users.staff = { id: staff.id, email: staff.email || '', token: await sessionToken(staff, { roles: ['SALES_MANAGER'] }) };
    for (const key of ['a', 'b'] as const) {
      const thread = await prisma.technicalClarificationThread.create({
        data: { inquiryId: company[key].inquiryId, customerId: company[key].id, topic: `Clarification ${key} ${stamp}`, createdByUserId: staff.id, visibility: 'CUSTOMER' },
      });
      threadIds[key] = thread.id;
      const toRequest = await prisma.technicalOfficeRequest.create({
        data: {
          requestNumber: `TCR-${stamp}-${key}`.toUpperCase(),
          canonicalStatus: 'APPROVED',
          displayStatus: 'Approved - Custom',
          configuration: {},
          reason: 'P4 scope test',
          customerId: company[key].id,
          inquiryId: company[key].inquiryId,
        },
      });
      toRequestIds.push(toRequest.id);
      const cable = await prisma.approvedCustomCable.create({
        data: {
          technicalOfficeRequestId: toRequest.id,
          customerId: company[key].id,
          inquiryId: company[key].inquiryId,
          advarisCode: `ADV-${stamp}-${key}`.toUpperCase(),
          description: `Custom cable ${key} ${stamp}`,
          designParameters: {},
          outerDiameter: 30,
          weightKgKm: 1500,
          approvedByUserId: staff.id,
        },
      });
      approvedCableIds[key] = cable.id;
    }

    const app = express();
    app.use(express.json());
    app.use('/api/cables', cableAuthorityRouter);
    app.use('/api/customer/cable-requests', customerCableRequestRouter);
    app.use('/api/customer', customerPortalRouter);
    app.use('/api/v2/inquiries', v2InquiryConfigurationRouter);
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/customer-service', customerServiceRouter);
    app.use('/api/quotations', quotationsRouter);
    app.use('/api/commercial-commitments', commercialCommitmentsRouter);
    app.use('/api/sales-orders', epcSalesOrdersRouter);
    app.use('/api/sales-agreements', salesAgreementsRouter);
    app.use('/api/commercial/clarifications', technicalClarificationRouter);
    app.use('/api/technical-office', technicalOfficeRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: userIds }, action: 'AMBIGUOUS_CUSTOMER_SCOPE' } });
    await prisma.technicalClarificationMessage.deleteMany({ where: { threadId: { in: Object.values(threadIds).filter(Boolean) } } });
    await prisma.technicalClarificationThread.deleteMany({
      where: { OR: [{ id: { in: Object.values(threadIds).filter(Boolean) } }, { customerId: { in: customerIds } }] },
    });
    await prisma.approvedCustomCable.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.technicalOfficeRequestEvent.deleteMany({ where: { request: { customerId: { in: customerIds } } } });
    await prisma.technicalOfficeRequest.deleteMany({
      where: { OR: [{ id: { in: toRequestIds } }, { customerId: { in: customerIds } }, { requesterId: { in: userIds } }] },
    });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.customerUserPermission.deleteMany({ where: { customerUser: { userAccountId: { in: userIds } } } });
    await prisma.customerUser.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await disconnectPrisma();
  });

  it('a customer linked to two companies gets 403 on every customer endpoint and sees no company data', async () => {
    for (const [path, init] of customerEndpoints()) await assertDenied(path, users.multi.token, init);
  });

  it('a customer whose only link is inactive gets 403 on every customer endpoint', async () => {
    for (const [path, init] of customerEndpoints()) await assertDenied(path, users.inactiveOnly.token, init);
  });

  it('the denial of the two-company customer is audited', async () => {
    const audits = await getPrisma()!.auditEvent.count({ where: { entityId: users.multi.id, action: 'AMBIGUOUS_CUSTOMER_SCOPE' } });
    assert.ok(audits > 0, 'AMBIGUOUS_CUSTOMER_SCOPE audit rows are written');
  });

  it('a single-company customer still lists only its own inquiries (staff list, portal list, v2 list, service references)', async () => {
    for (const path of ['/api/inquiries?pageSize=200', '/api/customer/inquiries?pageSize=50', '/api/v2/inquiries?pageSize=100', '/api/customer-service/references/inquiries']) {
      const res = await request(path, users.single.token);
      assert.equal(res.status, 200, `${path}: ${res.status}`);
      const rows = ((await res.json()) as { inquiries: Array<{ id: string }> }).inquiries;
      assert.ok(rows.some((row) => row.id === company.a.inquiryId), `${path} lists its own inquiry`);
      assert.equal(rows.some((row) => row.id === company.b.inquiryId), false, `${path} never lists the other company`);
    }
  });

  it('a single-company customer reads its own inquiry and gets 403 on the other company', async () => {
    assert.equal((await request(`/api/inquiries/${company.a.inquiryId}`, users.single.token)).status, 200);
    const other = await request(`/api/inquiries/${company.b.inquiryId}`, users.single.token);
    assert.equal(other.status, 403);
    assert.equal((await other.text()).includes(company.b.inquiryNumber), false);
  });

  it('a single-company customer keeps its quotation list and its cable search scoped to its own code', async () => {
    assert.equal((await request('/api/quotations', users.single.token)).status, 200);
    const search = await request(`/api/cables/search?customerCode=${encodeURIComponent(company.b.code)}`, users.single.token);
    assert.equal(search.status, 200);
    assert.equal(((await search.json()) as { customerScopeApplied: string | null }).customerScopeApplied, company.a.code);
  });

  it('a single-company customer lists only its own clarification threads, and nothing is created for the denied customers', async () => {
    const res = await request('/api/commercial/clarifications/threads', users.single.token);
    assert.equal(res.status, 200);
    const rows = ((await res.json()) as { threads: Array<{ id: string; customerId: string }> }).threads;
    assert.ok(rows.some((row) => row.id === threadIds.a), 'lists its own thread');
    assert.equal(rows.some((row) => row.id === threadIds.b), false, 'never lists the other company thread');
    assert.ok(rows.every((row) => row.customerId === company.a.id));
    const created = await getPrisma()!.technicalClarificationThread.count({
      where: { createdByUserId: { in: [users.multi.id, users.inactiveOnly.id] } },
    });
    assert.equal(created, 0);
    const messages = await getPrisma()!.technicalClarificationMessage.count({ where: { threadId: threadIds.b } });
    assert.equal(messages, 0, 'no message was posted into the other company thread');
  });

  it('a single-company customer lists only its own approved custom cables, and the denied customers filed no request', async () => {
    const res = await request(`/api/technical-office/approved-custom-cables?customerId=${encodeURIComponent(company.b.id)}`, users.single.token);
    assert.equal(res.status, 200);
    const rows = ((await res.json()) as { cables: Array<{ id: string; customerId: string }> }).cables;
    assert.ok(rows.some((row) => row.id === approvedCableIds.a), 'lists its own approved custom cable');
    assert.equal(rows.some((row) => row.id === approvedCableIds.b), false, 'never lists the other company cable');
    assert.ok(rows.every((row) => row.customerId === company.a.id));
    const filed = await getPrisma()!.technicalOfficeRequest.count({
      where: { requesterId: { in: [users.multi.id, users.inactiveOnly.id] } },
    });
    assert.equal(filed, 0, 'no Technical Office request was filed by the denied customers');
  });

  it('staff are unchanged: they list any company by customerId', async () => {
    const res = await request(`/api/inquiries?customerId=${encodeURIComponent(company.b.code)}&pageSize=200`, users.staff.token);
    assert.equal(res.status, 200);
    const rows = ((await res.json()) as { inquiries: Array<{ id: string }> }).inquiries;
    assert.ok(rows.some((row) => row.id === company.b.inquiryId));
    const threads = await request(`/api/commercial/clarifications/threads?inquiryId=${company.b.inquiryId}`, users.staff.token);
    assert.equal(threads.status, 200);
    assert.ok(((await threads.json()) as { threads: Array<{ id: string }> }).threads.some((row) => row.id === threadIds.b));
  });

  describe('second guard when the route gate is skipped', () => {
    const isForbidden = (reason: 'none' | 'ambiguous') => (err: unknown) => {
      assert.ok(err instanceof DomainError);
      assert.equal(err.code, 'FORBIDDEN');
      assert.equal(err.details?.customerScopeStatus, reason);
      return true;
    };
    // No customerScopeStatus: as if a caller resolved the scope without the route gate.
    const raw = (key: 'multi' | 'inactiveOnly' | 'single'): RequestActor => ({ id: users[key].id, email: users[key].email, userType: 'customer' });

    it('resolveCustomerScope denies two active companies, audits it, and never returns an empty scope', async () => {
      const prisma = getPrisma()!;
      const before = await prisma.auditEvent.count({ where: { entityId: users.multi.id, action: 'AMBIGUOUS_CUSTOMER_SCOPE' } });
      await assert.rejects(resolveCustomerScope(raw('multi')), isForbidden('ambiguous'));
      const afterCount = await prisma.auditEvent.count({ where: { entityId: users.multi.id, action: 'AMBIGUOUS_CUSTOMER_SCOPE' } });
      assert.equal(afterCount, before + 1);
    });

    it('resolveCustomerScope denies inactive-only links', async () => {
      await assert.rejects(resolveCustomerScope(raw('inactiveOnly')), isForbidden('none'));
    });

    it('resolveCustomerScope keeps one company for a single-company customer', async () => {
      const scope = await resolveCustomerScope(raw('single'));
      assert.deepEqual(scope.masterIds, [company.a.id]);
      assert.equal(scope.primaryCode, company.a.code);
      assert.equal(scope.matchKeys.includes(company.b.id), false);
      assert.equal(scope.matchKeys.includes(company.b.code), false);
    });

    it('list where-builders deny an empty customer filter instead of listing every company', async () => {
      const customer = raw('multi');
      await assert.rejects(listInquiries({ customerIds: [], customerMasterIds: [] }), isForbidden('none'));
      await assert.rejects(listQuotations({ customerIds: [], customerMasterIds: [] }), isForbidden('none'));
      await assert.rejects(listCommitments(customer, {}), isForbidden('none'));
      await assert.rejects(listSalesOrders(customer, {}), isForbidden('none'));
      await assert.rejects(listSalesAgreements(customer, {}), isForbidden('none'));
    });

    it('staff list where-builders are unchanged', async () => {
      const staff: RequestActor = { id: users.staff.id, userType: 'internal' };
      assert.ok(Array.isArray(await listCommitments(staff, {})));
      assert.ok(Array.isArray(await listSalesOrders(staff, {})));
      assert.ok(Array.isArray(await listSalesAgreements(staff, {})));
      const page = await listInquiries({ customerId: company.b.code, pageSize: 50 });
      assert.ok(page.inquiries.some((row) => row.id === company.b.inquiryId));
    });
  });
});
