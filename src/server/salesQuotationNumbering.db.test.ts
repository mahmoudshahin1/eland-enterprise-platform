import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { createInquiry, createInquiryRevision, listInquiries } from './commercialRepository';
import { copyInquiryAsNew } from './inquiryPortalLifecycleRepository';
import { allocateNextNumber } from './numberSequenceService';
import { getQuotationFlow, listSalesQuotationFlows, runQuotationFlowAction } from './quotationFlowService';
import { quotationFlowRouter } from './quotationFlowRoutes';
import { renumberSalesQuotations } from './salesQuotationRenumber';
import { findInquiryIdByLegacyNumber } from './legacyInquiryNumber';
import { signTestToken, type RequestActor } from './auth';
import { legacyInquiryNumbers } from '../domain/salesQuotationNumber';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Item 6: Sales quotations are numbered QUO…, every version keeps the first number, Sales quotation and
 * commercial offer numbers never collide, old INQ numbers are renumbered once (VIP inquiries untouched)
 * and stay findable by search and by link.
 */
describe('Sales quotation numbers (item 6)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SQN${Date.now().toString(36)}`;
  const people: Record<string, RequestActor & { role?: string }> = {};
  const numbers: string[] = [];
  let server: Server;
  let base = '';
  let token = '';

  async function person(key: string, role: string) {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: roleRow.id } },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role], role };
  }

  /** A five-digit serial no other row uses in year 98 (the legacy rows live in a year nothing else numbers). */
  function serial() {
    return String(10000 + Math.floor(Math.random() * 80000));
  }

  async function legacyRow(data: {
    inquiryNumber: string;
    groupKey: string;
    display: string;
    versionNo?: number;
    isCurrent?: boolean;
    status?: 'DRAFT' | 'QUOTED';
    source?: string;
    extraMeta?: Record<string, unknown>;
    supersedesInquiryId?: string;
    noDisplay?: boolean;
  }) {
    numbers.push(data.inquiryNumber);
    return getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: data.inquiryNumber,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        projectName: `P-${stamp}-${data.inquiryNumber}`,
        inquiryGroupKey: data.groupKey,
        versionNo: data.versionNo ?? 1,
        isCurrent: data.isCurrent ?? true,
        status: data.status ?? 'DRAFT',
        createdBy: people.sales.name,
        supersedesInquiryId: data.supersedesInquiryId ?? null,
        commercialMetadata: {
          inquiryProcessCode: data.source === 'CREATED_BY_SALES' || !data.source ? 'STANDARD_WORKFLOW' : 'VIP_FAST_TRACK',
          inquiryProcessSource: data.source ?? 'CREATED_BY_SALES',
          ...(data.noDisplay ? {} : { displayInquiryNumber: data.display }),
          ...(data.extraMeta ?? {}),
        },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
    });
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
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    const session = await prisma.userSession.create({
      data: { userId: people.sales.id!, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    token = signTestToken({ ...people.sales, sessionId: session.id });
    const app = express();
    app.use(express.json());
    app.use('/api/quotation-flow', quotationFlowRouter);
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
    const keys = [...ids, ...rows.map((r) => r.inquiryNumber), ...numbers];
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: keys } } });
    await prisma.emailOutbox.deleteMany({ where: { toAddress: { contains: stamp.toLowerCase() } } });
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: ids } } }).catch(() => undefined);
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.numberSequenceCounter.deleteMany({ where: { sequenceCode: 'QUO_COMMERCIAL', periodKey: '2098' } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ userAccountId: { in: users.map((u) => u.id) } }, { entityId: { in: keys } }] } });
    await prisma.userSession.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('a new Sales quotation is numbered QUO…, not INQ…', async () => {
    const created = await createInquiry({ customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, projectName: `New ${stamp}` }, people.sales);
    assert.match(created.inquiryNumber, /^QUO\d{2}-\d{5}$/);
    const meta = created.commercialMetadata as Record<string, unknown>;
    assert.equal(meta.inquiryProcessSource, 'CREATED_BY_SALES');
    assert.equal(meta.displayInquiryNumber, created.inquiryNumber);
    // The quotation page names it a Quotation (the TO chat tab reads "Quotation chat").
    assert.equal((await getQuotationFlow(created.id, people.sales)).recordNoun, 'Quotation');
  });

  it('every version keeps the first QUO number, on and off the Technical Office path', async () => {
    const prisma = getPrisma()!;
    const created = await createInquiry({ customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, projectName: `Versions ${stamp}` }, people.sales);
    await prisma.commercialInquiryLine.create({ data: { inquiryId: created.id, lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 } });
    await prisma.commercialInquiryAttachment.create({ data: { inquiryId: created.id, ...REQUEST_FILE } });
    // Off the path: a quoted quotation copied by Sales keeps its number (no new serial is used).
    await prisma.commercialInquiry.update({ where: { id: created.id }, data: { status: 'QUOTED' } });
    const v2 = await createInquiryRevision(created.id, people.sales);
    assert.equal(v2.inquiryNumber, `${created.inquiryNumber}-V2`);
    assert.equal((v2.commercialMetadata as Record<string, unknown>).displayInquiryNumber, created.inquiryNumber);
    // On the path: sent, returned and copied again.
    await runQuotationFlowAction(v2.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(v2.id, { action: 'take' }, people.eng);
    await runQuotationFlowAction(v2.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng);
    const v3 = await createInquiryRevision(v2.id, people.sales);
    assert.equal(v3.inquiryNumber, `${created.inquiryNumber}-V3`);
    assert.equal((v3.commercialMetadata as Record<string, unknown>).displayInquiryNumber, created.inquiryNumber);
  });

  it('Sales quotation numbers and commercial offer numbers never collide, even at the same time', async () => {
    const prisma = getPrisma()!;
    const quotations = Array.from({ length: 6 }, (_, i) =>
      createInquiry({ customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, projectName: `Race ${stamp} ${i}` }, people.sales).then((r) => r.inquiryNumber)
    );
    const offers = Array.from({ length: 6 }, () => allocateNextNumber('QUO_COMMERCIAL').then((r) => r.value));
    const all = await Promise.all([...quotations, ...offers]);
    assert.equal(new Set(all).size, all.length, `every number is unique: ${all.join(', ')}`);

    // A QUO number already held by a quotation is skipped by the offer counter (and the other way round).
    const yy = String(new Date().getFullYear()).slice(-2);
    const counter = await prisma.numberSequenceCounter.findUniqueOrThrow({
      where: { sequenceCode_periodKey: { sequenceCode: 'QUO_COMMERCIAL', periodKey: `20${yy}` } },
    });
    const blocked = `QUO${yy}-${String(counter.nextSerial).padStart(5, '0')}`;
    await legacyRow({ inquiryNumber: blocked, groupKey: blocked, display: blocked });
    const offer = await allocateNextNumber('QUO_COMMERCIAL');
    assert.notEqual(offer.value, blocked);
  });

  it('a customer (VIP) inquiry keeps INQ numbers', async () => {
    const vip = await legacyRow({ inquiryNumber: `VIPSRC-${stamp}`, groupKey: `VIPSRC-${stamp}`, display: `VIPSRC-${stamp}`, source: 'CUSTOMER_OVERRIDE', status: 'QUOTED' });
    const copy = await copyInquiryAsNew(vip.id, people.sales);
    assert.match(copy.inquiryNumber, /^INQ\d{2}-\d{5}$/);
    assert.equal((await getQuotationFlow(copy.id, people.sales)).recordNoun, 'Inquiry');
  });

  describe('renumbering older Sales quotations', () => {
    const f1 = `INQ98-${serial()}`;
    const f2 = `INQ98-${serial()}`;
    const s2 = `INQ98-${serial()}`;
    const f3 = `INQ98-${serial()}`;
    const vipNumber = `INQ98-${serial()}`;
    // Two different Sales quotations of one customer that share a customer-reference group key (pre-fee6b0d).
    const refKey = `REF-${stamp}`;
    const fa = `INQ98-${serial()}`;
    const faV2 = `INQ98-${serial()}`;
    const fb = `INQ98-${serial()}`;
    const fbV2 = `INQ98-${serial()}`;
    const ids: Record<string, string> = {};

    before(async () => {
      const prisma = getPrisma()!;
      // Family 1: V1 sent to the Technical Office, returned, copied to V2 (stored "<first>-V2").
      const v1 = await legacyRow({ inquiryNumber: f1, groupKey: f1, display: f1 });
      ids.f1v1 = v1.id;
      await runQuotationFlowAction(v1.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
      await runQuotationFlowAction(v1.id, { action: 'take' }, people.eng);
      await runQuotationFlowAction(v1.id, { action: 'return_to_sales', comment: `See ${f1}` }, people.eng);
      const v2 = await createInquiryRevision(v1.id, people.sales);
      ids.f1v2 = v2.id;
      assert.equal(v2.inquiryNumber, `${f1}-V2`);
      numbers.push(`${f1}-V2`);
      // Family 2: an older off-path V2 that got a number of its own (S2).
      const f2v1 = await legacyRow({ inquiryNumber: f2, groupKey: f2, display: f2, status: 'QUOTED', isCurrent: false });
      ids.f2v1 = f2v1.id;
      const f2v2 = await legacyRow({ inquiryNumber: s2, groupKey: f2, display: f2, versionNo: 2 });
      ids.f2v2 = f2v2.id;
      // Family 3: its QUO twin is already taken, so it gets a new number.
      await legacyRow({ inquiryNumber: f3.replace('INQ', 'QUO'), groupKey: `TAKEN-${stamp}`, display: f3.replace('INQ', 'QUO'), source: 'CUSTOMER_OVERRIDE' });
      ids.f3 = (await legacyRow({ inquiryNumber: f3, groupKey: f3, display: f3 })).id;
      // A VIP inquiry with a standard INQ number: never touched.
      ids.vip = (await legacyRow({ inquiryNumber: vipNumber, groupKey: vipNumber, display: vipNumber, source: 'CUSTOMER_OVERRIDE' })).id;
      // A quotation copied as new from family 1.
      ids.copied = (await legacyRow({ inquiryNumber: `COPY-${stamp}`, groupKey: `COPY-${stamp}`, display: `COPY-${stamp}`, source: 'CUSTOMER_OVERRIDE', extraMeta: { copiedFromInquiryNumber: f1 } })).id;
      // A and B: V1s sharing the key refKey; A's V2 has a number of its own, shows A's number and links to A;
      // B's V2 is an old-style revision (no display number) that only links to B through supersedesInquiryId.
      ids.a1 = (await legacyRow({ inquiryNumber: fa, groupKey: refKey, display: fa, status: 'QUOTED', isCurrent: false })).id;
      ids.b1 = (await legacyRow({ inquiryNumber: fb, groupKey: refKey, display: fb, status: 'QUOTED', isCurrent: false })).id;
      ids.a2 = (await legacyRow({ inquiryNumber: faV2, groupKey: refKey, display: fa, versionNo: 2, isCurrent: false, extraMeta: { revisionOfInquiryId: ids.a1, previousCurrentInquiryId: ids.b1 } })).id;
      ids.b2 = (await legacyRow({ inquiryNumber: fbV2, groupKey: refKey, display: fbV2, versionNo: 2, noDisplay: true, supersedesInquiryId: ids.b1 })).id;
      await prisma.auditEvent.create({ data: { entity: 'CommercialInquiry', entityId: fa, action: 'CREATE', message: `Created commercial inquiry ${fa}` } });
      await prisma.auditEvent.create({ data: { entity: 'CommercialInquiry', entityId: fb, action: 'CREATE', message: `Created commercial inquiry ${fb}` } });
      await prisma.userNotification.create({ data: { userAccountId: people.sales.id, title: `${fa} and ${fb}`, message: `See ${fbV2}`, eventCode: 'TESTAB', entityType: 'CommercialInquiry', entityId: ids.b1 } });
      // References that name the old number.
      await prisma.auditEvent.create({ data: { entity: 'CommercialInquiry', entityId: f1, action: 'CREATE', message: `Created commercial inquiry ${f1} for Customer`, newValue: { inquiryNumber: f1 } } });
      await prisma.auditEvent.create({ data: { entity: 'CommercialInquiry', entityId: vipNumber, action: 'CREATE', message: `Created commercial inquiry ${vipNumber}` } });
      await prisma.userNotification.create({ data: { userAccountId: people.sales.id, title: `${f1} V1 returned`, message: `Copied ${s2} today`, eventCode: 'TEST', entityType: 'CommercialInquiry', entityId: v1.id, link: `/internal/quotations?request=${v1.id}` } });
      await prisma.emailOutbox.create({ data: { toAddress: `q-${stamp}@test.local`.toLowerCase(), subject: `Quotation ${f1}`, bodyText: `About ${f1}-V2`, eventCode: 'TEST', status: 'QUEUED' } });
      await prisma.emailOutbox.create({ data: { toAddress: `s-${stamp}@test.local`.toLowerCase(), subject: `Quotation ${f1}`, bodyText: `About ${f1}`, eventCode: 'TEST', status: 'SENT' } });
    });

    it('renumbers every version of a Sales quotation and every place that names it', async () => {
      const prisma = getPrisma()!;
      const report = await renumberSalesQuotations();
      const q1 = f1.replace('INQ', 'QUO');
      const v1 = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.f1v1 } });
      const v2 = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.f1v2 } });
      assert.equal(v1.inquiryNumber, q1);
      assert.equal(v2.inquiryNumber, `${q1}-V2`);
      for (const row of [v1, v2]) {
        assert.equal(row.inquiryGroupKey, q1);
        assert.equal((row.commercialMetadata as Record<string, unknown>).displayInquiryNumber, q1);
      }
      assert.deepEqual(legacyInquiryNumbers(v2.commercialMetadata), [`${f1}-V2`, f1]);
      // The Technical Office path rows follow, so the tracker still finds its events.
      const flows = await prisma.quotationFlow.findMany({ where: { inquiryId: { in: [ids.f1v1, ids.f1v2] } } });
      assert.ok(flows.length > 0 && flows.every((f) => f.inquiryGroupKey === q1));
      const events = await prisma.quotationFlowEvent.findMany({ where: { inquiryId: ids.f1v1 } });
      assert.ok(events.length > 0 && events.every((e) => e.inquiryGroupKey === q1));
      assert.ok(events.some((e) => e.comment === `See ${f1}`), 'what people wrote is not rewritten');

      // Family 2: the version with its own old number keeps the first number with -V2.
      const q2 = f2.replace('INQ', 'QUO');
      assert.equal((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.f2v1 } })).inquiryNumber, q2);
      const f2v2 = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.f2v2 } });
      assert.equal(f2v2.inquiryNumber, `${q2}-V2`);
      assert.deepEqual(legacyInquiryNumbers(f2v2.commercialMetadata), [s2, f2]);

      // Family 3: the QUO twin was taken, so a new QUO number.
      const f3row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.f3 } });
      assert.match(f3row.inquiryNumber, /^QUO\d{2}-\d{5}$/);
      assert.notEqual(f3row.inquiryNumber, f3.replace('INQ', 'QUO'));
      assert.ok(report.renumbered.some((r) => r.from === f3 && !r.keptSerial));

      // VIP inquiry untouched, and so is its audit text.
      const vip = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.vip } });
      assert.equal(vip.inquiryNumber, vipNumber);
      assert.equal(legacyInquiryNumbers(vip.commercialMetadata).length, 0);
      assert.equal(await prisma.auditEvent.count({ where: { entityId: vipNumber, message: `Created commercial inquiry ${vipNumber}` } }), 1);

      // References.
      const copied = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.copied } });
      assert.equal((copied.commercialMetadata as Record<string, unknown>).copiedFromInquiryNumber, q1);
      // Audit: only the key the activity tab reads by moves; what the row says is history and stays.
      const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: q1, action: 'CREATE' } });
      assert.equal(audit.message, `Created commercial inquiry ${f1} for Customer`);
      assert.deepEqual(audit.newValue, { inquiryNumber: f1 });
      // The renumber's own audit row still names the INQ number it renumbered.
      const own = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: q1, action: 'SALES_QUOTATION_RENUMBERED' } });
      assert.match(own.message ?? '', new RegExp(`Renumbered Sales quotation ${f1} as ${q1}`));
      assert.deepEqual(own.oldValue, { inquiryNumber: f1 });
      const notice = await prisma.userNotification.findFirstOrThrow({ where: { userAccountId: people.sales.id, eventCode: 'TEST' } });
      assert.equal(notice.title, `${q1} V1 returned`);
      assert.equal(notice.message, `Copied ${q2}-V2 today`);
      const queued = await prisma.emailOutbox.findFirstOrThrow({ where: { toAddress: `q-${stamp}@test.local`.toLowerCase() } });
      assert.equal(queued.subject, `Quotation ${q1}`);
      assert.equal(queued.bodyText, `About ${q1}-V2`);
      const sent = await prisma.emailOutbox.findFirstOrThrow({ where: { toAddress: `s-${stamp}@test.local`.toLowerCase() } });
      assert.equal(sent.subject, `Quotation ${f1}`, 'a mail already sent stays as it was sent');

      // The shared QUO counter moved past the kept serials of year 98.
      const counter = await prisma.numberSequenceCounter.findUniqueOrThrow({
        where: { sequenceCode_periodKey: { sequenceCode: 'QUO_COMMERCIAL', periodKey: '2098' } },
      });
      assert.ok(counter.nextSerial > Math.max(Number(f1.slice(-5)), Number(f2.slice(-5))));
    });

    it('two Sales quotations sharing a customer-reference group key are renumbered as two quotations', async () => {
      const prisma = getPrisma()!;
      const qa = fa.replace('INQ', 'QUO');
      const qb = fb.replace('INQ', 'QUO');
      const row = (id: string) => prisma.commercialInquiry.findUniqueOrThrow({ where: { id } });
      const [a1, a2, b1, b2] = await Promise.all([row(ids.a1), row(ids.a2), row(ids.b1), row(ids.b2)]);
      assert.equal(a1.inquiryNumber, qa);
      assert.equal(a2.inquiryNumber, `${qa}-V2`);
      assert.equal(b1.inquiryNumber, qb, 'B is renumbered too, not left INQ');
      assert.equal(b2.inquiryNumber, `${qb}-V2`, 'the old-style V2 follows its supersedes link to B');
      for (const r of [a1, a2]) assert.equal((r.commercialMetadata as Record<string, unknown>).displayInquiryNumber, qa);
      for (const r of [b1, b2]) assert.equal((r.commercialMetadata as Record<string, unknown>).displayInquiryNumber, qb);
      assert.deepEqual(legacyInquiryNumbers(a2.commercialMetadata), [faV2, fa]);
      assert.deepEqual(legacyInquiryNumbers(b1.commercialMetadata), [fb]);
      assert.deepEqual(legacyInquiryNumbers(b2.commercialMetadata), [fbV2, fb]);
      for (const r of [b1, b2]) assert.ok(!legacyInquiryNumbers(r.commercialMetadata).includes(fa), "B never carries A's old number");
      // The customer-reference key is kept (it is not either quotation's number).
      for (const r of [a1, a2, b1, b2]) assert.equal(r.inquiryGroupKey, refKey);
      // Each old number points to its own quotation.
      assert.equal(await prisma.auditEvent.count({ where: { entityId: qa, action: 'CREATE', message: `Created commercial inquiry ${fa}` } }), 1);
      assert.equal(await prisma.auditEvent.count({ where: { entityId: qb, action: 'CREATE', message: `Created commercial inquiry ${fb}` } }), 1);
      const notice = await prisma.userNotification.findFirstOrThrow({ where: { userAccountId: people.sales.id, eventCode: 'TESTAB' } });
      assert.equal(notice.title, `${qa} and ${qb}`);
      assert.equal(notice.message, `See ${qb}-V2`);
      assert.equal(await findInquiryIdByLegacyNumber(prisma, fa), ids.a1);
      assert.equal(await findInquiryIdByLegacyNumber(prisma, fb), ids.b1);
    });

    it('a version an older release numbered INQ after the renumber is renumbered into its quotation on the next run', async () => {
      const prisma = getPrisma()!;
      const q2 = f2.replace('INQ', 'QUO');
      const late = `INQ98-${serial()}`;
      // As an older instance would during a rolling deploy: a V3 of family 2 with a new INQ number.
      const row = await legacyRow({ inquiryNumber: late, groupKey: q2, display: q2, versionNo: 3, isCurrent: false });
      await prisma.auditEvent.create({ data: { entity: 'CommercialInquiry', entityId: late, action: 'UPDATE', message: `Edited ${late}` } });
      const report = await renumberSalesQuotations();
      const after = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
      assert.equal(after.inquiryNumber, `${q2}-V3`);
      assert.deepEqual(legacyInquiryNumbers(after.commercialMetadata), [late, f2]);
      assert.ok(report.lateVersions.some((v) => v.from === late && v.to === `${q2}-V3`));
      assert.equal(await prisma.auditEvent.count({ where: { entityId: `${q2}-V3`, message: `Edited ${late}` } }), 1);
      // The rest of family 2 did not move.
      assert.equal((await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.f2v1 } })).inquiryNumber, q2);
    });

    it('a version an older release copied with the renumber marks is still renumbered, without the copied list', async () => {
      const prisma = getPrisma()!;
      const q2 = f2.replace('INQ', 'QUO');
      const late = `INQ98-${serial()}`;
      // An older instance copies the renumbered V1 whole: the copy inherits the old-number list and both marks.
      const source = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: ids.f2v1 } });
      const sourceMeta = source.commercialMetadata as Record<string, unknown>;
      assert.ok(sourceMeta.salesQuotationRenumberedAt && sourceMeta.salesQuotationReferencesAt);
      const row = await legacyRow({ inquiryNumber: late, groupKey: q2, display: q2, versionNo: 4, isCurrent: false, extraMeta: { ...sourceMeta, revisionOfInquiryId: ids.f2v1 } });
      await prisma.auditEvent.create({ data: { entity: 'CommercialInquiry', entityId: late, action: 'UPDATE', message: `Edited ${late}` } });
      const report = await renumberSalesQuotations();
      const after = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
      assert.equal(after.inquiryNumber, `${q2}-V4`);
      assert.deepEqual(legacyInquiryNumbers(after.commercialMetadata), [late, f2], 'its own old number first; the copied list is dropped');
      assert.ok(report.lateVersions.some((v) => v.from === late && v.to === `${q2}-V4`));
      // Its references were rewritten too (the copied "references done" mark did not stop them).
      assert.equal(await prisma.auditEvent.count({ where: { entityId: `${q2}-V4`, message: `Edited ${late}` } }), 1);
    });

    it('a second run changes nothing', async () => {
      const prisma = getPrisma()!;
      const before = await prisma.commercialInquiry.findMany({ where: { customerName: { contains: stamp } }, orderBy: { id: 'asc' } });
      const report = await renumberSalesQuotations();
      assert.equal(report.renumbered.filter((r) => [f1, f2, f3, vipNumber].includes(r.from)).length, 0);
      const afterRows = await prisma.commercialInquiry.findMany({ where: { customerName: { contains: stamp } }, orderBy: { id: 'asc' } });
      assert.deepEqual(afterRows.map((r) => [r.inquiryNumber, r.inquiryGroupKey]), before.map((r) => [r.inquiryNumber, r.inquiryGroupKey]));
    });

    it('the old INQ number still finds the quotation: lookup, search and link', async () => {
      const prisma = getPrisma()!;
      assert.equal(await findInquiryIdByLegacyNumber(prisma, f1), ids.f1v1);
      assert.equal(await findInquiryIdByLegacyNumber(prisma, `${f1}-V2`), ids.f1v2);
      assert.equal(await findInquiryIdByLegacyNumber(prisma, s2), ids.f2v2);
      assert.equal(await findInquiryIdByLegacyNumber(prisma, vipNumber), null);

      const list = await listSalesQuotationFlows({ search: f1 }, people.sales);
      assert.ok(list.rows.some((r) => r.inquiryId === ids.f1v2), 'the Sales list search finds the current version');
      const { inquiries } = await listInquiries({ q: f2 });
      assert.ok(inquiries.some((r) => r.id === ids.f2v2 || r.id === ids.f2v1), 'the inquiry list search finds it too');

      const res = await fetch(`${base}/api/quotation-flow/quotations/${encodeURIComponent(f1)}`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { inquiryId?: string; inquiryNumber?: string };
      assert.equal(body.inquiryId, ids.f1v1, 'the old link opens the version that carried that number');
      assert.equal(body.inquiryNumber, f1.replace('INQ', 'QUO'));
    });
  });
});
