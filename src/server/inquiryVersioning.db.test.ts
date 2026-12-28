/**
 * PostgreSQL proof for inquiry versioning (items 1 and 8):
 * - a second concurrent "new version" request fails with 409 (INVALID_STATE) and leaves exactly one Draft;
 * - an edit never creates a version;
 * - an approved version cannot be edited and Copy to new version leaves it unchanged;
 * - the partial unique index backs the rule up in the database.
 * Runs only when DATABASE_URL points at a scratch database.
 */
import { describe, it, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { disconnectPrisma, getPrisma } from './db';
import {
  addInquiryAttachment,
  addInquiryLine,
  calculateInquiryCost,
  createInquiryRevision,
  deleteInquiryAttachment,
  updateInquiry,
  updateInquiryLine,
} from './commercialRepository';
import { addV2InquiryLine } from './v2InquiryConfigurationRepository';
import { deleteInquiryLineAttachment, upsertInquiryLineAttachment } from './attachmentRepository';
import { resolveV2QuotationNumberForInquiryVersion } from './v2QuotationRepository';
import { V2_QUOTATION_WORKFLOW_CHANNEL } from '../domain/v2QuotationService';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { preparePortalCalculateTarget } from './inquiryPortalLifecycleRepository';
import { INQUIRY_LOCKED_LINE, inquiryWriteLockedReason } from '../domain/inquiryVersioning';
import { mapErrorToHttp } from './httpErrorMapper';
import type { RequestActor } from './auth';
import { persistV2CuttingLengthPlan } from './v2CuttingLengthRepository';
import { confirmV2DrumPlan, createDraftV2DrumPlan, validateV2DrumPlan } from './v2DrumPlanRepository';
import { calculateV2CostingRun } from './v2CostingRunRepository';
import { calculateInquiryContainerOptions, selectInquiryContainerOption } from './inquiryContainerStudyService';
import { createContainerStudy, createShipmentGroup } from './containerStudyRepository';
import { transitionV2InquiryEngineeringStatus } from './v2InquiryConfigurationRepository';
import { attachMissingLineTds } from './lineTdsAttachment';

const hasDb = Boolean(process.env.DATABASE_URL);
const PREFIX = `IVT-${Date.now().toString(36)}`;
const staff: RequestActor = { id: 'ivt-staff', name: 'IVT Staff', email: 'ivt@example.test', userType: 'internal', roles: ['ADMIN'] };

let seq = 0;
async function seedInquiry(input: {
  status?: 'DRAFT' | 'SUBMITTED' | 'CLOSED';
  portalLifecycle?: string;
  versionNo?: number;
  isCurrent?: boolean;
  groupKey?: string;
  supersedesInquiryId?: string;
  v2?: boolean;
}) {
  const prisma = getPrisma()!;
  seq += 1;
  const inquiryNumber = `${PREFIX}-${seq}`;
  return prisma.commercialInquiry.create({
    data: {
      inquiryNumber,
      customerId: 'IVT-CUSTOMER',
      customerName: 'IVT Customer',
      status: input.status ?? 'SUBMITTED',
      versionNo: input.versionNo ?? 1,
      isCurrent: input.isCurrent ?? true,
      inquiryGroupKey: input.groupKey ?? inquiryNumber,
      supersedesInquiryId: input.supersedesInquiryId ?? null,
      incoterms: 'FOB',
      commercialMetadata: {
        displayInquiryNumber: inquiryNumber,
        ...(input.portalLifecycle ? { portalLifecycle: input.portalLifecycle } : {}),
        ...(input.v2 ? { workflowChannel: 'V2_CONFIGURATION' } : {}),
      } as Prisma.InputJsonValue,
      lines: {
        create: [
          {
            lineNumber: 1,
            materialNumber: 'IVT-MAT-1',
            cableDescription: 'Test cable',
            requestedQuantity: 1,
            quantityUom: 'M',
            requestedLengthMeters: 100,
            status: 'DRAFT',
          },
        ],
      },
    },
    include: { lines: true },
  });
}

async function family(groupKey: string) {
  return getPrisma()!.commercialInquiry.findMany({
    where: { inquiryGroupKey: groupKey },
    orderBy: { versionNo: 'asc' },
  });
}

async function cleanup() {
  const prisma = getPrisma();
  if (!prisma) return;
  const rows = await prisma.commercialInquiry.findMany({
    where: { OR: [{ inquiryNumber: { startsWith: PREFIX } }, { inquiryGroupKey: { startsWith: PREFIX } }] },
    select: { id: true, inquiryNumber: true },
  });
  const ids = rows.map((r) => r.id);
  const quotes = await prisma.commercialQuotation.findMany({ where: { inquiryId: { in: ids } }, select: { id: true } });
  await prisma.commercialQuotationLine.deleteMany({ where: { quotationId: { in: quotes.map((q) => q.id) } } });
  await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLine: { inquiryId: { in: ids } } } });
  await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: ids } } });
  await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
  await prisma.auditEvent.deleteMany({ where: { entityId: { in: rows.map((r) => r.inquiryNumber) } } });
}

describe('Inquiry versioning on PostgreSQL', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  before(cleanup);
  after(async () => {
    await cleanup();
    await disconnectPrisma();
  });

  it('a second concurrent new-version request fails with 409 and leaves exactly one Draft', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED' });
    const results = await Promise.allSettled([
      createInquiryRevision(v1.id, staff),
      createInquiryRevision(v1.id, staff),
      copyInquiryToNewVersion(v1.id, staff, { mode: 'STAFF' }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(ok.length, 1, 'exactly one copy succeeds');
    assert.equal(failed.length, 2);
    for (const f of failed) {
      const mapped = mapErrorToHttp(f.reason);
      assert.equal(mapped.status, 409, `expected 409, got ${mapped.status}: ${f.reason?.message}`);
      assert.match(String(f.reason?.message), /draft/i);
    }
    const rows = await family(v1.inquiryGroupKey!);
    const drafts = rows.filter((r) => r.status === 'DRAFT' && r.isCurrent);
    assert.equal(drafts.length, 1, 'exactly one Draft');
    assert.equal(rows.filter((r) => r.isCurrent).length, 1, 'exactly one current version');
    assert.equal(drafts[0].versionNo, 2);
  });

  it('Copy to new version is refused with 409 while a Draft exists, also from an older version', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED' });
    const v2 = await createInquiryRevision(v1.id, staff);
    await assert.rejects(createInquiryRevision(v1.id, staff), (err: any) => mapErrorToHttp(err).status === 409);
    await assert.rejects(createInquiryRevision(v2.id, staff), (err: any) => mapErrorToHttp(err).status === 409);
  });

  it('an edit never creates a version: edits on a submitted version are refused', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED' });
    const before = await family(v1.inquiryGroupKey!);
    await assert.rejects(updateInquiry(v1.id, { incoterms: 'CIF' } as any, staff), (err: any) => err.code === 'INVALID_STATE');
    await assert.rejects(
      updateInquiryLine(v1.id, v1.lines[0].id, { requestedLengthMeters: 250 } as any, staff),
      (err: any) => err.code === 'INVALID_STATE'
    );
    const after = await family(v1.inquiryGroupKey!);
    assert.equal(after.length, before.length, 'no version was created');
    const row = after.find((r) => r.id === v1.id)!;
    assert.equal(row.incoterms, 'FOB');
    assert.equal(row.isCurrent, true);
  });

  it('a Draft version is edited in place without creating a version', async () => {
    const v1 = await seedInquiry({ status: 'DRAFT' });
    await updateInquiry(v1.id, { incoterms: 'CIF' } as any, staff);
    const rows = await family(v1.inquiryGroupKey!);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].incoterms, 'CIF');
  });

  it('a header save from the screen keeps a calculated inquiry calculated, even when it carries a stale lifecycle', async () => {
    const v1 = await seedInquiry({ status: 'DRAFT', portalLifecycle: 'NOT_SUBMITTED' });
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.update({
      where: { id: v1.id },
      data: {
        commercialMetadata: {
          ...((v1.commercialMetadata || {}) as Record<string, unknown>),
          calculatedLineFingerprint: 'fp-1',
          commercialValueState: 'CALCULATED',
        } as Prisma.InputJsonValue,
      },
    });
    // The screen still holds the copy it loaded before Calculate: lifecycle OPEN, no fingerprint.
    await updateInquiry(
      v1.id,
      {
        notes: 'cosmetic note',
        commercialMetadata: { portalLifecycle: 'OPEN', commercialValueState: 'RECALCULATION_REQUIRED', destinationPort: 'Alexandria' },
      } as any,
      staff
    );
    const row = await prisma.commercialInquiry.findUnique({ where: { id: v1.id } });
    const meta = (row!.commercialMetadata || {}) as Record<string, unknown>;
    assert.equal(meta.portalLifecycle, 'NOT_SUBMITTED');
    assert.equal(meta.calculatedLineFingerprint, 'fp-1');
    assert.equal(meta.commercialValueState, 'CALCULATED');
    assert.equal(meta.destinationPort, 'Alexandria', 'the screen-owned field is saved');
    assert.equal(row!.notes, 'cosmetic note');
    assert.equal(row!.versionNo, 1);
  });

  it('an approved version is locked; Copy to new version gives V(n+1) and leaves the original unchanged', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED', portalLifecycle: 'ACCEPTED' });
    const beforeRow = await getPrisma()!.commercialInquiry.findUnique({ where: { id: v1.id }, include: { lines: true } });
    await assert.rejects(updateInquiry(v1.id, { notes: 'x' } as any, staff), (err: any) => err.message === INQUIRY_LOCKED_LINE);
    await assert.rejects(
      updateInquiryLine(v1.id, v1.lines[0].id, { requestedLengthMeters: 5 } as any, staff),
      (err: any) => err.message === INQUIRY_LOCKED_LINE
    );
    // Nor is it calculated again, whatever the screen shows.
    await assert.rejects(preparePortalCalculateTarget(v1.id, staff), (err: any) => err.message === INQUIRY_LOCKED_LINE);
    const v2 = await createInquiryRevision(v1.id, staff);
    assert.equal(v2.versionNo, 2);
    assert.equal(v2.status, 'DRAFT');
    assert.equal(v2.supersedesInquiryId, v1.id);
    const afterRow = await getPrisma()!.commercialInquiry.findUnique({ where: { id: v1.id }, include: { lines: true } });
    // Only the "current" pointer moves; every other field of the approved version is unchanged.
    assert.equal(afterRow!.isCurrent, false);
    const strip = (row: any) => ({ ...row, isCurrent: undefined, updatedAt: undefined, lines: row.lines.map((l: any) => ({ ...l, updatedAt: undefined })) });
    assert.deepEqual(strip(afterRow), strip(beforeRow));
    const log = await getPrisma()!.auditEvent.findMany({ where: { entityId: v1.inquiryNumber } });
    assert.ok(log.some((e) => e.action === 'COPIED_TO_NEW_VERSION'), 'the original keeps its own change log entry');
  });

  it('copying an older version makes the copy the newest, current version', async () => {
    const v1 = await seedInquiry({ status: 'SUBMITTED', portalLifecycle: 'ACCEPTED' });
    const v2 = await createInquiryRevision(v1.id, staff);
    await getPrisma()!.commercialInquiry.update({
      where: { id: v2.id },
      data: { status: 'SUBMITTED', commercialMetadata: { portalLifecycle: 'ACCEPTED' } as Prisma.InputJsonValue },
    });
    const v3 = await createInquiryRevision(v1.id, staff);
    assert.equal(v3.versionNo, 3);
    assert.equal(v3.supersedesInquiryId, v1.id);
    const rows = await family(v1.inquiryGroupKey!);
    assert.deepEqual(rows.filter((r) => r.isCurrent).map((r) => r.id), [v3.id]);
  });

  it('the database refuses a second current Draft for one inquiry', async () => {
    const v1 = await seedInquiry({ status: 'DRAFT' });
    await assert.rejects(
      seedInquiry({ status: 'DRAFT', groupKey: v1.inquiryGroupKey!, versionNo: 2 }),
      (err: any) => err.code === 'P2002'
    );
  });
  it('no write route changes an approved or earlier version (409 with the locked line, nothing changed)', async () => {
    const prisma = getPrisma()!;
    const approvedVip = await seedInquiry({ status: 'DRAFT', portalLifecycle: 'ACCEPTED', v2: true });
    const approvedSubmitted = await seedInquiry({ status: 'SUBMITTED', portalLifecycle: 'ACCEPTED', v2: true });
    const older = await seedInquiry({ status: 'SUBMITTED', portalLifecycle: 'ACCEPTED', v2: true });
    await createInquiryRevision(older.id, staff);
    for (const row of [approvedVip, approvedSubmitted, older]) {
      // Seed one attachment of each kind directly, so the delete routes have something to refuse.
      const attachment = await prisma.commercialInquiryAttachment.create({
        data: { inquiryId: row.id, fileName: 'seed.txt', mimeType: 'text/plain', byteSize: 1, content: Buffer.from('x'), uploadedBy: 'seed' },
      });
      const lineAttachment = await prisma.commercialInquiryLineAttachment.create({
        data: { inquiryLineId: row.lines[0].id, kind: 'TECHNICAL_OFFER', fileName: 'seed.pdf', mimeType: 'application/pdf', byteSize: 1, content: Buffer.from('x'), uploadedBy: 'seed' },
      });
      const before = await prisma.commercialInquiry.findUnique({ where: { id: row.id }, include: { lines: true, attachments: true } });
      const writes: Array<[string, () => Promise<unknown>]> = [
        ['header edit', () => updateInquiry(row.id, { notes: 'changed' } as any, staff)],
        ['line edit', () => updateInquiryLine(row.id, row.lines[0].id, { requestedLengthMeters: 5 } as any, staff)],
        ['add line', () => addInquiryLine(row.id, { materialNumber: 'IVT-MAT-2', requestedQuantity: 1 } as any, staff)],
        ['add configured line', () => addV2InquiryLine(row.id, { materialNumber: 'IVT-MAT-2', quantity: 1 } as any, staff)],
        ['upload document', () => addInquiryAttachment(row.id, { fileName: 'a.txt', contentBase64: Buffer.from('a').toString('base64') }, staff)],
        ['delete document', () => deleteInquiryAttachment(row.id, attachment.id, staff)],
        ['upload technical offer', () => upsertInquiryLineAttachment(row.lines[0].id, { kind: 'TECHNICAL_OFFER', fileName: 'b.pdf', contentBase64: Buffer.from('b').toString('base64') }, staff)],
        ['delete technical offer', () => deleteInquiryLineAttachment(row.lines[0].id, lineAttachment.id, staff)],
        ['calculate cost', () => calculateInquiryCost(row.id, staff)],
        ['save cutting plan', () => persistV2CuttingLengthPlan(row.id, row.lines[0].id, { totalLengthM: 100 } as any, staff)],
        ['create drum plan', () => createDraftV2DrumPlan(row.id, row.lines[0].id, { selectionMethod: 'AUTOMATIC', totalOrderLengthM: 100 } as any, staff)],
        ['validate drum plan', () => validateV2DrumPlan(row.id, row.lines[0].id, 'no-plan', staff)],
        ['confirm drum plan', () => confirmV2DrumPlan(row.id, row.lines[0].id, 'no-plan', staff)],
        ['run costing', () => calculateV2CostingRun(row.id, row.lines[0].id, staff)],
        ['calculate container options', () => calculateInquiryContainerOptions(row.id, staff, { region: 'Europe' })],
        ['select container option', () => selectInquiryContainerOption(row.id, staff, { typeCode: '40HC', region: 'Europe' })],
        ['create shipment group', () => createShipmentGroup(row.id, { deliveryAllocationMode: 'ENTIRE_INQUIRY' } as any, staff)],
        ['create container study', () => createContainerStudy(row.id, { shipmentGroupId: 'none', stuffingMethod: 'Rolling', region: 'Europe' }, staff)],
        ['engineering status', () => transitionV2InquiryEngineeringStatus(row.id, 'ENGINEERING_REVIEW' as any, staff)],
      ];
      const lockOnly = new Set(writes.slice(9).map(([name]) => name));
      for (const [name, write] of writes) {
        await assert.rejects(write(), (err: any) => {
          const mapped = mapErrorToHttp(err);
          assert.equal(mapped.status, 409, `${name} on V${row.versionNo} (${row.status}) should be 409, got ${mapped.status}: ${err?.message}`);
          if (lockOnly.has(name)) {
            // These routes have other 409 rules too (costing lock, missing plan), so check it was the version lock.
            assert.equal(err?.message, inquiryWriteLockedReason(before as any), `${name} must be refused by the version lock, not another rule`);
          }
          return true;
        });
      }
      const after = await prisma.commercialInquiry.findUnique({ where: { id: row.id }, include: { lines: true, attachments: true } });
      assert.equal(after!.notes, before!.notes);
      assert.equal(after!.lines.length, before!.lines.length);
      assert.equal(after!.lines[0].requestedLengthMeters?.toString(), before!.lines[0].requestedLengthMeters?.toString());
      assert.equal(after!.attachments.length, before!.attachments.length);
      assert.equal(await prisma.commercialInquiryLineAttachment.count({ where: { inquiryLineId: row.lines[0].id } }), 1);
      assert.equal(await prisma.v2CuttingLengthPlan.count({ where: { inquiryLineId: row.lines[0].id } }), 0, 'no cutting plan');
      assert.equal(await prisma.v2DrumPlan.count({ where: { inquiryLineId: row.lines[0].id } }), 0, 'no drum plan');
      assert.equal(await prisma.costingCalculation.count({ where: { inquiryId: row.id } }), 0, 'no costing run');
      assert.equal(await prisma.containerShipmentGroup.count({ where: { inquiryId: row.id } }), 0, 'no shipment group');
      assert.equal(await prisma.containerStudy.count({ where: { inquiryId: row.id } }), 0, 'no container study');
      assert.equal(after!.status, before!.status, 'status did not move');
      await prisma.commercialInquiryLine.update({ where: { id: row.lines[0].id }, data: { materialNumber: 'IVT-TDS-MAT' } });
      await prisma.commercialInquiryLineAttachment.deleteMany({ where: { inquiryLineId: row.lines[0].id } });
      // Count line reads: the lock must stop the attach before it even looks for lines without an offer.
      const lineDelegate = prisma.commercialInquiryLine as any;
      const realFindMany = lineDelegate.findMany;
      let lineReads = 0;
      lineDelegate.findMany = (...args: unknown[]) => {
        lineReads += 1;
        return realFindMany.apply(lineDelegate, args);
      };
      try {
        assert.deepEqual(await attachMissingLineTds(row.id, staff), [], 'the system TDS attach adds nothing to a locked version');
      } finally {
        lineDelegate.findMany = realFindMany;
      }
      assert.equal(lineReads, 0, 'the system TDS attach stops at the version lock');
      assert.equal(await prisma.commercialInquiryLineAttachment.count({ where: { inquiryLineId: row.lines[0].id } }), 0);
    }
    const approvedFamily = await family(approvedSubmitted.inquiryGroupKey!);
    assert.equal(approvedFamily.length, 1, 'no write created a version');
  });

  it('inquiry V4 on an inquiry whose quotation is V3 takes quotation V4; the V3 quotation stays as history', async () => {
    const prisma = getPrisma()!;
    const v3 = await seedInquiry({ status: 'SUBMITTED', portalLifecycle: 'ACCEPTED', versionNo: 3 });
    const quoteNumber = `${PREFIX}-Q`;
    const q3 = await prisma.commercialQuotation.create({
      data: {
        quotationNumber: quoteNumber,
        inquiryId: v3.id,
        customerId: v3.customerId,
        customerName: v3.customerName,
        versionNo: 3,
        inquiryVersionNo: 3,
        isCurrent: true,
        status: 'SUBMITTED',
        issuedAt: new Date(),
        workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
      },
    });
    const v4 = await createInquiryRevision(v3.id, staff);
    assert.equal(v4.versionNo, 4);
    const identity = await resolveV2QuotationNumberForInquiryVersion(v4 as any, staff);
    assert.deepEqual(identity, { value: quoteNumber, versionNo: 4, supersedesQuotationId: q3.id });
    const history = await prisma.commercialQuotation.findUnique({ where: { id: q3.id } });
    assert.equal(history!.quotationNumber, quoteNumber);
    assert.equal(history!.versionNo, 3, 'the issued V3 quotation keeps its number and version');
    assert.equal(history!.inquiryId, v3.id);
  });
});
