import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { seedDevelopmentUsers } from './identityService';
import { hashPassword } from '../domain/passwordService';
import {
  buildCurrentCommercialOfferDocument,
  createV2QuotationDraftForVipCalculate,
  issueV2Quotation,
  reserveVipQuotationNumberTx,
} from './v2QuotationRepository';
import { sendInquiryToSales } from './commercialRepository';
import { generateV2QuotationPdf } from './v2QuotationPdfService';
import { projectInquiryForActor } from './commercialProjection';
import { V2_COSTING_WORKFLOW_CHANNEL } from '../domain/v2CostingRequestService';
import { V2_QUOTATION_WORKFLOW_CHANNEL } from '../domain/v2QuotationService';
import { draftQuotationPlaceholderNumber, isDraftQuotationPlaceholder } from '../domain/quotationDraftNumber';
import type { RequestActor } from './auth';
import { randomTestPassword } from './testCredentials';

const PW_VDN = randomTestPassword('Vdn');

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Owner decision (16 Dec): while the customer has not approved, the commercial offer is a DRAFT without a
 * quotation number. Calculate uses no real number; "Approve & Send to Sales" reserves it; the offer shows it
 * once Sales issues it. Standard Workflow numbering is unchanged.
 */
describe('VIP draft offer: the quotation number is reserved at Send to Sales', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `VDN${Date.now().toString(36)}`;
  let customerMasterId = '';
  let customer: RequestActor;
  const internal: RequestActor = {
    id: `u-${stamp}`,
    name: 'Draft Number Sales',
    email: `sales-${stamp}@test.local`,
    userType: 'internal',
    permissions: { salesQuotations: true, costingPricing: true, masterData: true, technicalOffice: true },
  };
  let materialNumber = '';
  let createdCable = false;

  async function quoSerial(): Promise<number> {
    const prisma = getPrisma()!;
    const seq = await prisma.numberSequence.findUnique({ where: { code: 'QUO_COMMERCIAL' } });
    const counters = await prisma.numberSequenceCounter.findMany({ where: { sequenceCode: 'QUO_COMMERCIAL' } });
    // Numbers handed out so far: a counter row starts at 1 and moves to serial + 1 on each allocation.
    return Number(seq?.nextSerial ?? 0) + counters.reduce((sum, c) => sum + Math.max(0, Number(c.nextSerial) - 1), 0);
  }

  /** A V2 inquiry with one line ready for the draft quotation (snapshot, cutting plan, drum plan, costing). */
  async function readyInquiry(suffix: string, processCode: 'VIP_FAST_TRACK' | 'STANDARD_WORKFLOW', extra: Record<string, unknown> = {}) {
    const prisma = getPrisma()!;
    const inq = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-${suffix}`,
        customerId: `C-${stamp}`,
        customerMasterId,
        customerName: `Draft Number Customer ${stamp}`,
        currency: 'USD',
        incoterms: 'FOB',
        status: 'DRAFT',
        versionNo: 1,
        isCurrent: true,
        commercialMetadata: {
          workflowChannel: 'V2_CONFIGURATION',
          inquiryProcessCode: processCode,
          inquiryProcessSource: 'CUSTOMER_OVERRIDE',
          portalLifecycle: 'NOT_SUBMITTED',
        },
        lines: {
          create: [
            {
              lineNumber: 1,
              cableDescription: 'Draft number cable',
              materialNumber,
              requestedQuantity: 2,
              requestedLengthMeters: 1000,
              costingReadinessStatus: 'READY',
              materialCost: 1000,
            },
          ],
        },
        ...extra,
      },
      include: { lines: true },
    });
    const lineId = inq.lines[0].id;
    const snap = await prisma.v2ConfigurationSnapshot.create({
      data: {
        snapshotId: `v2cfg-${inq.inquiryNumber}-L1-v1`,
        versionNo: 1,
        inquiryLineId: lineId,
        selections: {},
        configInput: {},
        validationStatus: 'EXISTING_APPROVED',
        flowState: 'VALID',
        engineeringStatus: 'Released',
        catalogSource: 'POSTGRESQL',
        catalogAuthoritative: true,
        bomGovernanceBlocked: false,
        unresolvedBomConflictCount: 0,
        downstreamGates: {},
      },
    });
    const cut = await prisma.v2CuttingLengthPlan.create({
      data: {
        planId: `cp-${inq.inquiryNumber}-L1`,
        inquiryLineId: lineId,
        configurationSnapshotId: snap.id,
        configurationSnapshotVersionNo: 1,
        configurationSnapshotIdString: snap.snapshotId,
        nominalLengthM: 500,
        tolerancePercent: 1,
        minLengthM: 495,
        maxLengthM: 505,
        validationStatus: 'VALID',
      },
    });
    const drum = await prisma.v2DrumPlan.create({
      data: {
        planId: `dp-${inq.inquiryNumber}-L1`,
        inquiryLineId: lineId,
        configurationSnapshotId: snap.id,
        configurationSnapshotIdString: snap.snapshotId,
        cuttingLengthPlanId: cut.id,
        cuttingLengthPlanVersionNo: 1,
        cuttingLengthPlanIdString: cut.planId,
        lifecycleStatus: 'CONFIRMED',
        validationStatus: 'VALID',
        selectionMethod: 'AUTOMATIC',
        cableTolerancePercent: 1,
        totalPlannedLengthM: 1000,
        drumCount: 2,
      },
    });
    const cc = await prisma.costingCalculation.create({
      data: {
        calculationNumber: `CC-${stamp}-${suffix}`,
        inquiryId: inq.id,
        inquiryLineId: lineId,
        materialNumber,
        costingDate: new Date(),
        status: 'LOCKED',
        workflowChannel: V2_COSTING_WORKFLOW_CHANNEL,
        configurationSnapshotId: snap.id,
        cuttingLengthPlanId: cut.id,
        drumPlanId: drum.id,
        inputSnapshot: {},
        outputSnapshot: {},
      },
    });
    const cr = await prisma.costingRun.create({
      data: {
        costingRunNumber: `CR-${stamp}-${suffix}`,
        materialNumber,
        costingDate: new Date(),
        currency: 'USD',
        quantity: 2,
        lengthMeters: 1000,
        lengthKm: 1,
        materialCost: 1000,
        processCostStatus: 'READY',
        overheadCostStatus: 'READY',
        scrapCostStatus: 'READY',
        inquiryLineId: lineId,
        drumPlanId: drum.id,
        status: 'CALCULATED',
        isCurrent: true,
      },
    });
    await prisma.commercialInquiryLine.update({
      where: { id: lineId },
      data: {
        v2CurrentSnapshotId: snap.id,
        v2CurrentCuttingPlanId: cut.id,
        v2CurrentDrumPlanId: drum.id,
        costingCalculationId: cc.id,
        costingRunId: cr.id,
      },
    });
    return inq;
  }

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    await seedDevelopmentUsers();
    const prisma = getPrisma()!;
    const existing = await prisma.cableMaster.findFirst({ select: { materialNumber: true } });
    if (existing) {
      materialNumber = existing.materialNumber;
    } else {
      materialNumber = `MAT-${stamp}`;
      await prisma.cableMaster.create({
        data: {
          materialNumber,
          itemCode: materialNumber,
          customerCode: materialNumber,
          description: 'Draft number test cable',
          diameter: 20,
          weight: 500,
        },
      });
      createdCable = true;
    }
    const row = await prisma.customer.create({
      data: { code: `C-${stamp}`, name: `Draft Number Customer ${stamp}`, status: 'ACTIVE', defaultInquiryProcessCode: 'VIP_FAST_TRACK' },
    });
    customerMasterId = row.id;
    const user = await prisma.userAccount.create({
      data: {
        username: `vdn-${stamp}`,
        email: `vdn-${stamp}@test.local`,
        fullName: 'Draft Number Customer User',
        passwordHash: await hashPassword(PW_VDN),
        userType: 'customer',
        customerId: row.code,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    customer = {
      id: user.id,
      name: 'Draft Number Customer User',
      email: user.email,
      userType: 'customer',
      customerId: row.code,
      customerMasterIds: [row.id],
      customerScopeKeys: [row.code, row.id],
    };
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      const inquiries = await prisma.commercialInquiry.findMany({ where: { customerId: `C-${stamp}` }, select: { id: true } });
      const ids = inquiries.map((i) => i.id);
      await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: ids } } });
      await prisma.costingRun.deleteMany({ where: { costingRunNumber: { startsWith: `CR-${stamp}` } } });
      await prisma.costingCalculation.deleteMany({ where: { calculationNumber: { startsWith: `CC-${stamp}` } } });
      await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
      await prisma.customer.deleteMany({ where: { id: customerMasterId } });
      await prisma.userAccount.deleteMany({ where: { email: `vdn-${stamp}@test.local` } });
      if (createdCable) await prisma.cableMaster.deleteMany({ where: { materialNumber } });
    }
    await disconnectPrisma();
  });

  let v1Id = '';
  let v1Number = '';

  it('Calculate creates the VIP draft quotation without a real number (no QUO number used)', async () => {
    const inq = await readyInquiry('V1', 'VIP_FAST_TRACK');
    v1Id = inq.id;
    const before = await quoSerial();
    const draft = await createV2QuotationDraftForVipCalculate(inq.id, customer);
    assert.equal(draft.quotationNumber, draftQuotationPlaceholderNumber(inq.id));
    assert.equal(draft.versionNo, 1);
    assert.equal(draft.issuedAt, null);
    assert.equal(await quoSerial(), before, 'Calculate must not consume a QUO_COMMERCIAL number');
    // Recalculating on the same version keeps the same draft (and still no number).
    const again = await createV2QuotationDraftForVipCalculate(inq.id, customer);
    assert.equal(again.id, draft.id);
    assert.equal(again.quotationNumber, draft.quotationNumber);
    assert.equal(await quoSerial(), before);
  });

  it('the customer never reads the placeholder: projections say "Draft" and the pre-issue offer has no number', async () => {
    const prisma = getPrisma()!;
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: v1Id }, include: { lines: true, quotations: true } });
    const projected = projectInquiryForActor(row as never, customer) as unknown as { quotations: Array<{ quotationNumber: string }> };
    assert.equal(projected.quotations[0].quotationNumber, 'Draft');
    const quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: v1Id, isCurrent: true } });
    const doc = await buildCurrentCommercialOfferDocument(quotation.id, customer);
    assert.equal(doc.quotationNumber, '');
    const pdf = await generateV2QuotationPdf(quotation.id, customer, { vipFastTrack: true });
    assert.equal(pdf.quotationNumber, '');
    assert.match(pdf.html, /DRAFT — not yet issued/);
    assert.match(pdf.html, /DRAFT COMMERCIAL OFFER/);
    assert.equal(pdf.html.includes(quotation.quotationNumber), false, 'the placeholder never appears on the document');
    assert.equal((pdf.commercialOffer as { draft?: boolean }).draft, true);
  });

  it('Sales cannot issue a quotation that still carries the placeholder', async () => {
    await assert.rejects(
      () => issueV2Quotation(v1Id, internal),
      (err: unknown) => (err as { code?: string }).code === 'INVALID_STATE' && /no quotation number yet/.test((err as Error).message)
    );
  });

  it('Approve & Send to Sales reserves the real number on the draft, once (idempotent)', async () => {
    const prisma = getPrisma()!;
    const before = await quoSerial();
    const sent = await sendInquiryToSales(v1Id, { fulfillmentType: 'DIRECT_ORDER' }, customer);
    assert.equal(sent.alreadySent, false);
    const quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: v1Id, isCurrent: true } });
    assert.equal(isDraftQuotationPlaceholder(quotation.quotationNumber), false);
    assert.match(quotation.quotationNumber, /^QUO/);
    assert.equal(quotation.versionNo, 1);
    assert.equal(quotation.issuedAt, null, 'reserving the number does not issue the offer');
    assert.equal(await quoSerial(), before + 1);
    v1Number = quotation.quotationNumber;

    // Sending again and reserving again change nothing and use no number.
    const again = await sendInquiryToSales(v1Id, { fulfillmentType: 'DIRECT_ORDER' }, customer);
    assert.equal(again.alreadySent, true);
    const direct = await prisma.$transaction((tx) => reserveVipQuotationNumberTx(tx, { id: v1Id, versionNo: 1, supersedesInquiryId: null }));
    assert.equal(direct?.reserved, false);
    assert.equal(direct?.quotationNumber, v1Number);
    assert.equal(await quoSerial(), before + 1);

    // The customer still reads "Draft" until Sales issues the offer.
    const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: v1Id }, include: { lines: true, quotations: true } });
    const projected = projectInquiryForActor(row as never, customer) as unknown as { quotations: Array<{ quotationNumber: string }> };
    assert.equal(projected.quotations[0].quotationNumber, 'Draft');
    const doc = await buildCurrentCommercialOfferDocument(quotation.id, customer);
    assert.equal(doc.quotationNumber, '');
  });

  it('a new version continues the earlier version\'s real number at Send to Sales', async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiry.update({ where: { id: v1Id }, data: { isCurrent: false } });
    const v2 = await readyInquiry('V2', 'VIP_FAST_TRACK', { versionNo: 2, supersedesInquiryId: v1Id, inquiryGroupKey: `INQ-${stamp}-V1` });
    const before = await quoSerial();
    const draft = await createV2QuotationDraftForVipCalculate(v2.id, customer);
    assert.equal(draft.quotationNumber, draftQuotationPlaceholderNumber(v2.id), 'the new version is a numberless draft too');
    assert.equal(draft.versionNo, 2);
    const v1Quotation = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: v1Id } });
    assert.equal(draft.supersedesQuotationId, v1Quotation.id);
    await sendInquiryToSales(v2.id, { fulfillmentType: 'DIRECT_ORDER' }, customer);
    const reserved = await prisma.commercialQuotation.findFirstOrThrow({ where: { inquiryId: v2.id, isCurrent: true } });
    assert.equal(reserved.quotationNumber, v1Number);
    assert.equal(reserved.versionNo, 2);
    assert.equal(await quoSerial(), before, 'continuing a number uses no new one');
  });

  it('Standard Workflow is unchanged: its draft quotation gets a real number at creation', async () => {
    const inq = await readyInquiry('STD', 'STANDARD_WORKFLOW');
    const before = await quoSerial();
    const draft = await createV2QuotationDraftForVipCalculate(inq.id, internal);
    assert.equal(isDraftQuotationPlaceholder(draft.quotationNumber), false);
    assert.match(draft.quotationNumber, /^QUO/);
    assert.equal(await quoSerial(), before + 1);
    assert.equal(draft.workflowChannel, V2_QUOTATION_WORKFLOW_CHANNEL);
  });
});
