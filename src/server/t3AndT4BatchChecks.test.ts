import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from './db';
import { seedDevelopmentUsers } from './identityService';
import { hashPassword } from '../domain/passwordService';
import {
  addInquiryLine,
  createInquiry,
  createInquiryRevision,
  deleteInquiryLine,
  getInquiryById,
  updateInquiry,
  updateInquiryLine,
} from './commercialRepository';
import { createV2QuotationDraftForVipCalculate } from './v2QuotationRepository';
import { V2_COSTING_WORKFLOW_CHANNEL } from '../domain/v2CostingRequestService';
import {
  canReviseEditableInquiry,
  isRevisionWorthyHeaderPatch,
} from '../domain/inquiryPortalLifecycle';
import type { RequestActor } from './auth';
import { randomTestPassword } from './testCredentials';

const PW_T3PASS = randomTestPassword('T3Pass');

dotenv.config();

describe('Phase 2 T3 and T4 checks', () => {
  const stamp = `T3T4${Date.now().toString(36)}`;
  let customerMasterId = '';
  let actor: RequestActor;
  const createdInquiryIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    await seedDevelopmentUsers();
    const prisma = getPrisma()!;

    const customer = await prisma.customer.create({
      data: {
        code: `C-${stamp}`,
        name: `T3 Customer ${stamp}`,
        status: 'ACTIVE',
        defaultInquiryProcessCode: 'VIP_FAST_TRACK',
      },
    });
    customerMasterId = customer.id;

    const user = await prisma.userAccount.create({
      data: {
        username: `t3-${stamp}`,
        email: `t3-${stamp}@test.local`,
        fullName: 'T3 Test User',
        passwordHash: await hashPassword(PW_T3PASS),
        userType: 'customer',
        isActive: true,
        status: 'ACTIVE',
      },
    });

    actor = {
      id: user.id,
      name: 'T3 Test User',
      email: user.email,
      userType: 'customer',
      customerId: customer.code,
      customerMasterIds: [customer.id],
      customerScopeKeys: [customer.code, customer.id],
    };
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      await prisma.commercialQuotation.deleteMany({ where: { customerId: `C-${stamp}` } });
      await prisma.costingRun.deleteMany({ where: { costingRunNumber: `CR-${stamp}-T4` } });
      await prisma.costingCalculation.deleteMany({ where: { calculationNumber: `CC-${stamp}-T4` } });
      await prisma.commercialInquiry.deleteMany({ where: { customerId: `C-${stamp}` } });
      await prisma.customer.deleteMany({ where: { id: customerMasterId } });
      await prisma.userAccount.deleteMany({ where: { email: `t3-${stamp}@test.local` } });
    }
    await disconnectPrisma();
  });

  it('T3 unit: identifies revision-worthy header fields vs cosmetic fields', () => {
    const current = {
      currency: 'USD',
      incoterms: 'FOB',
      paymentTerms: 'LC at sight',
      deliveryTerms: 'Alexandria',
      requestedDeliveryDate: new Date('2026-12-20T00:00:00.000Z'),
      projectName: 'Grid Phase 1',
    };
    assert.equal(isRevisionWorthyHeaderPatch(current, { notes: 'cosmetic', contactPerson: 'Jane' }), false);
    assert.equal(isRevisionWorthyHeaderPatch(current, { currency: 'USD', projectName: 'Grid Phase 1' }), false);
    assert.equal(isRevisionWorthyHeaderPatch(current, { incoterms: 'CIF' }), true);
    assert.equal(isRevisionWorthyHeaderPatch(current, { currency: 'EUR' }), true);
    assert.equal(isRevisionWorthyHeaderPatch(current, { projectName: 'Grid Phase 2' }), true);
    assert.equal(
      isRevisionWorthyHeaderPatch(current, { requestedDeliveryDate: '2026-12-25' }),
      true
    );

    assert.equal(canReviseEditableInquiry({ status: 'DRAFT', commercialMetadata: { portalLifecycle: 'OPEN' } }).ok, false);
    assert.equal(canReviseEditableInquiry({ status: 'SUBMITTED', isCurrent: true }).ok, true);
    // Owner decision (16 Dec): Calculate does not lock; Approve & Send to Sales does.
    assert.equal(
      canReviseEditableInquiry({
        status: 'DRAFT',
        isCurrent: true,
        commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED' },
      }).ok,
      false
    );
    assert.equal(
      canReviseEditableInquiry({
        status: 'DRAFT',
        isCurrent: true,
        commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', submittedToSales: true },
      }).ok,
      true
    );
  });

  it('T3: edit-while-DRAFT stays V1, cosmetic-only edit after submit stays V1, meaningful edit after submit creates V2 automatically', async () => {
    const prisma = getPrisma()!;
    const v1 = await createInquiry(
      {
        customerId: `C-${stamp}`,
        customerName: `T3 Customer ${stamp}`,
        projectName: 'Original Project',
        currency: 'USD',
        incoterms: 'FOB',
      },
      actor
    );
    createdInquiryIds.push(v1.id);

    // 1) Edit while DRAFT -> stays V1
    const draftUpdated = await updateInquiry(v1.id, { projectName: 'Draft Renamed Project' }, actor);
    assert.equal(draftUpdated.id, v1.id);
    assert.equal(draftUpdated.versionNo, 1);

    // Move inquiry to SUBMITTED
    await prisma.commercialInquiry.update({
      where: { id: v1.id },
      data: {
        status: 'SUBMITTED',
        commercialMetadata: {
          ...(draftUpdated.commercialMetadata as Record<string, unknown>),
          portalLifecycle: 'NOT_SUBMITTED',
        },
      },
    });

    // 2) Notes-only edit after submit -> stays V1, keeps status SUBMITTED. The header (contact person included)
    // is fixed for the customer once the inquiry went to Sales (owner decision, 16 Dec).
    await assert.rejects(
      updateInquiry(v1.id, { contactPerson: 'Eng. Ali' }, actor),
      (err: any) => err.code === 'INVALID_STATE'
    );
    const cosmetic = await updateInquiry(v1.id, { notes: 'Updated remark only' }, actor);
    assert.equal(cosmetic.id, v1.id);
    assert.equal(cosmetic.versionNo, 1);
    assert.equal(cosmetic.status, 'SUBMITTED');
    assert.equal(cosmetic.notes, 'Updated remark only');

    // 3) Meaningful header edit after submit -> refused (item 8: an edit never creates a version)
    await assert.rejects(
      updateInquiry(v1.id, { incoterms: 'CIF', projectName: 'Revised Project' }, actor),
      (err: any) => err.code === 'INVALID_STATE' && /Copy it to a new version/.test(err.message)
    );
    const v1Still = await getInquiryById(v1.id);
    assert.equal(v1Still?.isCurrent, true);
    assert.equal(v1Still?.incoterms, 'FOB');
    assert.equal(
      await prisma.commercialInquiry.count({ where: { inquiryGroupKey: v1.inquiryGroupKey } }),
      1,
      'no version was created by the edit'
    );

    // 4) Copy to new version is the explicit way: V2 supersedes V1, then V2 is edited in place
    const v2 = await createInquiryRevision(v1.id, actor);
    assert.equal(v2.versionNo, 2);
    assert.equal(v2.status, 'DRAFT');
    assert.equal(v2.supersedesInquiryId, v1.id);
    assert.equal(v2.isCurrent, true);
    const v2Edited = await updateInquiry(v2.id, { incoterms: 'CIF', projectName: 'Revised Project' }, actor);
    assert.equal(v2Edited.id, v2.id);
    assert.equal(v2Edited.incoterms, 'CIF');
    assert.equal(v2Edited.projectName, 'Revised Project');

    const v1After = await getInquiryById(v1.id);
    assert.equal(v1After?.isCurrent, false);
  });

  it('T3: line add/update/delete after Approve & Send to Sales are refused; concurrent Copy to new version creates exactly one V2', async () => {
    const prisma = getPrisma()!;
    const v1 = await createInquiry(
      {
        customerId: `C-${stamp}`,
        customerName: `T3 Customer ${stamp}`,
        projectName: 'Line Edit Refused',
        currency: 'USD',
      },
      actor
    );
    createdInquiryIds.push(v1.id);
    const l1 = await addInquiryLine(v1.id, { cableDescription: 'Cable Line 1', requestedQuantity: 2 }, actor);

    // Mark V1 as VIP-calculated and sent to Sales (Calculate alone no longer locks: owner decision, 16 Dec).
    await prisma.commercialInquiry.update({
      where: { id: v1.id },
      data: {
        commercialMetadata: {
          ...(v1.commercialMetadata as Record<string, unknown>),
          portalLifecycle: 'NOT_SUBMITTED',
          submittedToSales: true,
        },
      },
    });

    const refused = (err: any) => err.code === 'INVALID_STATE';
    await assert.rejects(updateInquiry(v1.id, { projectName: 'Changed' }, actor), refused);
    await assert.rejects(addInquiryLine(v1.id, { cableDescription: 'Added', requestedQuantity: 5 }, actor), refused);
    await assert.rejects(updateInquiryLine(v1.id, l1.id, { requestedQuantity: 9 }, actor), refused);
    await assert.rejects(deleteInquiryLine(v1.id, l1.id, actor), refused);
    assert.equal(await prisma.commercialInquiry.count({ where: { inquiryGroupKey: v1.inquiryGroupKey } }), 1);

    // Concurrent Copy to new version -> exactly one V2 (race-safe FOR UPDATE + partial unique index)
    const race = await Promise.allSettled([createInquiryRevision(v1.id, actor), createInquiryRevision(v1.id, actor)]);
    const wins = race.filter((r) => r.status === 'fulfilled');
    const losses = race.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(wins.length, 1, `expected 1 winner, got ${JSON.stringify(race)}`);
    assert.equal(losses.length, 1);
    assert.equal(losses[0].reason?.code, 'INVALID_STATE');
    const v2 = (wins[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof createInquiryRevision>>>).value;
    assert.equal(v2.versionNo, 2);
    assert.equal(v2.lines.length, 1);

    // V2 is Draft: line edits happen in place
    const added = await addInquiryLine(v2.id, { cableDescription: 'Added on V2', requestedQuantity: 5 }, actor);
    assert.equal(added.inquiryId, v2.id);
    const v2Line1 = (await getInquiryById(v2.id))!.lines.find((l) => l.lineNumber === 1)!;
    const updated = await updateInquiryLine(v2.id, v2Line1.id, { requestedQuantity: 9 }, actor);
    assert.equal(updated.inquiryId, v2.id);
    const delRes = await deleteInquiryLine(v2.id, added.id, actor);
    assert.equal(delRes.revised, false);
    assert.equal(delRes.inquiryId, v2.id);
    const v2After = await getInquiryById(v2.id);
    assert.equal(v2After?.lines.length, 1);
    assert.equal(Number(v2After?.lines[0].requestedQuantity), 9);
  });

  it('T4: recalculating against an existing quotation refreshes inquiryVersionNo and inquirySnapshot header fields', async () => {
    const prisma = getPrisma()!;
    const inq = await prisma.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}-T4`,
        customerId: `C-${stamp}`,
        customerMasterId,
        customerName: `T3 Customer ${stamp}`,
        projectName: 'T4 Header Sync',
        currency: 'USD',
        incoterms: 'FOB',
        paymentTerms: 'LC at sight',
        deliveryTerms: 'CIF Alexandria',
        status: 'DRAFT',
        versionNo: 1,
        isCurrent: true,
        commercialMetadata: {
          workflowChannel: 'V2_CONFIGURATION',
          inquiryProcessCode: 'VIP_FAST_TRACK',
        },
        lines: {
          create: [
            {
              lineNumber: 1,
              cableDescription: 'T4 Cable Line',
              requestedQuantity: 2,
              requestedLengthMeters: 1000,
              costingReadinessStatus: 'READY',
              materialCost: 1000,
            },
          ],
        },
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
    const masterCable = await prisma.cableMaster.findFirst({ select: { materialNumber: true } });
    assert.ok(masterCable?.materialNumber, 'CableMaster row required for T4 test');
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
        calculationNumber: `CC-${stamp}-T4`,
        inquiryId: inq.id,
        inquiryLineId: lineId,
        materialNumber: masterCable.materialNumber,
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
        costingRunNumber: `CR-${stamp}-T4`,
        materialNumber: masterCable.materialNumber,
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

    const q1 = await createV2QuotationDraftForVipCalculate(inq.id, actor);
    assert.equal(q1.inquiryVersionNo, 1);
    assert.equal((q1.inquirySnapshot as Record<string, unknown>)?.incoterms, 'FOB');
    assert.equal((q1.inquirySnapshot as Record<string, unknown>)?.currency, 'USD');

    // Mutate inquiry header fields + versionNo and recalculate
    await prisma.commercialInquiry.update({
      where: { id: inq.id },
      data: {
        versionNo: 2,
        currency: 'EUR',
        incoterms: 'CIF',
        deliveryTerms: 'CIF Hamburg',
        paymentTerms: '60 days net',
      },
    });

    const q2 = await createV2QuotationDraftForVipCalculate(inq.id, actor);
    assert.equal(q2.id, q1.id);
    assert.equal(q2.inquiryVersionNo, 2);
    assert.equal(q2.currency, 'EUR');
    assert.equal(q2.incoterms, 'CIF');
    const refreshedSnap = q2.inquirySnapshot as Record<string, unknown>;
    assert.equal(refreshedSnap.incoterms, 'CIF');
    assert.equal(refreshedSnap.currency, 'EUR');
    assert.equal(refreshedSnap.deliveryTerms, 'CIF Hamburg');
    assert.equal(refreshedSnap.paymentTerms, '60 days net');
  });
});
