import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { inquiriesRouter } from './commercialRoutes';
import { ensureDefaultCustomerPortalPermissions } from './customerPortalPermissions';
import { signTestToken } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * D3 through the routes: GET /api/inquiries and GET /api/inquiries/:id carry customerStage for the customer only;
 * staff get none, and a customer never reads another customer's request.
 */
describe('customer request stage on the inquiry routes', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CRR${Date.now().toString(36)}`;
  let server: Server;
  let base = '';
  const tokens: Record<'a' | 'b' | 'staff', string> = { a: '', b: '', staff: '' };
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const inquiryIds: Record<'a' | 'b', string> = { a: '', b: '' };

  async function sessionToken(user: { id: string; fullName: string; email: string | null; userType: string }, extra: Record<string, unknown> = {}) {
    const session = await getPrisma()!.userSession.create({
      data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    return signTestToken({ id: user.id, name: user.fullName, email: user.email ?? undefined, userType: user.userType, sessionId: session.id, ...extra });
  }

  async function customerWithRequest(key: 'a' | 'b') {
    const prisma = getPrisma()!;
    const code = `C-${stamp}-${key}`;
    const customer = await prisma.customer.create({ data: { code, name: `Customer ${key} ${stamp}`, status: 'ACTIVE' } });
    customerIds.push(customer.id);
    const user = await prisma.userAccount.create({
      data: {
        username: `cust-${key}-${stamp}`.toLowerCase(),
        email: `cust-${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `Buyer ${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'customer',
        customerId: code,
        customerUsers: { create: { customerId: customer.id, status: 'ACTIVE' } },
      },
      include: { customerUsers: true },
    });
    userIds.push(user.id);
    await ensureDefaultCustomerPortalPermissions(prisma, user.customerUsers[0].id, 'test');
    tokens[key] = await sessionToken(user, { customerId: code });
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${key}`,
        customerId: code,
        customerMasterId: customer.id,
        customerName: `Customer ${key} ${stamp}`,
        status: 'DRAFT',
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'VIP_FAST_TRACK', submittedToSales: true },
      },
    });
    inquiryIds[key] = inquiry.id;
  }

  const get = (path: string, token: string) => fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    await customerWithRequest('a');
    await customerWithRequest('b');
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES_MANAGER' } });
    const staff = await prisma.userAccount.create({
      data: {
        username: `staff-${stamp}`.toLowerCase(),
        email: `staff-${stamp}@test.local`.toLowerCase(),
        fullName: `Staff ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: role.id } },
      },
    });
    userIds.push(staff.id);
    tokens.staff = await sessionToken(staff, { roles: ['SALES_MANAGER'] });
    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: Object.values(inquiryIds).filter(Boolean) } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.customerUser.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await disconnectPrisma();
  });

  it('the customer list carries the stage of their own requests only', async () => {
    const res = await get('/api/inquiries?pageSize=200', tokens.a);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { inquiries: Array<{ id: string; customerStage?: string | null }> };
    const own = body.inquiries.find((i) => i.id === inquiryIds.a);
    assert.equal(own?.customerStage, 'RECEIVED');
    assert.equal(body.inquiries.some((i) => i.id === inquiryIds.b), false, "another customer's request is not listed");
  });

  it("the customer reads their own request with its stage, and never another customer's", async () => {
    const own = await get(`/api/inquiries/${inquiryIds.a}`, tokens.a);
    assert.equal(own.status, 200);
    assert.equal(((await own.json()) as { inquiry: { customerStage?: string } }).inquiry.customerStage, 'RECEIVED');
    const other = await get(`/api/inquiries/${inquiryIds.b}`, tokens.a);
    assert.equal(other.status, 403);
    const body = (await other.json()) as Record<string, unknown>;
    assert.equal(body.inquiry, undefined, 'nothing of the other request is sent');
  });

  it('staff get no customerStage on the list or the detail', async () => {
    const list = await get(`/api/inquiries?customerId=${encodeURIComponent(`C-${stamp}-a`)}&pageSize=200`, tokens.staff);
    assert.equal(list.status, 200);
    const rows = ((await list.json()) as { inquiries: Array<Record<string, unknown>> }).inquiries;
    assert.ok(rows.some((r) => r.id === inquiryIds.a), 'staff see the request');
    assert.ok(rows.every((r) => !('customerStage' in r)));
    const detail = await get(`/api/inquiries/${inquiryIds.a}`, tokens.staff);
    assert.equal(detail.status, 200);
    assert.equal('customerStage' in ((await detail.json()) as { inquiry: Record<string, unknown> }).inquiry, false);
  });
});
