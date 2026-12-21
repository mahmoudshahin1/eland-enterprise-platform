/**
 * R13-0 review round 3, item 4 (attachment visibility hardening): the bulk/aggregate inquiry read paths — not just
 * the dedicated per-attachment routes already covered by commercialRoutes.lineAttachmentScope.db.test.ts and
 * technicalSheetKindIsolation.db.test.ts — must also hide the Costing-only Technical Sheet
 * (COSTING_TECHNICAL_SHEET) from Sales and from the customer, through the single shared function
 * (lineAttachmentVisibility.ts, item 5) used by projectInquiryForActor.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import express from 'express';
import dotenv from 'dotenv';
import { getPrisma } from './db';
import { inquiriesRouter } from './commercialRoutes';
import { customerPortalRouter } from './customerPortalRoutes';
import { signTestToken, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { actorMaySeeCostingTechnicalSheet, visibleLineAttachments, withVisibleLineAttachments } from './lineAttachmentVisibility';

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
  const codes = role === 'SYSTEM_ADMINISTRATOR'
    ? PERMISSION_CATALOG.map(permissionCode)
    : PERMISSION_CATALOG.filter(def!.permissionFilter!).map(permissionCode);
  return {
    id: `u-lav-${key}`,
    name: `LAV ${key}`,
    email: `lav-${key}@energya.com`,
    userType: 'internal',
    role,
    roles: [role],
    permissionCodes: codes,
    permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean>,
  };
}

function customerActor(key: string, customerId: string): RequestActor {
  return { id: `u-lav-${key}`, name: `LAV ${key}`, email: `lav-${key}@customer.test`, userType: 'customer', customerId };
}

describe('lineAttachmentVisibility: the shared function itself', () => {
  const tech = { kind: 'COSTING_TECHNICAL_SHEET' };
  const offer = { kind: 'TECHNICAL_OFFER' };

  it('Technical Office, Costing and Admin may see the Technical Sheet; Sales and a customer may not', () => {
    assert.equal(actorMaySeeCostingTechnicalSheet(actorFor('to', 'TECHNICAL_OFFICE_ENGINEER')), true);
    assert.equal(actorMaySeeCostingTechnicalSheet(actorFor('costing', 'COSTING_USER')), true);
    assert.equal(actorMaySeeCostingTechnicalSheet(actorFor('admin', 'SYSTEM_ADMINISTRATOR')), true);
    assert.equal(actorMaySeeCostingTechnicalSheet(actorFor('sales', 'SALES_REPRESENTATIVE')), false);
    assert.equal(actorMaySeeCostingTechnicalSheet(customerActor('cust', 'CUST-1')), false);
  });

  it('visibleLineAttachments strips the Technical Sheet kind only for an actor who may not see it', () => {
    const sales = actorFor('sales2', 'SALES_REPRESENTATIVE');
    const admin = actorFor('admin2', 'SYSTEM_ADMINISTRATOR');
    assert.deepEqual(visibleLineAttachments(sales, [tech, offer]).map((a) => a.kind), ['TECHNICAL_OFFER']);
    assert.deepEqual(visibleLineAttachments(admin, [tech, offer]).map((a) => a.kind), ['COSTING_TECHNICAL_SHEET', 'TECHNICAL_OFFER']);
  });

  it('withVisibleLineAttachments maps every line of a record, and is a no-op for an actor who may see it', () => {
    const sales = actorFor('sales3', 'SALES_REPRESENTATIVE');
    const admin = actorFor('admin3', 'SYSTEM_ADMINISTRATOR');
    const record = { id: 'inq-1', lines: [{ id: 'l1', attachments: [tech, offer] }, { id: 'l2', attachments: [offer] }] };
    const forSales = withVisibleLineAttachments(sales, record);
    assert.deepEqual(forSales.lines[0].attachments.map((a: { kind: string }) => a.kind), ['TECHNICAL_OFFER']);
    assert.deepEqual(forSales.lines[1].attachments.map((a: { kind: string }) => a.kind), ['TECHNICAL_OFFER']);
    const forAdmin = withVisibleLineAttachments(admin, record);
    assert.equal(forAdmin, record, 'unchanged (same reference) when the actor may already see everything');
  });
});

describe('Bulk inquiry read paths hide the Technical Sheet from unauthorized actors (R13-0 review round 3, item 4)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LAV${Date.now().toString(36)}`;
  const people = {
    // Plain Technical Office / Costing roles have no COMMERCIAL:INQUIRY permission and cannot reach this generic
    // route family at all (see commercialRoutes.lineAttachmentScope.db.test.ts); Admin stands in for "an actor
    // flowActorRoles() flags as technicalOffice and costing, who can also reach this route".
    rep: actorFor('rep', 'SALES_REPRESENTATIVE'),
    admin: actorFor('admin', 'SYSTEM_ADMINISTRATOR'),
  };
  const customerOwner = customerActor('owner', `CUST-${stamp}-OWNER`);
  let inquiry = { id: '', lineId: '' };
  let listening: { server: http.Server; base: string };

  before(async () => {
    const prisma = getPrisma();
    if (!prisma) return;
    const number = `INQ-${stamp}`;
    const row = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: customerOwner.customerId!,
        customerName: 'LAV Owner',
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

    await prisma.commercialInquiryLineAttachment.create({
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
    await prisma.commercialInquiryLineAttachment.create({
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

    const app = express();
    app.use(express.json());
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/customer', customerPortalRouter);
    listening = await listen(app);
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => listening.server.close((err) => (err ? reject(err) : resolve())));
  });

  function request(path: string, who: RequestActor) {
    return fetch(`${listening.base}${path}`, { headers: { Authorization: `Bearer ${signTestToken(who)}` } }).then(
      async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) })
    );
  }

  it('a Sales representative reading the whole inquiry never sees the Technical Sheet on its line', async () => {
    const res = await request(`/api/inquiries/${inquiry.id}`, people.rep);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const line = res.body.inquiry.lines.find((l: { id: string }) => l.id === inquiry.lineId);
    const kinds = (line.attachments || []).map((a: { kind: string }) => a.kind);
    assert.ok(!kinds.includes('COSTING_TECHNICAL_SHEET'));
    assert.ok(kinds.includes('TECHNICAL_OFFER'));
  });

  it('an actor who may see the Technical Sheet (Admin) sees it on the same whole-inquiry read', async () => {
    const res = await request(`/api/inquiries/${inquiry.id}`, people.admin);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const line = res.body.inquiry.lines.find((l: { id: string }) => l.id === inquiry.lineId);
    const kinds = (line.attachments || []).map((a: { kind: string }) => a.kind);
    assert.ok(kinds.includes('COSTING_TECHNICAL_SHEET'));
  });

  it('the owning customer reading the whole inquiry through the customer portal never sees the Technical Sheet', async () => {
    const res = await request(`/api/customer/inquiries/${inquiry.id}`, customerOwner);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const line = res.body.inquiry.lines.find((l: { id: string }) => l.id === inquiry.lineId);
    const kinds = (line.attachments || []).map((a: { kind: string }) => a.kind);
    assert.ok(!kinds.includes('COSTING_TECHNICAL_SHEET'));
    assert.ok(kinds.includes('TECHNICAL_OFFER'));
  });
});
