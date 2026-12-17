import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import type { RequestActor } from '../auth';
import { linesWithNewCableAwaitingApproval, runQuotationFlowAction } from '../quotationFlowService';
import { getTechnicalOfficeQuotation, uploadTechnicalOffer } from '../quotationFlowTechnicalRepository';
import { createV2QuotationDraft, getV2QuotationReadiness } from '../v2QuotationRepository';
import { loadImportedCableCalculationEvidence } from '../importedCableCalculationEvidence';
import { evaluateMissingSnapshotForCalculation, importedCableSatisfiesCalculationEngineering, isOfficialImportedCableIdentity } from '../../domain/importedCableCalculationAuthority';
import { approveQuotationLineCable, buildQuotationLineCable } from './quotationNewCableService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * A custom cable on a Sales quotation becomes a real cable: the engineer saves it into the Cable Master with its
 * BOM (waiting), the Technical Office manager approves it, and only then can Sales create the V2 offer draft.
 */
describe('new cable built on a Technical Office quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `NC${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const rm = [`NCRM-CU-${stamp}`, `NCRM-PVC-${stamp}`];
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };
  let customerId = '';
  let seq = 0;

  async function person(key: string, role: string): Promise<RequestActor> {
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
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
  }

  /** A V2 Sales quotation with one custom line (no material number), sent to the Technical Office and taken. */
  async function takenQuotation() {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        customerMasterId: customerId,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION' },
        lines: { create: [{ lineNumber: 1, materialNumber: null, cableDescription: 'Special Cu/PVC/PVC 3x50 mm2', requestedLengthMeters: 1000 }] },
      },
      include: { lines: true },
    });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng);
    return { id: row.id, lineId: row.lines[0].id };
  }

  const cableInput = (materialNumber: string) => ({
    materialNumber,
    description: `Special Cu/PVC/PVC 3x50 mm2 ${stamp}`,
    outerDiameterMm: 28,
    weightKgKm: 2100,
    attributes: { conductor: 'Copper', cores: '3', conductorSize: '50', insulation: 'PVC', sheath: 'PVC' },
    bomLines: [
      { rawMaterialCode: rm[0], consumption: 1.45, uom: 'kg', stage: 'CONDUCTOR' },
      { rawMaterialCode: rm[1], consumption: 0.6, uom: 'kg', stage: 'SHEATH' },
    ],
  });

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await person('cost', 'COSTING_USER');
    const customer = await prisma.customer.create({ data: { code: `NCC-${stamp}`, name: `Owner ${stamp}` } });
    customerId = customer.id;
    for (const code of rm) {
      await prisma.rawMaterial.create({ data: { code, description: `Test ${code}`, uom: 'kg', sourceBatch: stamp } });
    }
  });

  after(async () => {
    const prisma = getPrisma()!;
    const cables = await prisma.cableMaster.findMany({ where: { sourceBatch: { startsWith: `TO-QUOTATION:INQ-${stamp}` } }, select: { materialNumber: true } });
    const numbers = cables.map((c) => c.materialNumber);
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: inquiries.map((i) => i.id) } } }).catch(() => undefined);
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...numbers, ...inquiries.map((i) => i.id)] } } }).catch(() => undefined);
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiries.map((i) => i.id) } } });
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: numbers } } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: numbers } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: numbers } } });
    await prisma.rawMaterial.deleteMany({ where: { code: { in: rm } } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('build → waiting; Release and the offer draft are refused with the reason; manager approves; the offer draft is created', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation();
    const material = `NC-${stamp}-A`;

    const built = await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    const builtLine = built.lines.find((l) => l.id === q.lineId)!;
    assert.equal(builtLine.newCable?.status, 'PENDING_APPROVAL');
    assert.equal(builtLine.newCable?.materialNumber, material);
    assert.equal(builtLine.newCable?.cable?.bomLines.length, 2);
    assert.equal(built.canApproveNewCables, false, 'an engineer does not approve');

    const master = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } });
    assert.equal(master.approvalStatus, 'PENDING_TO_APPROVAL');
    assert.equal(master.visibilityScope, 'CUSTOMER_ONLY');
    assert.equal(master.ownerCustomerId, customerId);
    const line0 = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.equal(line0.materialNumber, null, 'an unapproved cable is not put on the line');

    // Not approved: the gate does not accept the cable.
    const before = await loadImportedCableCalculationEvidence(material);
    assert.equal(evaluateMissingSnapshotForCalculation({ lineNumber: 1, importedCable: before }).status, 'BLOCK');

    // Release waits for the manager, with the reason.
    await uploadTechnicalOffer(q.id, q.lineId, pdf, people.eng);
    assert.equal((await linesWithNewCableAwaitingApproval(q.id)).length, 1);
    await assert.rejects(runQuotationFlowAction(q.id, { action: 'release' }, people.eng), /waiting for the Technical Office manager's approval/);

    // An engineer cannot approve.
    await assert.rejects(approveQuotationLineCable(q.id, q.lineId, people.eng), /Only a Technical Office manager/);

    const approved = await approveQuotationLineCable(q.id, q.lineId, people.manager);
    assert.equal(approved.lines.find((l) => l.id === q.lineId)?.newCable?.status, 'APPROVED');
    const line1 = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.equal(line1.materialNumber, material);
    assert.equal((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } })).approvalStatus, 'APPROVED');

    // Approved: the gate passes for this cable (approved mapping + approved master + BOM), with no digit rule.
    const after = await loadImportedCableCalculationEvidence(material);
    assert.equal(isOfficialImportedCableIdentity(material), false, 'not an 8-digit catalog number');
    assert.equal(importedCableSatisfiesCalculationEngineering(after), true, 'approved master + approved mapping + BOM');
    assert.equal(evaluateMissingSnapshotForCalculation({ lineNumber: 1, importedCable: after }).status, 'PASS');
    assert.equal((await linesWithNewCableAwaitingApproval(q.id)).length, 0);

    await runQuotationFlowAction(q.id, { action: 'release' }, people.eng);
    await runQuotationFlowAction(q.id, { action: 'costing_complete', comment: 'Done' }, people.costing);
    const draft = await createV2QuotationDraft(q.id, people.sales);
    assert.ok(draft);
    const quotationLine = await prisma.commercialQuotationLine.findFirst({ where: { inquiryLineId: q.lineId } });
    assert.equal(quotationLine?.materialNumber, material);
  });

  it('before approval Sales cannot create the offer draft, and the readiness reads why', async () => {
    const q = await takenQuotation();
    const material = `NC-${stamp}-B`;
    await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    // Release is refused while the cable waits, so the version stays unreleased and cannot be priced.
    await assert.rejects(createV2QuotationDraft(q.id, people.sales), /has not been released yet, so it cannot be priced/);
    // The V2 panel's readiness names the waiting cable rather than a missing V2 snapshot.
    const readiness = await getV2QuotationReadiness(q.id, people.sales, 'CREATE_DRAFT');
    assert.equal(readiness.ready, false);
    assert.ok(
      readiness.blockingReasons.includes(`Line 1: the new cable ${material} built by the Technical Office is waiting for the Technical Office manager's approval.`),
      readiness.blockingReasons.join(' | ')
    );
    assert.ok(!readiness.blockingReasons.some((r) => /snapshot/i.test(r)), readiness.blockingReasons.join(' | '));
  });

  it('saving again before approval replaces the cable and its BOM; a number already in the Cable Master is refused', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation();
    const first = `NC-${stamp}-C1`;
    const second = `NC-${stamp}-C2`;
    await buildQuotationLineCable(q.id, q.lineId, cableInput(first), people.eng);
    await buildQuotationLineCable(q.id, q.lineId, { ...cableInput(first), weightKgKm: 2200 }, people.eng);
    assert.equal(Number((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: first } })).weight), 2200);
    await buildQuotationLineCable(q.id, q.lineId, cableInput(second), people.eng);
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: first } }), 0, 'the earlier pending number is taken out');
    assert.equal(await prisma.cableBomLine.count({ where: { cableMaterialNumber: second } }), 2);

    const other = await takenQuotation();
    await assert.rejects(buildQuotationLineCable(other.id, other.lineId, cableInput(second), people.eng), /already in the Cable Master/);
    await assert.rejects(
      buildQuotationLineCable(other.id, other.lineId, { ...cableInput(`NC-${stamp}-D`), bomLines: [{ rawMaterialCode: 'NOPE-RM', consumption: 1, uom: 'kg', stage: 'CONDUCTOR' }] }, people.eng),
      /Raw material not in master data/
    );
    const view = await getTechnicalOfficeQuotation(q.id, people.manager);
    assert.equal(view.canApproveNewCables, true);
  });
});
