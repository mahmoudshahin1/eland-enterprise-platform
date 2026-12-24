import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { identityAuthRouter } from './identityAuthRoutes';
import { inquiriesRouter } from './commercialRoutes';
import { seedDevelopmentUsers } from './identityService';
import { hashPassword } from '../domain/passwordService';
import { randomTestPassword } from './testCredentials';

const PW_S2S = randomTestPassword('S2S');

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

describe('sendInquiryToSales — VIP Fast Track vs Standard Workflow (v0.1.1)', () => {
  const stamp = `S2S${Date.now().toString(36)}`;
  const password = PW_S2S;
  let server: http.Server;
  let base = '';
  let vipCustomerToken = '';
  let stdCustomerToken = '';
  let salesUserId = '';
  let vipCustomerId = '';
  let stdCustomerId = '';
  const createdInquiryIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    await seedDevelopmentUsers();
    const prisma = getPrisma()!;

    const passwordHash = await hashPassword(password);
    const salesRole = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES_MANAGER' } });
    const salesEmail = `sales-${stamp}@test.local`;
    const salesUser = await prisma.userAccount.create({
      data: {
        username: `sales-${stamp}`,
        email: salesEmail,
        fullName: 'S2S Sales User',
        passwordHash,
        userType: 'internal',
        isActive: true,
        status: 'ACTIVE',
        roles: { create: { roleId: salesRole.id } },
      },
    });
    salesUserId = salesUser.id;

    const vipCust = await prisma.customer.create({
      data: {
        code: `C-VIP-${stamp}`,
        name: `VIP Customer ${stamp}`,
        status: 'ACTIVE',
        defaultInquiryProcessCode: 'VIP_FAST_TRACK',
      },
    });
    vipCustomerId = vipCust.id;

    const stdCust = await prisma.customer.create({
      data: {
        code: `C-STD-${stamp}`,
        name: `Standard Customer ${stamp}`,
        status: 'ACTIVE',
        defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
      },
    });
    stdCustomerId = stdCust.id;

    const vipCustEmail = `vip-cust-${stamp}@test.local`;
    await prisma.userAccount.create({
      data: {
        username: `vip-cust-${stamp}`,
        email: vipCustEmail,
        fullName: 'S2S VIP Customer',
        passwordHash,
        userType: 'customer',
        customerId: vipCust.code,
        isActive: true,
        status: 'ACTIVE',
        customerUsers: { create: { customerId: vipCust.id, status: 'ACTIVE' } },
      },
    });

    const stdCustEmail = `std-cust-${stamp}@test.local`;
    await prisma.userAccount.create({
      data: {
        username: `std-cust-${stamp}`,
        email: stdCustEmail,
        fullName: 'S2S Standard Customer',
        passwordHash,
        userType: 'customer',
        customerId: stdCust.code,
        isActive: true,
        status: 'ACTIVE',
        customerUsers: { create: { customerId: stdCust.id, status: 'ACTIVE' } },
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api/auth', identityAuthRouter);
    app.use('/api/inquiries', inquiriesRouter);
    ({ server, base } = await listen(app));

    const vipLogin = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: vipCustEmail, password }),
    });
    assert.equal(vipLogin.status, 200, JSON.stringify(vipLogin.body));
    vipCustomerToken = vipLogin.body.accessToken;

    const stdLogin = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: stdCustEmail, password }),
    });
    assert.equal(stdLogin.status, 200, JSON.stringify(stdLogin.body));
    stdCustomerToken = stdLogin.body.accessToken;
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      if (createdInquiryIds.length) {
        await prisma.commercialInquiry.deleteMany({ where: { id: { in: createdInquiryIds } } });
      }
      if (salesUserId) {
        await prisma.userNotification.deleteMany({ where: { userAccountId: salesUserId } });
      }
      await prisma.userAccount.deleteMany({ where: { email: { endsWith: `${stamp}@test.local` } } });
      const custIds = [vipCustomerId, stdCustomerId].filter(Boolean);
      if (custIds.length) {
        await prisma.customer.deleteMany({ where: { id: { in: custIds } } });
      }
    }
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    await disconnectPrisma();
  });

  it('VIP Fast Track inquiry in DRAFT sends to Sales as DIRECT_ORDER without calling submitInquiry or throwing WRONG_WORKFLOW_FOR_ACTION', async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-VIP`,
        customerId: `C-VIP-${stamp}`,
        customerMasterId: vipCustomerId,
        customerName: `VIP Customer ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        commercialMetadata: {
          inquiryProcessCode: 'VIP_FAST_TRACK',
          inquiryProcessSource: 'CUSTOMER_OVERRIDE',
          // The customer approves what Calculate priced.
          portalLifecycle: 'NOT_SUBMITTED',
        },
        lines: {
          create: [
            {
              lineNumber: 1,
              cableDescription: 'Cu / XLPE / PVC 0.6/1 kV 4X16 mm2',
              requestedQuantity: 2,
            },
          ],
        },
      },
    });
    createdInquiryIds.push(inquiry.id);

    const res = await json(base, `/api/inquiries/${inquiry.id}/send-to-sales`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vipCustomerToken}` },
      body: JSON.stringify({ fulfillmentType: 'DIRECT_ORDER' }),
    });

    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.alreadySent, false);
    assert.notEqual(res.body.code, 'WRONG_WORKFLOW_FOR_ACTION');
    // Post-T1 (D-A): VIP inquiry stays DRAFT until quotation Issue; submitInquiry must not run.
    assert.equal(res.body.inquiry.status, 'DRAFT');
    assert.equal(res.body.inquiry.commercialMetadata.submittedToSales, true);
    assert.equal(res.body.inquiry.commercialMetadata.requestedFulfillmentType, 'DIRECT_ORDER');
    assert.equal(res.body.inquiry.commercialMetadata.productionStatus, 'AWAITING_SALES_SIGN_OFF');
  });

  it('a VIP inquiry that was never calculated cannot be sent to Sales', async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-VIPNC`,
        customerId: `C-VIP-${stamp}`,
        customerMasterId: vipCustomerId,
        customerName: `VIP Customer ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' },
        lines: { create: [{ lineNumber: 1, cableDescription: 'Cu / XLPE / PVC 0.6/1 kV 4X16 mm2', requestedQuantity: 2 }] },
      },
    });
    createdInquiryIds.push(inquiry.id);
    const res = await json(base, `/api/inquiries/${inquiry.id}/send-to-sales`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vipCustomerToken}` },
      body: JSON.stringify({ fulfillmentType: 'DIRECT_ORDER' }),
    });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.match(String(res.body.error || ''), /Calculate the inquiry first/);
  });

  it('Standard Workflow inquiry in DRAFT still executes submitInquiry and transitions to SUBMITTED', async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-STD`,
        customerId: `C-STD-${stamp}`,
        customerMasterId: stdCustomerId,
        customerName: `Standard Customer ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        commercialMetadata: {
          inquiryProcessCode: 'STANDARD_WORKFLOW',
          inquiryProcessSource: 'CUSTOMER_OVERRIDE',
          copperPriceRate: 9500,
          aluminiumPriceRate: 2600,
        },
        lines: {
          create: [
            {
              lineNumber: 1,
              cableDescription: 'Standard Custom Cable Request',
              requestedQuantity: 1,
              attachments: {
                create: [
                  {
                    kind: 'TECHNICAL_OFFER',
                    fileName: 'tds.pdf',
                    mimeType: 'application/pdf',
                    byteSize: 16,
                    source: 'MANUAL_UPLOAD',
                    content: Buffer.from('%PDF-1.4\n%test\n'),
                  },
                ],
              },
            },
          ],
        },
      },
    });
    createdInquiryIds.push(inquiry.id);

    const res = await json(base, `/api/inquiries/${inquiry.id}/send-to-sales`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stdCustomerToken}` },
      body: JSON.stringify({ fulfillmentType: 'DIRECT_ORDER' }),
    });

    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.alreadySent, false);
    assert.equal(res.body.inquiry.status, 'SUBMITTED');
    assert.equal(res.body.inquiry.commercialMetadata.submittedToSales, true);
    assert.equal(res.body.inquiry.commercialMetadata.requestedFulfillmentType, 'DIRECT_ORDER');
  });
});
