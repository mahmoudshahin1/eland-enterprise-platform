import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { createInquiry, createInquiryRevision, createQuotationFromInquiry, createQuotationRevision, listInquiryActivity, updateInquiry } from './commercialRepository';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { copyInquiryAsNew } from './inquiryPortalLifecycleRepository';
import { resolveV2QuotationNumberForInquiryVersion } from './v2QuotationRepository';
import { findInquiryIdByLegacyNumber } from './legacyInquiryNumber';
import { renumberSalesQuotations } from './salesQuotationRenumber';
import { signTestToken, type RequestActor } from './auth';
import { SALES_QUOTATION_RENUMBER_META_KEYS, legacyInquiryNumbers } from '../domain/salesQuotationNumber';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Item 6 review fixes: a Sales quotation's offer carries the quotation's number without colliding with an
 * offer revision or a re-priced version; VIP offers keep the QUO counter; older versions answer 409 over
 * HTTP; a renumbered quotation's old-number bookkeeping never moves into a copy or a new version; and the
 * old-number lookup is deterministic.
 */
describe('Sales quotation offers, copies and old numbers (item 6 fixes)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SQO${Date.now().toString(36)}`;
  let sales: RequestActor;
  let server: Server;
  let base = '';
  let token = '';

  async function line(inquiryId: string) {
    await getPrisma()!.commercialInquiryLine.create({
      data: { inquiryId, lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000, materialCost: 10 },
    });
  }

  async function salesQuotation(name: string) {
    const created = await createInquiry({ customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, projectName: `${name} ${stamp}` }, sales);
    await line(created.id);
    return created;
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
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES_REPRESENTATIVE' } });
    const user = await prisma.userAccount.create({
      data: {
        username: `sales-${stamp}`.toLowerCase(),
        email: `sales-${stamp}@test.local`.toLowerCase(),
        fullName: `Sales ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: role.id } },
      },
    });
    sales = { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: ['SALES_REPRESENTATIVE'] };
    const session = await prisma.userSession.create({
      data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    token = signTestToken({ ...sales, sessionId: session.id });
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
    const offers = await prisma.commercialQuotation.findMany({ where: { inquiryId: { in: ids } }, select: { id: true, quotationNumber: true, versionNo: true } });
    await prisma.auditEvent.deleteMany({
      where: { entityId: { in: [...ids, ...rows.map((r) => r.inquiryNumber), ...offers.map((o) => `${o.quotationNumber}-V${o.versionNo}`)] } },
    });
    await prisma.commercialQuotationLine.deleteMany({ where: { quotationId: { in: offers.map((o) => o.id) } } });
    await prisma.commercialQuotation.deleteMany({ where: { id: { in: offers.map((o) => o.id) } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: sales.id } });
    await prisma.userAccount.deleteMany({ where: { id: sales.id } });
    await disconnectPrisma();
  });

  it("a Sales quotation's offer carries the quotation's number; an offer revision and a re-priced version never collide", async () => {
    const v1 = await salesQuotation('Offer');
    const q = v1.inquiryNumber;
    assert.match(q, /^QUO\d{2}-\d{5}$/);
    const offer1 = await createQuotationFromInquiry({ inquiryId: v1.id }, sales);
    assert.equal(offer1.quotationNumber, q, 'the offer is QUO…-same number, not a second number from the counter');
    assert.equal(offer1.versionNo, 1);
    const revised = await createQuotationRevision(q, {}, sales);
    assert.equal(revised.versionNo, 2);

    // A re-priced version of the quotation: its offer cannot take (q, 2), so it takes the next free version.
    const v2 = await createInquiryRevision(v1.id, sales);
    assert.equal(v2.inquiryNumber, `${q}-V2`);
    const offer2 = await createQuotationFromInquiry({ inquiryId: v2.id }, sales);
    assert.equal(offer2.quotationNumber, q);
    assert.equal(offer2.versionNo, 3);
    // A revision now revises the newest version's offer and takes the next free version.
    const revised2 = await createQuotationRevision(q, {}, sales);
    assert.equal(revised2.inquiryId, v2.id);
    assert.equal(revised2.versionNo, 4);
    const versions = (await getPrisma()!.commercialQuotation.findMany({ where: { quotationNumber: q }, select: { versionNo: true } })).map((r) => r.versionNo);
    assert.equal(new Set(versions).size, versions.length);
  });

  it('the configuration (V2) offer path gives a Sales quotation its own number and VIP the counter', async () => {
    const v1 = await salesQuotation('V2 path');
    const q = v1.inquiryNumber;
    const salesMeta = { inquiryProcessSource: 'CREATED_BY_SALES', displayInquiryNumber: q };
    const first = await resolveV2QuotationNumberForInquiryVersion({ versionNo: 2, supersedesInquiryId: null, inquiryNumber: `${q}-V2`, commercialMetadata: salesMeta }, sales);
    assert.deepEqual([first.value, first.versionNo], [q, 2]);
    // (q, 2) taken by an offer revision: the re-priced version takes the next free version.
    await createQuotationFromInquiry({ inquiryId: v1.id }, sales);
    await createQuotationRevision(q, {}, sales);
    const next = await resolveV2QuotationNumberForInquiryVersion({ versionNo: 2, supersedesInquiryId: null, inquiryNumber: `${q}-V2`, commercialMetadata: salesMeta }, sales);
    assert.deepEqual([next.value, next.versionNo], [q, 3]);
    const vip = await resolveV2QuotationNumberForInquiryVersion(
      { versionNo: 1, supersedesInquiryId: null, inquiryNumber: `VIPV2-${stamp}`, commercialMetadata: { inquiryProcessSource: 'CUSTOMER_OVERRIDE' } },
      sales
    );
    assert.match(vip.value, /^QUO\d{2}-\d{5}$/);
    assert.notEqual(vip.value, q);
    assert.equal(vip.versionNo, 1);
  });

  it('a customer (VIP) inquiry offer keeps the next QUO_COMMERCIAL number, version 1', async () => {
    const prisma = getPrisma()!;
    const vip = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `VIPOFF-${stamp}`,
        inquiryGroupKey: `VIPOFF-${stamp}`,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        commercialMetadata: { inquiryProcessSource: 'CUSTOMER_OVERRIDE', displayInquiryNumber: `VIPOFF-${stamp}` },
      },
    });
    await line(vip.id);
    const offer = await createQuotationFromInquiry({ inquiryId: vip.id }, sales);
    assert.match(offer.quotationNumber, /^QUO\d{2}-\d{5}$/);
    assert.equal(offer.versionNo, 1);
    assert.equal(await prisma.commercialInquiry.count({ where: { inquiryNumber: offer.quotationNumber } }), 0);
  });

  it('an older version answers 409 over HTTP (quotation from it, revision of its offer)', async () => {
    const v1 = await salesQuotation('Http');
    await createQuotationFromInquiry({ inquiryId: v1.id }, sales);
    await createInquiryRevision(v1.id, sales);
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const fromOld = await fetch(`${base}/api/inquiries/${v1.id}/quotation`, { method: 'POST', headers, body: '{}' });
    assert.equal(fromOld.status, 409);
    assert.equal(((await fromOld.json()) as { code?: string }).code, 'INVALID_STATE');
    const revise = await fetch(`${base}/api/quotations/${encodeURIComponent(v1.inquiryNumber)}/versions`, { method: 'POST', headers, body: '{}' });
    assert.equal(revise.status, 409);
  });

  it('offers made at the same time under one quotation number each take their own version (no 500)', async () => {
    const prisma = getPrisma()!;
    const v1 = await salesQuotation('Concurrent');
    const q = v1.inquiryNumber;
    // Every create reads the versions taken under q at the same moment; without the lock they all pick V1.
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => createQuotationFromInquiry({ inquiryId: v1.id }, sales)));
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.deepEqual(failed.map((r) => String(r.reason?.message ?? r.reason)), []);
    const versions = (await prisma.commercialQuotation.findMany({ where: { quotationNumber: q }, select: { versionNo: true } })).map((r) => r.versionNo);
    assert.equal(versions.length, 4);
    assert.equal(new Set(versions).size, 4, 'every offer has its own (number, version)');
    // A revision made at the same time as an offer takes a version of its own too.
    const both = await Promise.allSettled([createQuotationRevision(q, {}, sales), createQuotationFromInquiry({ inquiryId: v1.id }, sales)]);
    assert.deepEqual(both.filter((r) => r.status === 'rejected').length, 0);
    const all = (await prisma.commercialQuotation.findMany({ where: { quotationNumber: q }, select: { versionNo: true } })).map((r) => r.versionNo);
    assert.equal(new Set(all).size, 6);
  });

  describe('renumber bookkeeping is written by the server only', () => {
    const otherOld = `INQ96-${String(10000 + Math.floor(Math.random() * 80000))}`;
    const forged = {
      legacyInquiryNumbers: [otherOld],
      salesQuotationRenumberedAt: '2026-01-01T00:00:00.000Z',
      salesQuotationReferencesAt: '2026-01-01T00:00:00.000Z',
    };

    before(async () => {
      // Another customer's quotation activity, kept under its old number.
      await getPrisma()!.auditEvent.create({
        data: { entity: 'CommercialInquiry', entityId: otherOld, action: 'UPDATE', message: `Secret edit on ${otherOld}` },
      });
    });

    after(async () => {
      await getPrisma()!.auditEvent.deleteMany({ where: { entityId: otherOld } });
    });

    it('a create that sends the keys stores none of them, and shows no other quotation\'s activity', async () => {
      const created = await createInquiry(
        { customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, projectName: `Forged ${stamp}`, commercialMetadata: { ...forged, note: 'kept' } },
        sales
      );
      const meta = (created.commercialMetadata ?? {}) as Record<string, unknown>;
      for (const key of SALES_QUOTATION_RENUMBER_META_KEYS) assert.equal(meta[key], undefined, `${key} is not stored`);
      assert.equal(meta.note, 'kept', 'the rest of the metadata is kept');
      const activity = (await listInquiryActivity(created.id, sales)) as Array<{ message?: string | null }>;
      assert.ok(!activity.some((event) => (event.message ?? '').includes(otherOld)), "another quotation's audit is not shown");
    });

    it('an update that sends the keys leaves them unset on a new quotation and unchanged on a renumbered one', async () => {
      const prisma = getPrisma()!;
      const fresh = await salesQuotation('Forged update');
      await updateInquiry(fresh.id, { commercialMetadata: { ...((fresh.commercialMetadata ?? {}) as object), ...forged } }, sales);
      const freshMeta = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: fresh.id } })).commercialMetadata as Record<string, unknown>;
      for (const key of SALES_QUOTATION_RENUMBER_META_KEYS) assert.equal(freshMeta[key], undefined, `${key} stays unset`);
      const activity = (await listInquiryActivity(fresh.id, sales)) as Array<{ message?: string | null }>;
      assert.ok(!activity.some((event) => (event.message ?? '').includes(otherOld)));

      // A renumbered quotation keeps its own bookkeeping whatever the screen sends.
      const own = { legacyInquiryNumbers: ['INQ95-12345'], salesQuotationRenumberedAt: '2026-12-01T00:00:00.000Z', salesQuotationReferencesAt: '2026-12-01T00:00:01.000Z' };
      const renumbered = await salesQuotation('Renumbered update');
      await prisma.commercialInquiry.update({
        where: { id: renumbered.id },
        data: { commercialMetadata: { ...((renumbered.commercialMetadata ?? {}) as object), ...own } },
      });
      await updateInquiry(renumbered.id, { commercialMetadata: { ...((renumbered.commercialMetadata ?? {}) as object), ...forged, note: 'edited' } }, sales);
      const kept = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: renumbered.id } })).commercialMetadata as Record<string, unknown>;
      for (const key of SALES_QUOTATION_RENUMBER_META_KEYS) assert.deepEqual(kept[key], own[key], `${key} is unchanged`);
      assert.equal(kept.note, 'edited');
      // Leaving the keys out of a save does not clear them either.
      await updateInquiry(renumbered.id, { commercialMetadata: { note: 'again' } }, sales);
      const again = (await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: renumbered.id } })).commercialMetadata as Record<string, unknown>;
      for (const key of SALES_QUOTATION_RENUMBER_META_KEYS) assert.deepEqual(again[key], own[key]);
    });
  });

  describe('old-number bookkeeping', () => {
    const old = `INQ97-${String(10000 + Math.floor(Math.random() * 80000))}`;
    let v1Id = '';

    before(async () => {
      const prisma = getPrisma()!;
      const row = await prisma.commercialInquiry.create({
        data: {
          inquiryNumber: old,
          inquiryGroupKey: old,
          customerId: `C-${stamp}`,
          customerName: `Customer ${stamp}`,
          status: 'QUOTED',
          createdBy: sales.name,
          commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', inquiryProcessCode: 'STANDARD_WORKFLOW', displayInquiryNumber: old },
          lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
        },
      });
      v1Id = row.id;
      await renumberSalesQuotations();
    });

    it('a copy as new and a copy to a new version carry none of the old numbers', async () => {
      const prisma = getPrisma()!;
      const v1 = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: v1Id } });
      assert.equal(v1.inquiryNumber, old.replace('INQ', 'QUO'));
      assert.deepEqual(legacyInquiryNumbers(v1.commercialMetadata), [old]);

      const v2 = await createInquiryRevision(v1Id, sales);
      const copy = await copyInquiryAsNew(v1Id, sales);
      for (const record of [v2, copy]) {
        const meta = (record.commercialMetadata ?? {}) as Record<string, unknown>;
        for (const key of SALES_QUOTATION_RENUMBER_META_KEYS) assert.ok(meta[key] == null, `${key} is not carried into ${record.inquiryNumber}`);
      }
      // The old number still opens the version that carried it, not the copy.
      assert.equal(await findInquiryIdByLegacyNumber(prisma, old), v1Id);
    });

    it('the old-number lookup is deterministic and prefers the version stored under its own number', async () => {
      const prisma = getPrisma()!;
      const q = old.replace('INQ', 'QUO');
      const shared = `${old}-V5`;
      // Two rows claim the same old number: one stored under a number of its own (created first),
      // one stored canonically as <first>-V5. The canonical one wins on every call.
      const stray = await prisma.commercialInquiry.create({
        data: {
          inquiryNumber: `STRAY-${stamp}`,
          inquiryGroupKey: q,
          customerId: `C-${stamp}`,
          customerName: `Customer ${stamp}`,
          versionNo: 5,
          isCurrent: false,
          createdAt: new Date('2000-01-01T00:00:00Z'),
          commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', displayInquiryNumber: q, legacyInquiryNumbers: [shared, old] },
        },
      });
      const canonical = await prisma.commercialInquiry.create({
        data: {
          inquiryNumber: `${q}-V5`,
          inquiryGroupKey: q,
          customerId: `C-${stamp}`,
          customerName: `Customer ${stamp}`,
          versionNo: 5,
          isCurrent: false,
          commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', displayInquiryNumber: q, legacyInquiryNumbers: [shared, old] },
        },
      });
      for (let i = 0; i < 3; i += 1) assert.equal(await findInquiryIdByLegacyNumber(prisma, shared), canonical.id);
      assert.notEqual(canonical.id, stray.id);
    });
  });
});
