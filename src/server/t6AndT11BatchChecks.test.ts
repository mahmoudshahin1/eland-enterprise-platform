import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { identityAuthRouter } from './identityAuthRoutes';
import { inquiriesRouter } from './commercialRoutes';
import { v2InquiryConfigurationRouter } from './v2InquiryConfigurationRoutes';
import { rfqIntakeRouter } from './rfqIntakeRoutes';
import { seedDevelopmentUsers } from './identityService';
import { hashPassword } from '../domain/passwordService';
import { HttpError } from '../api/httpClient';
import { executeInquirySubmitWithRecovery } from '../services/commercialInquiryApiService';
import { submitV2InquiryWithRecovery } from '../services/v2InquiryConfigurationApiService';
import { randomTestPassword } from './testCredentials';

const PW_T6T11 = randomTestPassword('T6T11');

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

describe('Phase 1 T6 and T11 checks', () => {
  const stamp = `T6T11${Date.now().toString(36)}`;
  const password = PW_T6T11;
  let server: http.Server;
  let base = '';
  let salesToken = '';
  let toEngineerUserId = '';
  let customerMasterId = '';
  const createdInquiryIds: string[] = [];
  const createdTcrNumbers: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    await seedDevelopmentUsers();
    const prisma = getPrisma()!;

    const salesEmail = `sales-${stamp}@test.local`;
    const toEmail = `to-${stamp}@test.local`;
    const passwordHash = await hashPassword(password);

    const salesRole = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES_MANAGER' } });
    const toRole = await prisma.role.findUniqueOrThrow({ where: { code: 'TECHNICAL_OFFICE_ENGINEER' } });

    await prisma.userAccount.create({
      data: {
        username: `sales-${stamp}`,
        email: salesEmail,
        fullName: 'T6 Sales User',
        passwordHash,
        userType: 'internal',
        isActive: true,
        status: 'ACTIVE',
        roles: { create: { roleId: salesRole.id } },
      },
    });
    const toUser = await prisma.userAccount.create({
      data: {
        username: `to-${stamp}`,
        email: toEmail,
        fullName: 'T6 TO Engineer',
        passwordHash,
        userType: 'internal',
        isActive: true,
        status: 'ACTIVE',
        roles: { create: { roleId: toRole.id } },
      },
    });
    toEngineerUserId = toUser.id;

    const customer = await prisma.customer.create({
      data: {
        code: `C-${stamp}`,
        name: `T6 Customer ${stamp}`,
        status: 'ACTIVE',
        defaultInquiryProcessCode: 'VIP_FAST_TRACK',
      },
    });
    customerMasterId = customer.id;

    const app = express();
    app.use(express.json());
    app.use('/api/auth', identityAuthRouter);
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/v2/inquiries', v2InquiryConfigurationRouter);
    app.use('/api/rfq-intake', rfqIntakeRouter);
    ({ server, base } = await listen(app));

    const login = await json(base, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: salesEmail, password }),
    });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    salesToken = login.body.accessToken;
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      if (createdTcrNumbers.length) {
        await prisma.technicalOfficeRequest.deleteMany({ where: { requestNumber: { in: createdTcrNumbers } } });
      }
      if (createdInquiryIds.length) {
        await prisma.commercialInquiry.deleteMany({ where: { id: { in: createdInquiryIds } } });
      }
      await prisma.userNotification.deleteMany({ where: { userAccountId: toEngineerUserId } });
      await prisma.customer.deleteMany({ where: { id: customerMasterId } });
      await prisma.userAccount.deleteMany({ where: { email: { endsWith: `${stamp}@test.local` } } });
    }
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    await disconnectPrisma();
  });

  it('T6a: rfq-intake commit with requestDesign notifies Technical Office engineers (CUSTOMER_TO_TO)', async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-RFQ`,
        customerId: `C-${stamp}`,
        customerMasterId,
        customerName: `T6 Customer ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        // The customer runs VIP: there Sales still adds cables (on an ordinary quotation it does not: owner decision, 26 Dec).
        commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' },
      },
    });
    createdInquiryIds.push(inquiry.id);

    const res = await json(base, `/api/rfq-intake/inquiries/${inquiry.id}/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        lines: [
          {
            lineNo: 1,
            text: 'Cu / XLPE 0.6/1 kV 4x50 mm2 custom request',
            quantity: 2,
            uom: 'KM',
            outcome: 'NEW',
            requestDesign: true,
          },
        ],
      }),
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const tcr = res.body.added?.[0]?.technicalOfficeRequest;
    assert.ok(tcr, 'expected technicalOfficeRequest number from rfq-intake commit');
    createdTcrNumbers.push(tcr);

    const notifs = await prisma.userNotification.findMany({
      where: { userAccountId: toEngineerUserId, eventCode: 'CUSTOMER_TO_TO' },
    });
    assert.ok(
      notifs.some((n) => n.title.includes(tcr) || n.message.includes(tcr)),
      `expected CUSTOMER_TO_TO notification mentioning ${tcr}, got ${JSON.stringify(notifs)}`
    );
  });

  it('T6b: V2 snapshot TECHNICALLY_VALID_NOT_MASTER notifies Technical Office engineers (CUSTOMER_TO_TO)', async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-V2`,
        customerId: `C-${stamp}`,
        customerMasterId,
        customerName: `T6 Customer ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'VIP_FAST_TRACK' },
        lines: {
          create: [{ lineNumber: 1, cableDescription: 'Custom V2 cable', requestedQuantity: 1 }],
        },
      },
      include: { lines: true },
    });
    createdInquiryIds.push(inquiry.id);
    const lineId = inquiry.lines[0].id;
    const beforeCount = await prisma.userNotification.count({
      where: { userAccountId: toEngineerUserId, eventCode: 'CUSTOMER_TO_TO' },
    });

    const snapRes = await json(base, `/api/v2/inquiries/${inquiry.id}/lines/${lineId}/snapshots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        selections: {
          selectionMode: 'TECHNICAL',
          family: 'UGC',
          voltageClass: 'MV',
          voltage: '6/10 kV (6.35/11 kV)',
          conductorMaterial: 'CU',
          conductorClass: 'Class 2 — Stranded',
          conductorSize: '120 mm²',
          cores: '1 Core',
          coresCount: 1,
          coreColors: { 1: 'Black' },
          insulation: 'XLPE',
          outerSemiConductor: 'Strippable',
          screenType: 'Copper Wire',
          screenCSA: '16 mm²',
          armour: 'No Armour',
          sheathing: 'MDPE',
          sheathingColor: 'Black',
          specialAdditives: ['UV Resistant'],
          cpr: 'No',
        },
        catalogSource: 'POSTGRESQL',
        catalogAuthoritative: true,
      }),
    });
    assert.equal(snapRes.status, 201, JSON.stringify(snapRes.body));
    assert.equal(
      snapRes.body.snapshot?.validationStatus,
      'TECHNICALLY_VALID_NOT_MASTER',
      `unexpected snapshot validationStatus: ${JSON.stringify(snapRes.body.snapshot)}`
    );
    const expectedTcr = `TCR-${inquiry.inquiryNumber}-L1`;
    createdTcrNumbers.push(expectedTcr);
    const afterNotifs = await prisma.userNotification.findMany({
      where: { userAccountId: toEngineerUserId, eventCode: 'CUSTOMER_TO_TO' },
    });
    assert.ok(afterNotifs.length > beforeCount, 'expected CUSTOMER_TO_TO notification count to increase');
    assert.ok(afterNotifs.some((n) => n.title.includes(expectedTcr) || n.message.includes(expectedTcr)));
  });

  it('T11: both submit routes return structured WRONG_WORKFLOW_FOR_ACTION (409) for VIP inquiries', async () => {
    const prisma = getPrisma()!;
    const inquiry = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-VIPSUB`,
        customerId: `C-${stamp}`,
        customerMasterId,
        customerName: `T6 Customer ${stamp}`,
        status: 'DRAFT',
        currency: 'USD',
        isCurrent: true,
        versionNo: 1,
        commercialMetadata: {
          workflowChannel: 'V2_CONFIGURATION',
          inquiryProcessCode: 'VIP_FAST_TRACK',
          inquiryProcessSource: 'CUSTOMER_OVERRIDE',
        },
        lines: { create: [{ lineNumber: 1, cableDescription: 'VIP line', requestedQuantity: 1 }] },
      },
    });
    createdInquiryIds.push(inquiry.id);

    const legacyRes = await json(base, `/api/inquiries/${inquiry.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesToken}` },
    });
    assert.equal(legacyRes.status, 409);
    assert.equal(legacyRes.body.code, 'WRONG_WORKFLOW_FOR_ACTION');
    assert.equal(legacyRes.body.correctAction, 'CALCULATE');

    const v2Res = await json(base, `/api/v2/inquiries/${inquiry.id}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesToken}` },
    });
    assert.equal(v2Res.status, 409);
    assert.equal(v2Res.body.code, 'WRONG_WORKFLOW_FOR_ACTION');
    assert.equal(v2Res.body.correctAction, 'CALCULATE');
  });

  it('T11: frontend submit recovery refreshes inquiry instead of surfacing raw error on WRONG_WORKFLOW_FOR_ACTION', async () => {
    let refreshed = 0;
    const notes: string[] = [];
    const wrongWorkflowErr = new HttpError('SUBMIT is only available for Standard Workflow inquiries.', {
      status: 409,
      error: 'SUBMIT is only available for Standard Workflow inquiries.',
      code: 'WRONG_WORKFLOW_FOR_ACTION',
      body: { code: 'WRONG_WORKFLOW_FOR_ACTION', correctAction: 'CALCULATE' },
    });

    const outcome = await executeInquirySubmitWithRecovery({
      submit: async () => {
        throw wrongWorkflowErr;
      },
      refreshInquiry: async () => {
        refreshed += 1;
      },
      onWrongWorkflow: () => {
        notes.push('refreshed');
      },
    });
    assert.deepEqual(outcome, { submitted: false, refreshed: true });
    assert.equal(refreshed, 1);
    assert.deepEqual(notes, ['refreshed']);
    assert.equal(typeof submitV2InquiryWithRecovery, 'function');
  });
});
