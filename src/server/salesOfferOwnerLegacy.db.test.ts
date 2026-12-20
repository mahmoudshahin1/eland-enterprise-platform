import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { createInquiry, createQuotationFromInquiry, createQuotationRevision } from './commercialRepository';
import { approveAndReleaseQuotation } from './commercialCommitmentRepository';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { signTestToken, type RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import { testPerson } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * B3 on the legacy quotation paths (review finding 3): on a Sales quotation another Sales representative is refused
 * (403) the legacy Create draft (POST /api/inquiries/:id/quotation, POST /api/quotations), the legacy Revise
 * (POST /api/quotations/:id/versions, a new offer draft) and Approve and release as a direct order (it creates the
 * Sales Order), and nothing is written. The owner and a Sales manager keep them.
 */
describe('B3 legacy Create draft, Revise and approve-and-release DIRECT_ORDER', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `B3L${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let server: Server;
  let base = '';
  let otherToken = '';

  async function salesQuotation(name: string) {
    const created = await createInquiry({ customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, projectName: `${name} ${stamp}` }, people.owner);
    await getPrisma()!.commercialInquiryLine.create({
      data: { inquiryId: created.id, lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000, materialCost: 10 },
    });
    return created;
  }

  const offers = (inquiryId: string) => getPrisma()!.commercialQuotation.findMany({ where: { inquiryId }, orderBy: { versionNo: 'asc' } });

  const forbidden = (pattern: RegExp) => (err: Error & { code?: string; statusCode?: number }) => {
    assert.equal(err.code, 'FORBIDDEN');
    assert.equal(err.statusCode, 403);
    assert.match(err.message, pattern);
    return true;
  };

  async function post(path: string, body: unknown) {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${otherToken}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as { error?: string; code?: string } };
  }

  before(async () => {
    const prisma = getPrisma()!;
    await ensureIdentitySeed();
    for (const [code, prefix] of [['INQ_COMMERCIAL', 'INQ'], ['QUO_COMMERCIAL', 'QUO']] as const) {
      await prisma.numberSequence.upsert({
        where: { code },
        create: { code, name: code, prefix, format: '{PREFIX}{YY}-{#####}', nextSerial: 1, resetPolicy: 'YEARLY', moduleId: 'INQUIRY_QUOTATION' },
        update: {},
      });
    }
    people.owner = await testPerson(stamp, 'owner', 'SALES_REPRESENTATIVE');
    people.otherRep = await testPerson(stamp, 'other', 'SALES_REPRESENTATIVE');
    people.manager = await testPerson(stamp, 'mgr', 'SALES_MANAGER');
    const session = await prisma.userSession.create({
      data: { userId: people.otherRep.id!, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    otherToken = signTestToken({ ...people.otherRep, sessionId: session.id });
    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/quotations', quotationsRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const rows = await prisma.commercialInquiry.findMany({ where: { customerName: { contains: stamp } }, select: { id: true, inquiryNumber: true } });
    const ids = rows.map((r) => r.id);
    const quotes = await prisma.commercialQuotation.findMany({ where: { inquiryId: { in: ids } }, select: { id: true, quotationNumber: true, versionNo: true } });
    await prisma.auditEvent.deleteMany({
      where: { entityId: { in: [...ids, ...rows.map((r) => r.inquiryNumber), ...quotes.map((o) => `${o.quotationNumber}-V${o.versionNo}`)] } },
    });
    await prisma.commercialQuotationLine.deleteMany({ where: { quotationId: { in: quotes.map((o) => o.id) } } });
    await prisma.commercialQuotation.deleteMany({ where: { id: { in: quotes.map((o) => o.id) } } });
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    const userIds = Object.values(people).map((p) => p.id!);
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await disconnectPrisma();
  });

  it('legacy Create draft: another representative gets 403 (service and both routes) and no offer is made; the owner makes it', async () => {
    const inquiry = await salesQuotation('Create');
    await assert.rejects(createQuotationFromInquiry({ inquiryId: inquiry.id }, people.otherRep), forbidden(/can create the offer draft/));
    const byInquiry = await post(`/api/inquiries/${inquiry.id}/quotation`, {});
    assert.equal(byInquiry.status, 403);
    assert.equal(byInquiry.body.code, 'FORBIDDEN');
    const byQuotations = await post('/api/quotations', { inquiryId: inquiry.id });
    assert.equal(byQuotations.status, 403);
    assert.equal((await offers(inquiry.id)).length, 0, 'nothing written');
    const offer = await createQuotationFromInquiry({ inquiryId: inquiry.id }, people.owner);
    assert.equal(offer.versionNo, 1);
  });

  it('legacy Revise: another representative gets 403 (service and route) and no version is made; a Sales manager and the owner revise', async () => {
    const inquiry = await salesQuotation('Revise');
    const offer = await createQuotationFromInquiry({ inquiryId: inquiry.id }, people.owner);
    await assert.rejects(createQuotationRevision(offer.quotationNumber, {}, people.otherRep), forbidden(/can create the offer draft/));
    const route = await post(`/api/quotations/${encodeURIComponent(offer.quotationNumber)}/versions`, {});
    assert.equal(route.status, 403);
    assert.equal(route.body.code, 'FORBIDDEN');
    const still = await offers(inquiry.id);
    assert.deepEqual(still.map((o) => [o.versionNo, o.isCurrent, o.status]), [[1, true, offer.status]], 'nothing revised');
    assert.equal((await createQuotationRevision(offer.quotationNumber, {}, people.manager)).versionNo, 2);
    assert.equal((await createQuotationRevision(offer.quotationNumber, {}, people.owner)).versionNo, 3);
  });

  it('approve and release as a direct order: another representative is refused (403 UNAUTHORIZED) before anything is approved or ordered', async () => {
    const inquiry = await salesQuotation('Release');
    const offer = await createQuotationFromInquiry({ inquiryId: inquiry.id }, people.owner);
    const before = await getPrisma()!.commercialQuotation.findUniqueOrThrow({ where: { id: offer.id } });
    await assert.rejects(approveAndReleaseQuotation(offer.id, { fulfillmentType: 'DIRECT_ORDER' }, people.otherRep), (err: unknown) => {
      assert.ok(err instanceof DomainError);
      assert.equal(err.code, 'UNAUTHORIZED');
      assert.deepEqual(err.details, { reason: 'NOT_SALES_OWNER' });
      assert.match(err.message, /can create the Sales Order/);
      return true;
    });
    const afterRow = await getPrisma()!.commercialQuotation.findUniqueOrThrow({ where: { id: offer.id } });
    assert.deepEqual(
      [afterRow.commercialApprovalStatus, afterRow.fulfillmentType, afterRow.commerciallyApprovedAt, afterRow.quotationApprovedAt],
      [before.commercialApprovalStatus, before.fulfillmentType, before.commerciallyApprovedAt, before.quotationApprovedAt],
      'nothing approved'
    );
    assert.equal(await getPrisma()!.commercialCommitment.count({ where: { quotationId: offer.id } }), 0, 'no commitment');
    assert.equal(await getPrisma()!.epcSalesOrder.count({ where: { quotationId: offer.id } }), 0, 'no Sales Order');
  });
});
