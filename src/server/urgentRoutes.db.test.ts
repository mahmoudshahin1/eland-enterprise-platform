import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import PDFDocument from 'pdfkit';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken, type RequestActor } from './auth';
import { quotationFlowRouter } from './quotationFlowRoutes';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, joinSalesTeam, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

function pdfWithPages(pages: number): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ compress: false, autoFirstPage: false });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    for (let i = 0; i < pages; i += 1) {
      doc.addPage();
      doc.text(`Page ${i + 1}`);
    }
    doc.end();
  });
}

/**
 * R13-5 routes, through HTTP with a real signed-in session: Urgent state/request/decision, the manager's list, the
 * files of the quotation with their visibility, the combined Technical Offer PDF, and the region coverage warning.
 * Local test database only.
 */
describe('R13-5 routes (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `UR5${Date.now().toString(36)}`;
  let server: Server;
  let base = '';
  let masters: CostableMasters | null = null;
  const people: Record<string, RequestActor> = {};
  const tokens: Record<string, string> = {};
  let inquiryId = '';
  let lineIds: string[] = [];

  async function tokenFor(actor: RequestActor) {
    const session = await getPrisma()!.userSession.create({ data: { userId: actor.id!, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) } });
    return signTestToken({ id: actor.id!, name: actor.name!, email: actor.email ?? undefined, userType: 'internal', sessionId: session.id });
  }

  const call = (method: string, path: string, who: string | null, body?: unknown) =>
    fetch(`${base}/api/quotation-flow${path}`, {
      method,
      headers: { ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.sales2 = await testPerson(stamp, 'sales2', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.manager = await testPerson(stamp, 'mgr', 'SALES_MANAGER');
    people.admin = await testPerson(stamp, 'admin', 'SYSTEM_ADMINISTRATOR');
    await joinSalesTeam(stamp, people.manager, 'LOCAL');
    for (const key of Object.keys(people)) tokens[key] = await tokenFor(people[key]);
    masters = await seedCostableMasters(stamp);
    ({ inquiryId, lineIds } = await quotationWithCosting(
      stamp,
      'ROUTES',
      [
        { materialNumber: masters.material, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
        { materialNumber: masters.material, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] },
      ],
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true, stopBeforeRelease: true }
    ));
    const app = express();
    app.use(express.json({ limit: '70mb' }));
    app.use('/api/quotation-flow', quotationFlowRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((resolve) => server?.close(resolve));
    const prisma = getPrisma()!;
    const ids = (await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { contains: stamp } }, select: { id: true } })).map((i) => i.id);
    await prisma.inquiryUrgentRequest.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLine: { inquiryId: { in: ids } } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    const users = (await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } })).map((u) => u.id);
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: users } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: users } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('negative: every route needs a signed-in staff user', async () => {
    assert.equal((await call('GET', `/quotations/${inquiryId}/urgent`, null)).status, 401);
    assert.equal((await call('GET', '/urgent-requests', null)).status, 401);
    assert.equal((await call('GET', '/region-coverage', null)).status, 401);
  });

  it('the Sales owner asks (422 without a reason), the manager lists and decides, the requester and a rep cannot', async () => {
    assert.equal((await call('POST', `/quotations/${inquiryId}/urgent`, 'sales', { reason: '  ' })).status, 422);
    assert.equal((await call('POST', `/quotations/${inquiryId}/urgent`, 'engineer', { reason: 'rush' })).status, 403);
    assert.equal((await call('POST', `/quotations/${inquiryId}/urgent`, 'sales2', { reason: 'rush' })).status, 403);
    const asked = await call('POST', `/quotations/${inquiryId}/urgent`, 'sales', { reason: 'The tender closes on Thursday' });
    assert.equal(asked.status, 200);
    const state = (await asked.json()) as { request: { id: string; status: string } };
    assert.equal(state.request.status, 'PENDING');
    assert.equal((await call('POST', `/quotations/${inquiryId}/urgent`, 'sales', { reason: 'again' })).status, 403);

    const mine = (await (await call('GET', '/urgent-requests', 'manager')).json()) as { requests: Array<{ inquiryId: string }> };
    assert.ok(mine.requests.some((r) => r.inquiryId === inquiryId));
    assert.equal((await call('GET', '/urgent-requests', 'sales')).status, 200, 'a rep is Sales, so the call works, and lists nothing');
    assert.deepEqual(((await (await call('GET', '/urgent-requests', 'sales')).json()) as { requests: unknown[] }).requests, []);
    assert.equal((await call('GET', '/urgent-requests', 'engineer')).status, 403);

    const decide = (who: string, body: unknown) => call('POST', `/quotations/${inquiryId}/urgent/${state.request.id}/decision`, who, body);
    assert.equal((await decide('sales', { approve: true })).status, 403, 'the requester');
    assert.equal((await decide('sales2', { approve: true })).status, 403);
    assert.equal((await decide('admin', { approve: true })).status, 403, 'Admin where the region has a manager');
    assert.equal((await decide('manager', { approve: false })).status, 422, 'a rejection needs a reason');
    const done = await decide('manager', { approve: true });
    assert.equal(done.status, 200);
    assert.equal(((await done.json()) as { request: { status: string } }).request.status, 'APPROVED');
    assert.equal((await decide('manager', { approve: true })).status, 409, 'already decided');
  });

  it('combined Technical Offer: preview, save (the Technical Office), Sales cannot; everyone who reads the quotation reads the file', async () => {
    const pdf = await pdfWithPages(4);
    const body = { fileName: 'offer.pdf', mimeType: 'application/pdf', contentBase64: pdf.toString('base64') };
    assert.equal((await call('POST', `/quotations/${inquiryId}/technical-offer/combined`, 'sales', body)).status, 403);
    const preview = await call('POST', `/quotations/${inquiryId}/technical-offer/combined/preview`, 'engineer', body);
    assert.equal(preview.status, 200);
    const plan = (await preview.json()) as { pageCount: number; ranges: Array<{ from: number; to: number }> };
    assert.equal(plan.pageCount, 4);
    assert.deepEqual(plan.ranges.map((r) => [r.from, r.to]), [[1, 2], [3, 4]]);
    const notPdf = await call('POST', `/quotations/${inquiryId}/technical-offer/combined`, 'engineer', { fileName: 'x.pdf', contentBase64: Buffer.from('PK nope').toString('base64') });
    assert.equal(notPdf.status, 422);
    const saved = await call('POST', `/quotations/${inquiryId}/technical-offer/combined`, 'engineer', body);
    assert.equal(saved.status, 200);
    const info = (await (await call('GET', `/quotations/${inquiryId}/technical-offer/combined`, 'sales')).json()) as { combined: { fileName: string; attachmentId: string; lineId: string; lines: unknown[] } | null };
    assert.equal(info.combined?.fileName, 'offer.pdf');
    assert.equal(info.combined?.lines.length, 2);
    const download = await call('GET', `/quotations/${inquiryId}/technical/lines/${info.combined!.lineId}/technical-offer/${info.combined!.attachmentId}`, 'sales');
    assert.equal(download.status, 200);
    assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    assert.ok(lineIds.length === 2);
  });

  it('files: the Technical Office adds INTERNAL and shared files; Sales reads only the shared one; Sales cannot add here', async () => {
    const file = (name: string, visibility: string) => ({ fileName: name, mimeType: 'text/plain', contentBase64: Buffer.from(name).toString('base64'), visibility });
    assert.equal((await call('POST', `/quotations/${inquiryId}/files`, 'sales', file('s.txt', 'SALES_AND_CUSTOMER'))).status, 403);
    assert.equal((await call('POST', `/quotations/${inquiryId}/files`, 'engineer', file('bad.txt', 'EVERYONE'))).status, 400);
    const internal = await call('POST', `/quotations/${inquiryId}/files`, 'engineer', file('internal.txt', 'INTERNAL'));
    assert.equal(internal.status, 201);
    const internalId = ((await internal.json()) as { file: { id: string } }).file.id;
    assert.equal((await call('POST', `/quotations/${inquiryId}/files`, 'engineer', file('shared.txt', 'SALES_AND_CUSTOMER'))).status, 201);
    const names = async (who: string) => ((await (await call('GET', `/quotations/${inquiryId}/files`, who)).json()) as { files: Array<{ fileName: string }> }).files.map((f) => f.fileName).sort();
    assert.deepEqual(await names('engineer'), ['internal.txt', 'request.txt', 'shared.txt']);
    assert.deepEqual(await names('sales'), ['request.txt', 'shared.txt']);
    assert.equal((await call('GET', `/quotations/${inquiryId}/files/${internalId}`, 'sales')).status, 404, 'hidden like a file that is not there');
    assert.equal((await call('GET', `/quotations/${inquiryId}/files/${internalId}`, 'engineer')).status, 200);
    assert.equal((await call('DELETE', `/quotations/${inquiryId}/files/${internalId}`, 'sales')).status, 403, 'Sales is not a file writer here');
    assert.equal((await call('DELETE', `/quotations/${inquiryId}/files/${internalId}`, 'costing')).status, 409, 'Costing does not own it while the Technical Office does');
    assert.equal((await call('DELETE', `/quotations/${inquiryId}/files/${internalId}`, 'engineer')).status, 200);
  });

  it('region coverage: only an administrator reads it', async () => {
    assert.equal((await call('GET', '/region-coverage', 'admin')).status, 200);
    assert.equal((await call('GET', '/region-coverage', 'sales')).status, 403);
    assert.equal((await call('GET', '/region-coverage', 'manager')).status, 403);
  });
});
