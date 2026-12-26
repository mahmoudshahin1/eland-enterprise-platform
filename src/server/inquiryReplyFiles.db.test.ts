/**
 * R13-5 review: the inquiry reply (Sales GET, customer GET) lists files by the same rule as the file list.
 * Local test database only; the rows this test creates are removed at the end.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { inquiryFileViewerOf } from '../domain/inquiryFileVisibility';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { signTestToken, type RequestActor } from './auth';
import { calculateInquiryCost, getInquiryById, listInquiryAttachments, reorderInquiryLines } from './commercialRepository';
import { inquiriesRouter } from './commercialRoutes';
import { customerPortalRouter } from './customerPortalRoutes';
import { getPrisma } from './db';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

function listen(app: express.Express): Promise<{ server: http.Server; base: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, base: `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}` });
    });
  });
}

function internal(key: string, role: string): RequestActor {
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def, `${role} is in the role catalog`);
  const codes = role === 'SYSTEM_ADMINISTRATOR' ? PERMISSION_CATALOG.map(permissionCode) : PERMISSION_CATALOG.filter(def!.permissionFilter!).map(permissionCode);
  return {
    id: `u-irf-${key}`,
    name: `IRF ${key}`,
    email: `irf-${key}@energya.com`,
    userType: 'internal',
    role,
    roles: [role],
    permissionCodes: codes,
    permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
  };
}

describe('R13-5: the inquiry reply lists files by the same rule as the file list', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `IRF${Date.now().toString(36)}`;
  const rep = internal('rep', 'SALES_REPRESENTATIVE');
  const admin = internal('admin', 'SYSTEM_ADMINISTRATOR');
  const customer: RequestActor = { id: `u-irf-cust`, name: 'IRF customer', email: 'irf-cust@customer.test', userType: 'customer', customerId: `CUST-${stamp}` };
  let inquiryId = '';
  let listening: { server: http.Server; base: string };
  const FILES = { internal: 'internal-note.txt', toShared: 'to-drawing.txt', salesShared: 'sales-file.txt' };

  before(async () => {
    const prisma = getPrisma()!;
    const number = `INQ-${stamp}`;
    const row = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: customer.customerId!,
        customerName: 'IRF Owner',
        projectName: `P-${stamp}`,
        inquiryGroupKey: number,
        status: 'DRAFT',
        incoterms: 'FOB',
        createdBy: rep.name,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' },
        lines: { create: [{ lineNumber: 1, materialNumber: null, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
    });
    inquiryId = row.id;
    const add = (fileName: string, visibility: string, uploadedByDepartment: string) =>
      prisma.commercialInquiryAttachment.create({ data: { inquiryId, fileName, mimeType: 'text/plain', byteSize: 3, content: Buffer.from('abc'), visibility, uploadedByDepartment, uploadedBy: 'test' } });
    await add(FILES.internal, 'INTERNAL', 'TECHNICAL_OFFICE');
    await add(FILES.toShared, 'SALES_AND_CUSTOMER', 'TECHNICAL_OFFICE');
    await add(FILES.salesShared, 'SALES_AND_CUSTOMER', 'SALES');
    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/customer', customerPortalRouter);
    listening = await listen(app);
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => listening.server.close((err) => (err ? reject(err) : resolve())));
    const prisma = getPrisma();
    if (prisma && inquiryId) {
      // Only the rows this test made (stamped).
      await prisma.commercialQuotation.deleteMany({ where: { inquiryId } });
      await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId } });
      await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId } });
      await prisma.commercialInquiry.deleteMany({ where: { id: inquiryId } });
    }
  });

  async function get(path: string, who: RequestActor) {
    const res = await fetch(`${listening.base}${path}`, { headers: { Authorization: `Bearer ${signTestToken(who)}` } });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as { inquiry?: { attachments?: Array<{ id: string; fileName: string }> } } };
  }
  const replyFiles = async (path: string, who: RequestActor) => {
    const res = await get(path, who);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.inquiry!.attachments!;
  };
  const listFiles = (who: RequestActor) => listInquiryAttachments(inquiryId, who);
  const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
  const names = (rows: Array<{ fileName: string }>) => rows.map((r) => r.fileName).sort();

  it('positive: the Sales reply holds the same files as the file list (the shared files, never the Internal one)', async () => {
    const reply = await replyFiles(`/api/inquiries/${inquiryId}`, rep);
    assert.deepEqual(names(reply), [FILES.salesShared, FILES.toShared].sort());
    assert.deepEqual(ids(reply), ids(await listFiles(rep)));
  });

  it('positive: staff (Admin) see every file in the reply, as in the file list', async () => {
    const reply = await replyFiles(`/api/inquiries/${inquiryId}`, admin);
    assert.deepEqual(names(reply), [FILES.internal, FILES.salesShared, FILES.toShared].sort());
    assert.deepEqual(ids(reply), ids(await listFiles(admin)));
  });

  it('customer reply: a Technical Office file waits for Sales to issue; the Internal file never shows; the reply equals the file list both times', async () => {
    const before = await replyFiles(`/api/customer/inquiries/${inquiryId}`, customer);
    assert.deepEqual(names(before), [FILES.salesShared]);
    assert.deepEqual(ids(before), ids(await listFiles(customer)));
    const prisma = getPrisma()!;
    await prisma.commercialQuotation.create({ data: { quotationNumber: `QUO-${stamp}`, inquiryId, customerId: customer.customerId!, customerName: 'IRF Owner', status: 'DRAFT', issuedAt: new Date() } });
    const after = await replyFiles(`/api/customer/inquiries/${inquiryId}`, customer);
    assert.deepEqual(names(after), [FILES.salesShared, FILES.toShared].sort());
    assert.ok(!names(after).includes(FILES.internal));
    assert.deepEqual(ids(after), ids(await listFiles(customer)));
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId } });
  });

  it('the other replies that go back to the Sales screen carry the same files as the file list: reorder the cables and Calculate', async () => {
    const lineId = (await getPrisma()!.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId } })).id;
    // Owner decision (26 Dec): on an ordinary quotation Sales does not move the cables; on a VIP inquiry it still does.
    await assert.rejects(reorderInquiryLines(inquiryId, [lineId], rep), /The Technical Office adds and changes the cables/);
    const process = (inquiryProcessCode: string) => getPrisma()!.commercialInquiry.update({ where: { id: inquiryId }, data: { commercialMetadata: { inquiryProcessCode } } });
    await process('VIP_FAST_TRACK');
    const reordered = (await reorderInquiryLines(inquiryId, [lineId], rep)) as { attachments: Array<{ id: string; fileName: string }> };
    assert.deepEqual(names(reordered.attachments), [FILES.salesShared, FILES.toShared].sort(), 'not an empty list, and not the Internal file');
    assert.deepEqual(ids(reordered.attachments), ids(await listFiles(rep)));
    await process('STANDARD_WORKFLOW');
    const calculated = await calculateInquiryCost(inquiryId, rep).then((r) => r, (e: Error) => e);
    if (calculated instanceof Error) {
      // The fixture cable has no costing data; the reply of a refused calculation carries no inquiry. Say so rather than pass quietly.
      assert.fail(`calculateInquiryCost refused the fixture: ${calculated.message}`);
    }
    const inquiry = (calculated as { inquiry?: { attachments: Array<{ id: string; fileName: string }> } }).inquiry ?? (calculated as unknown as { attachments: Array<{ id: string; fileName: string }> });
    assert.deepEqual(ids(inquiry.attachments), ids(await listFiles(rep)));
  });

  it('negative: a reader who is given no viewer gets no files at all (it fails closed), and the viewer comes from the actor', async () => {
    assert.deepEqual((await getInquiryById(inquiryId))!.attachments, []);
    assert.equal(inquiryFileViewerOf(rep), 'SALES');
    assert.equal(inquiryFileViewerOf(customer), 'CUSTOMER');
    assert.equal(inquiryFileViewerOf(admin), 'STAFF');
    assert.deepEqual(names((await getInquiryById(inquiryId, 'SALES'))!.attachments), [FILES.salesShared, FILES.toShared].sort());
  });
});
