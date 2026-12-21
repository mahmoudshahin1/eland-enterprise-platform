/**
 * R13-0 rule 9: the generic line-attachment routes (list/POST/GET-by-id/DELETE under
 * /api/inquiries/:id/lines/:lineId/attachments) must (a) refuse a line that is not actually on the named inquiry,
 * (b) apply the same inquiry-ownership check as the rest of the inquiry, and (c) hide the Costing-only Technical
 * Sheet (COSTING_TECHNICAL_SHEET) from everyone but Technical Office / TO manager / Costing / Admin, including on
 * upload and on a direct-by-id download or delete.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { getPrisma } from './db';
import { inquiriesRouter } from './commercialRoutes';
import { signTestToken, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';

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

function actorFor(key: string, role: string): RequestActor {
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def, `${role} is in the role catalog`);
  // SYSTEM_ADMINISTRATOR has no permissionFilter: it is granted every permission directly (see identityService.ts).
  const codes = role === 'SYSTEM_ADMINISTRATOR'
    ? PERMISSION_CATALOG.map(permissionCode)
    : PERMISSION_CATALOG.filter(def!.permissionFilter!).map(permissionCode);
  return {
    id: `u-las-${key}`,
    name: `LAS ${key}`,
    email: `las-${key}@energya.com`,
    userType: 'internal',
    role,
    roles: [role],
    permissionCodes: codes,
    permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
  };
}

function customerActor(key: string, customerId: string): RequestActor {
  return { id: `u-las-${key}`, name: `LAS ${key}`, email: `las-${key}@customer.test`, userType: 'customer', customerId };
}

describe('Generic line-attachment routes: line binding, ownership and Technical Sheet kind scoping (R13-0 rule 9)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LAS${Date.now().toString(36)}`;
  const people = {
    rep: actorFor('rep', 'SALES_REPRESENTATIVE'),
    // A plain Technical Office engineer cannot reach the generic inquiry routes at all (a pre-existing, unrelated
    // restriction — assertCanManageInquiry refuses non-manager engineers); the manager role is this suite's stand-in
    // for "Technical Office" in rule 9's allowlist, which flowActorRoles(actor).technicalOffice also covers.
    techOffice: actorFor('to', 'TECHNICAL_OFFICE_MANAGER'),
    // A plain Costing role (COSTING_USER/COSTING_MANAGER) has no COMMERCIAL:INQUIRY permission at all, so it cannot
    // reach these generic inquiry routes either (same pre-existing, unrelated restriction as above) — Costing's
    // Technical Sheet access is exercised through the dedicated Technical Office/Costing screens (rule 8), not here.
    // Admin stands in for "Costing or Technical Office" in this suite, since flowActorRoles(admin) sets both flags
    // and Admin does reach the generic route.
    costing: actorFor('admin2', 'SYSTEM_ADMINISTRATOR'),
  };
  const customerOwner = customerActor('owner', `CUST-${stamp}-OWNER`);
  const customerOther = customerActor('other', `CUST-${stamp}-OTHER`);
  let inquiry = { id: '', lineId: '' };
  let otherInquiryLineId = '';
  let techSheetAttachmentId = '';
  let techOfferAttachmentId = '';
  let listening: { server: http.Server; base: string };

  before(async () => {
    const prisma = getPrisma();
    if (!prisma) return;
    const number = `INQ-${stamp}`;
    const row = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: customerOwner.customerId!,
        customerName: 'LAS Owner',
        projectName: `P-${stamp}`,
        inquiryGroupKey: number,
        status: 'DRAFT',
        incoterms: 'FOB',
        createdBy: people.rep.name,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' },
        lines: { create: [{ lineNumber: 1, materialNumber: null, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
      include: { lines: true },
    });
    inquiry = { id: row.id, lineId: row.lines[0].id };

    const otherNumber = `INQ-${stamp}-OTHER`;
    const otherRow = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: otherNumber,
        customerId: `CUST-${stamp}-UNRELATED`,
        customerName: 'LAS Unrelated',
        projectName: `P-${stamp}-other`,
        inquiryGroupKey: otherNumber,
        status: 'DRAFT',
        incoterms: 'FOB',
        createdBy: people.rep.name,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' },
        lines: { create: [{ lineNumber: 1, materialNumber: null, cableDescription: 'NYY 4x16', requestedLengthMeters: 500 }] },
      },
      include: { lines: true },
    });
    otherInquiryLineId = otherRow.lines[0].id;

    const techSheet = await prisma.commercialInquiryLineAttachment.create({
      data: {
        inquiryLineId: inquiry.lineId,
        kind: 'COSTING_TECHNICAL_SHEET',
        fileName: 'tech-sheet.pdf',
        mimeType: 'application/pdf',
        byteSize: 4,
        content: Buffer.from('TS01'),
        source: 'MANUAL_UPLOAD',
      },
    });
    techSheetAttachmentId = techSheet.id;

    const techOffer = await prisma.commercialInquiryLineAttachment.create({
      data: {
        inquiryLineId: inquiry.lineId,
        kind: 'TECHNICAL_OFFER',
        fileName: 'tech-offer.pdf',
        mimeType: 'application/pdf',
        byteSize: 4,
        content: Buffer.from('TO01'),
        source: 'MANUAL_UPLOAD',
      },
    });
    techOfferAttachmentId = techOffer.id;

    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    listening = await listen(app);
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => listening.server.close((err) => (err ? reject(err) : resolve())));
  });

  function request(path: string, who: RequestActor, method = 'GET', body?: unknown) {
    return fetch(`${listening.base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signTestToken(who)}`, 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : method === 'POST' ? '{}' : undefined,
    }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) }));
  }

  it('404s when the line does not belong to the named inquiry', async () => {
    const res = await request(`/api/inquiries/${inquiry.id}/lines/${otherInquiryLineId}/attachments`, people.rep);
    assert.equal(res.status, 404);
  });

  it('403s a customer who does not own the inquiry', async () => {
    const res = await request(`/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments`, customerOther);
    assert.equal(res.status, 403);
  });

  it('a customer who owns the inquiry may list attachments, but never sees the Technical Sheet', async () => {
    const res = await request(`/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments`, customerOwner);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const kinds = res.body.attachments.map((a: { kind: string }) => a.kind);
    assert.ok(kinds.includes('TECHNICAL_OFFER'));
    assert.ok(!kinds.includes('COSTING_TECHNICAL_SHEET'));
  });

  it('a Sales representative never sees the Technical Sheet in the list, Technical Office and Costing do', async () => {
    const repList = await request(`/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments`, people.rep);
    assert.equal(repList.status, 200);
    assert.ok(!repList.body.attachments.map((a: { kind: string }) => a.kind).includes('COSTING_TECHNICAL_SHEET'));

    for (const privileged of [people.techOffice, people.costing]) {
      const res = await request(`/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments`, privileged);
      assert.equal(res.status, 200);
      assert.ok(res.body.attachments.map((a: { kind: string }) => a.kind).includes('COSTING_TECHNICAL_SHEET'));
    }
  });

  it('a Sales representative gets 404 downloading the Technical Sheet by id; Technical Office and Costing can', async () => {
    const repDownload = await request(
      `/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments/${techSheetAttachmentId}`,
      people.rep
    );
    assert.equal(repDownload.status, 404);

    for (const privileged of [people.techOffice, people.costing]) {
      const res = await fetch(
        `${listening.base}/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments/${techSheetAttachmentId}`,
        { headers: { Authorization: `Bearer ${signTestToken(privileged)}` } }
      );
      assert.equal(res.status, 200);
    }
  });

  it('every actor may download the Technical Offer by id (not the Costing-only kind)', async () => {
    const res = await fetch(
      `${listening.base}/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments/${techOfferAttachmentId}`,
      { headers: { Authorization: `Bearer ${signTestToken(people.rep)}` } }
    );
    assert.equal(res.status, 200);
  });

  it('only Technical Office may POST a Technical Sheet kind through the generic route', async () => {
    const forbidden = await request(`/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments`, people.rep, 'POST', {
      kind: 'COSTING_TECHNICAL_SHEET',
      fileName: 'sneaky.pdf',
      mimeType: 'application/pdf',
      contentBase64: Buffer.from('X').toString('base64'),
    });
    assert.equal(forbidden.status, 403);
  });

  it('a Sales representative cannot delete the Technical Sheet through the generic route (404, hidden kind)', async () => {
    const res = await request(
      `/api/inquiries/${inquiry.id}/lines/${inquiry.lineId}/attachments/${techSheetAttachmentId}`,
      people.rep,
      'DELETE'
    );
    assert.equal(res.status, 404);
    const prisma = getPrisma()!;
    const stillThere = await prisma.commercialInquiryLineAttachment.findUnique({ where: { id: techSheetAttachmentId } });
    assert.ok(stillThere, 'the Technical Sheet was not deleted by the refused request');
  });
});
