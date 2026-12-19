import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { customerCompanyClosesAccess, ensureIdentitySeed } from './identityService';
import { resolveRequestActor, signTestToken, type RequestActor } from './auth';
import { hashPassword } from '../domain/passwordService';
import { randomTestPassword } from './testCredentials';
import { ensureDefaultCustomerPortalPermissions, resolveCustomerPortalPermissions } from './customerPortalPermissions';
import { identityAuthRouter } from './identityAuthRoutes';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { customerPortalRouter } from './customerPortalRoutes';
import { customerCableRequestRouter } from './customerCableRequestRoutes';
import { customerServiceRouter } from './customerServiceRoutes';
import { commercialCommitmentsRouter, epcSalesOrdersRouter, salesAgreementsRouter } from './commercialCommitmentRoutes';
import { v2InquiryConfigurationRouter } from './v2InquiryConfigurationRoutes';
import { cableAuthorityRouter, technicalOfficeRouter } from './cableAuthorityRoutes';
import { technicalClarificationRouter } from './technicalClarificationRoutes';
import { rfqIntakeRouter } from './rfqIntakeRoutes';
import { resolveCustomerScope } from './customerScope';
import { setCustomerActive } from './customerAdminRepository';
import { createV2QuotationDraft, reviseV2Quotation } from './v2QuotationRepository';
import { createDirectMtsSalesOrder } from './commercialCommitmentRepository';
import { createUserNotification } from './userNotificationService';
import { notifyStandardWorkflowEvent } from './standardWorkflowNotifications';
import { customerCatalogScopeFor } from './customerCatalogScope';
import { accessoriesAreRestricted, customerAccessoryPolicies, customerDrumPolicies, customerShippingPolicies, drumsAreAssignedOnly } from './customerPolicyLookups';
import { customerShippingIsRestricted } from './customerShippingPolicy';
import { ACTIVE_COMPANY_LINK, COMPANY_INACTIVE_SIGN_IN_MESSAGE, CUSTOMER_INACTIVE_FOR_QUOTING_MESSAGE, isCustomerInactiveForQuotingError } from './customerCompanyStatus';
import { customerEndpointList } from '../testSupport/customerEndpoints';
import { V2_QUOTATION_WORKFLOW_CHANNEL } from '../domain/v2QuotationService';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * A6 (Ehab, 19 Dec): a company's status controls its customer users. When the company is INACTIVE its users cannot
 * sign in or refresh (clear message), existing tokens get 403 on every customer endpoint, customer notifications stop,
 * the company's restrictions still apply, and no inquiry / RFQ / quotation / offer is created for it ("Activate customer
 * before quoting", 409). Staff keep the company's history. Reactivation restores the same users and permissions.
 * Deactivation and reactivation are audited. Every other ACTIVE company (Eland VIP included) is unaffected.
 * Passwords are random (randomTestPassword); no fixed value is used.
 */
describe('A6 inactive company: company status controls access', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `A6${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  let server: Server;
  let base = '';
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const emails: string[] = [];
  type Key = 'a' | 'b' | 'c' | 'x';
  const company = {} as Record<Key, { id: string; code: string; inquiryId: string; inquiryNumber: string; threadId: string }>;
  type UserKey = 'single' | 'mixed' | 'bothInactive' | 'otherCompany';
  const users = {} as Record<UserKey, { id: string; email: string; password: string; linkIds: string[] }>;
  const staff = { id: '', token: '', actor: {} as RequestActor };
  let quotationAId = '';
  let quotationANumber = '';
  let singleSession: { accessToken: string; refreshToken: string } = { accessToken: '', refreshToken: '' };
  let permissionsWhileActive: string[] = [];

  const request = (path: string, token: string | null, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
    });

  const login = (identifier: string, password: string) =>
    request('/api/auth/login', null, { method: 'POST', body: JSON.stringify({ email: identifier, password }) });

  async function createCompany(key: Key, data: Record<string, unknown> = {}) {
    const prisma = getPrisma()!;
    const code = `C-${stamp}-${key}`.toUpperCase();
    const customer = await prisma.customer.create({ data: { code, name: `Company ${key} ${stamp}`, status: 'ACTIVE', ...data } });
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
    company[key] = { id: customer.id, code, inquiryId: inquiry.id, inquiryNumber, threadId: '' };
  }

  async function createCustomerUser(key: UserKey, companies: Key[]) {
    const prisma = getPrisma()!;
    const email = `${key}-${stamp}@test.local`.toLowerCase();
    const password = randomTestPassword('A6');
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email,
        fullName: `Buyer ${key} ${stamp}`,
        passwordHash: await hashPassword(password),
        userType: 'customer',
        customerUsers: { create: companies.map((k) => ({ customerId: company[k].id, status: 'ACTIVE' as const })) },
      },
      include: { customerUsers: true },
    });
    userIds.push(user.id);
    emails.push(email);
    for (const link of user.customerUsers) await ensureDefaultCustomerPortalPermissions(prisma, link.id, 'test');
    users[key] = { id: user.id, email, password, linkIds: user.customerUsers.map((l) => l.id) };
  }

  async function sessionToken(userId: string, extra: Partial<RequestActor> = {}) {
    const session = await getPrisma()!.userSession.create({
      data: { userId, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    return signTestToken({ id: userId, sessionId: session.id, ...extra });
  }

  /** 403, and nothing of either company is sent back. */
  async function assertDenied(path: string, token: string, init: RequestInit = {}) {
    const res = await request(path, token, init);
    const text = await res.text();
    assert.equal(res.status, 403, `${init.method || 'GET'} ${path} must be 403, got ${res.status}: ${text.slice(0, 200)}`);
    for (const key of ['a', 'b'] as const) {
      assert.equal(text.includes(company[key].inquiryNumber), false, `${path} leaks inquiry ${key}`);
    }
  }

  const endpoints = () =>
    customerEndpointList({ a: { inquiryId: company.a.inquiryId }, b: { ...company.b, threadId: company.b.threadId } });

  const rejectsInactive = (err: unknown) => {
    assert.ok(isCustomerInactiveForQuotingError(err), `the INACTIVE company refusal, got ${(err as Error)?.message}`);
    assert.equal((err as Error).message, CUSTOMER_INACTIVE_FOR_QUOTING_MESSAGE);
    return true;
  };

  async function assertRefused409(res: Response) {
    const body = (await res.json()) as { error?: string; details?: { reason?: string } };
    assert.equal(res.status, 409, JSON.stringify(body));
    assert.equal(body.error, 'Activate customer before quoting');
    assert.equal(body.details?.reason, 'CUSTOMER_INACTIVE');
  }

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    // Company a carries every restriction; it is deactivated in the tests. b and c stay ACTIVE; x is INACTIVE from the start.
    await createCompany('a', { catalogPolicy: 'ASSIGNED_ONLY', drumPolicy: 'ASSIGNED_ONLY', accessoryPolicy: 'RESTRICTED', shippingPolicy: 'RESTRICTED' });
    await createCompany('b');
    await createCompany('c');
    await createCompany('x');
    await prisma.customer.update({ where: { id: company.x.id }, data: { status: 'INACTIVE' } });
    await createCustomerUser('single', ['a']);
    await createCustomerUser('mixed', ['a', 'c']);
    await createCustomerUser('bothInactive', ['a', 'x']);
    await createCustomerUser('otherCompany', ['b']);

    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES_MANAGER' } });
    const staffUser = await prisma.userAccount.create({
      data: {
        username: `staff-${stamp}`.toLowerCase(),
        email: `staff-${stamp}@test.local`.toLowerCase(),
        fullName: `Staff ${stamp}`,
        passwordHash: randomTestPassword('A6staff'),
        userType: 'internal',
        roles: { create: { roleId: role.id } },
      },
    });
    userIds.push(staffUser.id);
    staff.id = staffUser.id;
    staff.token = await sessionToken(staffUser.id, { name: staffUser.fullName, email: staffUser.email ?? undefined, userType: 'internal', roles: ['SALES_MANAGER'] });
    staff.actor = await resolveRequestActor(`Bearer ${staff.token}`);
    assert.ok(staff.actor.id, 'staff actor hydrates');

    for (const key of ['a', 'b'] as const) {
      const thread = await prisma.technicalClarificationThread.create({
        data: { inquiryId: company[key].inquiryId, customerId: company[key].id, topic: `Clarification ${key} ${stamp}`, createdByUserId: staffUser.id, visibility: 'CUSTOMER' },
      });
      company[key].threadId = thread.id;
    }
    quotationANumber = `QUO-${stamp}-A`.toUpperCase();
    const quotation = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: quotationANumber,
        inquiryId: company.a.inquiryId,
        customerId: company.a.code,
        customerMasterId: company.a.id,
        customerName: `Company a ${stamp}`,
        versionNo: 1,
        isCurrent: true,
        status: 'OPEN',
        workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
      },
    });
    quotationAId = quotation.id;

    const app = express();
    app.use(express.json());
    app.use('/api/auth', identityAuthRouter);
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
    app.use('/api/rfq-intake', rfqIntakeRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // Leave every company ACTIVE again before removing the test rows (nothing of the seed is touched).
    const allIds = [...userIds, ...customerIds];
    const inquiries = await prisma.commercialInquiry.findMany({ where: { customerMasterId: { in: customerIds } }, select: { id: true } });
    const inquiryIds = inquiries.map((row) => row.id);
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.emailOutbox.deleteMany({ where: { toAddress: { in: emails } } });
    await prisma.auditEvent.deleteMany({ where: { OR: [{ entityId: { in: allIds } }, { actorId: { in: userIds } }] } });
    await prisma.technicalClarificationMessage.deleteMany({ where: { thread: { customerId: { in: customerIds } } } });
    await prisma.technicalClarificationThread.deleteMany({ where: { customerId: { in: customerIds } } });
    await prisma.commercialQuotationLine.deleteMany({ where: { quotation: { customerMasterId: { in: customerIds } } } });
    await prisma.commercialQuotation.deleteMany({ where: { customerMasterId: { in: customerIds } } });
    await prisma.epcSalesOrderLine.deleteMany({ where: { salesOrder: { customerMasterId: { in: customerIds } } } });
    await prisma.epcSalesOrder.deleteMany({ where: { customerMasterId: { in: customerIds } } });
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.customerUserPermission.deleteMany({ where: { customerUser: { userAccountId: { in: userIds } } } });
    await prisma.customerUser.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await disconnectPrisma();
  });

  it('ACTIVE company: the customer signs in, reads its portal and sees its restrictions', async () => {
    const res = await login(users.single.email, users.single.password);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accessToken: string; refreshToken: string };
    singleSession = { accessToken: body.accessToken, refreshToken: body.refreshToken };
    assert.equal((await request('/api/customer/profile', singleSession.accessToken)).status, 200);
    const accessories = await request('/api/customer/accessories', singleSession.accessToken);
    assert.equal(accessories.status, 200);
    assert.equal(((await accessories.json()) as { restricted: boolean }).restricted, true, 'RESTRICTED accessory policy applies');
    permissionsWhileActive = (await resolveCustomerPortalPermissions({ id: users.single.id, userType: 'customer' })).sort();
    assert.ok(permissionsWhileActive.length > 0);
  });

  it('deactivation is audited with the actor and the old and new status', async () => {
    await setCustomerActive(staff.actor, company.a.id, false);
    const audit = await getPrisma()!.auditEvent.findFirst({
      where: { entity: 'Customer', entityId: company.a.id, action: 'DEACTIVATE_CUSTOMER' },
      orderBy: { at: 'desc' },
    });
    assert.ok(audit, 'DEACTIVATE_CUSTOMER audit row');
    assert.equal(audit.actorId, staff.id);
    assert.deepEqual(audit.oldValue, { status: 'ACTIVE' });
    assert.deepEqual(audit.newValue, { status: 'INACTIVE' });
  });

  it('sign-in is refused with the clear message, and the refusal is audited', async () => {
    const res = await login(users.single.email, users.single.password);
    const body = (await res.json()) as { error: string; code: string; accessToken?: string };
    assert.equal(res.status, 403);
    assert.equal(body.error, COMPANY_INACTIVE_SIGN_IN_MESSAGE);
    assert.equal(body.code, 'COMPANY_INACTIVE');
    assert.equal(body.accessToken, undefined);
    const audit = await getPrisma()!.auditEvent.count({ where: { entityId: users.single.id, action: 'LOGIN_FAILURE', message: 'Customer company is inactive' } });
    assert.ok(audit > 0);
  });

  it('a wrong password still gets the usual answer (the company status is told only after the password)', async () => {
    const res = await login(users.single.email, randomTestPassword('Wrong'));
    assert.equal(res.status, 401);
    assert.notEqual(((await res.json()) as { error: string }).error, COMPANY_INACTIVE_SIGN_IN_MESSAGE);
    await getPrisma()!.userAccount.update({ where: { id: users.single.id }, data: { failedLoginAttempts: 0 } });
  });

  it('the existing access token gets 403 on every customer endpoint', async () => {
    for (const [path, init] of endpoints()) await assertDenied(path, singleSession.accessToken, init);
    const actor = await resolveRequestActor(`Bearer ${singleSession.accessToken}`);
    assert.equal(actor.customerScopeStatus, 'none');
    assert.deepEqual(actor.customerMasterIds, []);
  });

  it('a session-token check with a fresh session also gets 403 (per-request hydration reads the company)', async () => {
    const token = await sessionToken(users.single.id, { userType: 'customer' });
    for (const [path, init] of endpoints()) await assertDenied(path, token, init);
  });

  it('refresh is refused with the clear message and the refresh session is revoked', async () => {
    const res = await request('/api/auth/refresh-token', null, { method: 'POST', body: JSON.stringify({ refreshToken: singleSession.refreshToken }) });
    const body = (await res.json()) as { error: string; code: string; accessToken?: string };
    assert.equal(res.status, 403);
    assert.equal(body.error, COMPANY_INACTIVE_SIGN_IN_MESSAGE);
    assert.equal(body.accessToken, undefined);
    const sessions = await getPrisma()!.userSession.findMany({ where: { userId: users.single.id, revokedAt: null, refreshTokenHash: { not: { startsWith: stamp } } } });
    assert.equal(sessions.length, 0, 'the signed-in session was revoked');
  });

  it('nothing of the user is deleted or switched off: account, links and permissions stay', async () => {
    const prisma = getPrisma()!;
    const account = await prisma.userAccount.findUniqueOrThrow({ where: { id: users.single.id }, include: { customerUsers: { include: { permissions: true } } } });
    assert.equal(account.isActive, true);
    assert.equal(account.status, 'ACTIVE');
    assert.equal(account.customerUsers.length, 1);
    assert.equal(account.customerUsers[0].status, 'ACTIVE');
    assert.ok(account.customerUsers[0].permissions.length > 0);
    assert.ok(await prisma.customer.findUnique({ where: { id: company.a.id } }), 'the company record stays');
    assert.ok(await prisma.commercialQuotation.findUnique({ where: { id: quotationAId } }), 'its quotation stays');
  });

  it('a user linked to an INACTIVE and an ACTIVE company resolves to the ACTIVE one only', async () => {
    const scope = await resolveCustomerScope({ id: users.mixed.id, email: users.mixed.email, userType: 'customer' });
    assert.deepEqual(scope.masterIds, [company.c.id]);
    assert.equal(scope.matchKeys.includes(company.a.id), false);
    assert.equal(await customerCompanyClosesAccess(users.mixed.id, 'customer'), false);
    const res = await login(users.mixed.email, users.mixed.password);
    assert.equal(res.status, 200);
    const token = ((await res.json()) as { accessToken: string }).accessToken;
    const actor = await resolveRequestActor(`Bearer ${token}`);
    assert.equal(actor.customerScopeStatus, 'resolved');
    assert.deepEqual(actor.customerMasterIds, [company.c.id]);
    const profile = await request('/api/customer/profile', token);
    assert.equal(profile.status, 200);
    assert.equal(((await profile.json()) as { profile: { id: string } }).profile.id, company.c.id);
    const other = await request(`/api/customer/inquiries/${company.a.inquiryId}`, token);
    assert.equal(other.status === 403 || other.status === 404, true, 'the INACTIVE company inquiry is not shown');
  });

  it('a user whose two companies are both INACTIVE resolves to none: sign-in refused, token 403', async () => {
    assert.equal(await customerCompanyClosesAccess(users.bothInactive.id, 'customer'), true);
    const res = await login(users.bothInactive.email, users.bothInactive.password);
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { error: string }).error, COMPANY_INACTIVE_SIGN_IN_MESSAGE);
    const token = await sessionToken(users.bothInactive.id, { userType: 'customer' });
    for (const [path, init] of endpoints()) await assertDenied(path, token, init);
  });

  it('staff still read the INACTIVE company history: inquiry, quotation, clarification threads', async () => {
    assert.equal((await request(`/api/inquiries/${company.a.inquiryId}`, staff.token)).status, 200);
    const list = await request(`/api/inquiries?customerId=${encodeURIComponent(company.a.code)}&pageSize=200`, staff.token);
    assert.equal(list.status, 200);
    assert.ok(((await list.json()) as { inquiries: Array<{ id: string }> }).inquiries.some((row) => row.id === company.a.inquiryId));
    const quotations = await request(`/api/quotations?pageSize=200&q=${encodeURIComponent(quotationANumber)}`, staff.token);
    assert.equal(quotations.status, 200);
    const threads = await request(`/api/commercial/clarifications/threads?inquiryId=${company.a.inquiryId}`, staff.token);
    assert.equal(threads.status, 200);
    assert.ok(((await threads.json()) as { threads: Array<{ id: string }> }).threads.some((row) => row.id === company.a.threadId));
  });

  it('the INACTIVE company restrictions still apply in all four areas', async () => {
    const prisma = getPrisma()!;
    const catalog = await customerCatalogScopeFor([company.a.id]);
    assert.deepEqual(catalog.assignedOnlyCustomerIds, [company.a.id], 'catalogue stays ASSIGNED_ONLY');
    assert.equal(drumsAreAssignedOnly(await customerDrumPolicies(prisma, [company.a.id])), true, 'drums stay ASSIGNED_ONLY');
    assert.equal(accessoriesAreRestricted(await customerAccessoryPolicies(prisma, [company.a.id])), true, 'accessories stay RESTRICTED');
    assert.equal(customerShippingIsRestricted(await customerShippingPolicies(prisma, [company.a.id])), true, 'shipping stays RESTRICTED');
    // An open ACTIVE company stays open.
    assert.equal((await customerCatalogScopeFor([company.b.id])).assignedOnlyCustomerIds, null);
    assert.equal(drumsAreAssignedOnly(await customerDrumPolicies(prisma, [company.b.id])), false);
  });

  describe('no inquiry, RFQ, quotation or offer for an INACTIVE company', () => {
    it('Sales RFQ / New Quotation create: 409 for INACTIVE, created for ACTIVE', async () => {
      await assertRefused409(
        await request('/api/inquiries', staff.token, { method: 'POST', body: JSON.stringify({ customerMasterId: company.a.id, customerReference: `${stamp}-a` }) })
      );
      const created = await request('/api/inquiries', staff.token, { method: 'POST', body: JSON.stringify({ customerMasterId: company.b.id, customerReference: `${stamp}-b` }) });
      assert.equal(created.status, 201, await created.clone().text());
      const count = await getPrisma()!.commercialInquiry.count({ where: { customerMasterId: company.a.id } });
      assert.equal(count, 1, 'no new inquiry was made for the INACTIVE company');
    });

    it('legacy quotation from an inquiry: 409', async () => {
      await assertRefused409(await request(`/api/inquiries/${company.a.inquiryId}/quotation`, staff.token, { method: 'POST', body: JSON.stringify({}) }));
    });

    it('quotation revision (new version of a quotation): 409', async () => {
      await assertRefused409(await request(`/api/quotations/${encodeURIComponent(quotationANumber)}/versions`, staff.token, { method: 'POST', body: JSON.stringify({}) }));
    });

    it('copy as new and copy to new version: 409', async () => {
      await assertRefused409(await request(`/api/inquiries/${company.a.inquiryId}/copy`, staff.token, { method: 'POST', body: JSON.stringify({}) }));
      await assertRefused409(await request(`/api/inquiries/${company.a.inquiryId}/new-version`, staff.token, { method: 'POST', body: JSON.stringify({ reason: 'A6' }) }));
    });

    it('RFQ intake commit (New Quotation lines): 409', async () => {
      await assertRefused409(
        await request(`/api/rfq-intake/inquiries/${company.a.inquiryId}/commit`, staff.token, {
          method: 'POST',
          body: JSON.stringify({ lines: [{ lineNo: 1, text: 'NYY 4x16', quantity: 1, uom: 'KM', outcome: 'NONE' }] }),
        })
      );
      assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: company.a.inquiryId } }), 0);
    });

    it('V2 offer draft and V2 revision: refused', async () => {
      await assert.rejects(createV2QuotationDraft(company.a.inquiryId, staff.actor), rejectsInactive);
      await assert.rejects(reviseV2Quotation(company.a.inquiryId, staff.actor), rejectsInactive);
    });

    it('V2 offer draft for an ACTIVE company is not refused for its status', async () => {
      await assert.rejects(createV2QuotationDraft(company.b.inquiryId, staff.actor), (err: unknown) => {
        assert.equal(isCustomerInactiveForQuotingError(err), false, 'another reason (no ready lines), not the status');
        return true;
      });
    });

    it('direct MTS order for an INACTIVE company: refused', async () => {
      await assert.rejects(
        createDirectMtsSalesOrder({ customerId: company.a.code, customerMasterId: company.a.id, lines: [{ materialNumber: `MAT-${stamp}`, quantity: 1 } as never] }, staff.actor),
        rejectsInactive
      );
    });
  });

  it('customer notifications skip users of the INACTIVE company; other companies still get them', async () => {
    const prisma = getPrisma()!;
    const skipped = await createUserNotification({ userAccountId: users.single.id, title: 'A6', message: 'A6', eventCode: 'A6_TEST' });
    assert.equal((skipped as { skipped?: boolean }).skipped, true);
    await notifyStandardWorkflowEvent({ eventCode: 'A6_TEST', title: 'A6 notice', message: 'A6', customerMasterId: company.a.id, notifyCustomer: true });
    await notifyStandardWorkflowEvent({ eventCode: 'A6_TEST', title: 'A6 notice', message: 'A6', customerMasterId: company.b.id, notifyCustomer: true });
    assert.equal(await prisma.userNotification.count({ where: { userAccountId: { in: [users.single.id, users.bothInactive.id] } } }), 0);
    assert.equal(await prisma.emailOutbox.count({ where: { toAddress: { in: [users.single.email, users.bothInactive.email] } } }), 0);
    assert.ok((await prisma.userNotification.count({ where: { userAccountId: users.otherCompany.id, eventCode: 'A6_TEST' } })) > 0, 'ACTIVE company user is notified');
    // The mixed user still has an ACTIVE company, so a notice addressed to them is delivered.
    const delivered = await createUserNotification({ userAccountId: users.mixed.id, title: 'A6', message: 'A6', eventCode: 'A6_TEST' });
    assert.equal((delivered as { skipped?: boolean }).skipped, undefined);
  });

  it('reactivation restores the same users and permissions without recreating them, and is audited', async () => {
    const prisma = getPrisma()!;
    const linkBefore = users.single.linkIds[0];
    await setCustomerActive(staff.actor, company.a.id, true);
    const audit = await prisma.auditEvent.findFirst({ where: { entity: 'Customer', entityId: company.a.id, action: 'ACTIVATE_CUSTOMER' }, orderBy: { at: 'desc' } });
    assert.ok(audit, 'ACTIVATE_CUSTOMER audit row');
    assert.equal(audit.actorId, staff.id);
    assert.deepEqual(audit.oldValue, { status: 'INACTIVE' });
    assert.deepEqual(audit.newValue, { status: 'ACTIVE' });
    const res = await login(users.single.email, users.single.password);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accessToken: string; user: { id: string; customerMasterIds: string[] } };
    assert.equal(body.user.id, users.single.id, 'the same account');
    assert.deepEqual(body.user.customerMasterIds, [company.a.id]);
    assert.equal((await request('/api/customer/profile', body.accessToken)).status, 200);
    assert.equal((await request('/api/customer/inquiries', body.accessToken)).status, 200);
    const links = await prisma.customerUser.findMany({ where: { userAccountId: users.single.id } });
    assert.deepEqual(links.map((l) => l.id), [linkBefore], 'the same link, not a new one');
    assert.deepEqual((await resolveCustomerPortalPermissions({ id: users.single.id, userType: 'customer' })).sort(), permissionsWhileActive);
    // Quoting works again for the reactivated company.
    const created = await request('/api/inquiries', staff.token, { method: 'POST', body: JSON.stringify({ customerMasterId: company.a.id, customerReference: `${stamp}-a2` }) });
    assert.equal(created.status, 201, await created.clone().text());
  });

  it('Eland VIP and every other ACTIVE customer are unaffected', async () => {
    const prisma = getPrisma()!;
    const active = await prisma.customer.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
    for (const row of active) {
      const before = await prisma.customerUser.count({ where: { customerId: row.id, status: 'ACTIVE' } });
      const after = await prisma.customerUser.count({ where: { customerId: row.id, ...ACTIVE_COMPANY_LINK } });
      assert.equal(after, before, `customer ${row.id}: the same users count`);
    }
    const eland = await prisma.customer.findUnique({ where: { code: 'C-ELAND' } });
    if (eland) {
      assert.equal(eland.status, 'ACTIVE');
      const links = await prisma.customerUser.findMany({ where: { customerId: eland.id, status: 'ACTIVE', userAccount: { userType: 'customer' } } });
      for (const link of links) {
        assert.equal(await customerCompanyClosesAccess(link.userAccountId, 'customer'), false);
        const others = await prisma.customerUser.count({ where: { userAccountId: link.userAccountId, ...ACTIVE_COMPANY_LINK } });
        if (others === 1) {
          const scope = await resolveCustomerScope({ id: link.userAccountId, userType: 'customer' });
          assert.deepEqual(scope.masterIds, [eland.id]);
        }
      }
    }
    const otherScope = await resolveCustomerScope({ id: users.otherCompany.id, userType: 'customer' });
    assert.deepEqual(otherScope.masterIds, [company.b.id]);
    const res = await login(users.otherCompany.email, users.otherCompany.password);
    assert.equal(res.status, 200);
  });
});
