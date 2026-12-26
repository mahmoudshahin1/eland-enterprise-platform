import assert from 'node:assert/strict';
import { REQUEST_FILE } from '../requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import type { RequestActor } from '../auth';
import { linesWithNewCableAwaitingApproval, runQuotationFlowAction } from '../quotationFlowService';
import { getTechnicalOfficeQuotation, uploadTechnicalOffer } from '../quotationFlowTechnicalRepository';
import { createV2QuotationDraft, getV2QuotationReadiness, issueV2Quotation, persistV2QuotationPricing, recordCustomerQuotationDecision } from '../v2QuotationRepository';
import { loadImportedCableCalculationEvidence } from '../importedCableCalculationEvidence';
import { evaluateMissingSnapshotForCalculation, importedCableSatisfiesCalculationEngineering, isOfficialImportedCableIdentity } from '../../domain/importedCableCalculationAuthority';
import { approveQuotationLineCable, buildQuotationLineCable } from './quotationNewCableService';
import { addQuotationCablesInBulk, quotationLibraryContext, rematchQuotationCables, useCableMatchOnLine } from './technicalQuotationCableService';
import { findLibraryCable } from './cableLibraryRepository';
import { setAdminSetting } from '../platform/settingsRegistry';
import { listCableImports } from './cableImportService';
import { buildPricingScopeKey } from '../../domain/commercialPricingEngine';
import { updateInquiryLine } from '../commercialRepository';
import { addTechnicalOfficeLine, deleteTechnicalOfficeLine } from '../quotationFlowTechnicalRepository';
import { copyInquiryAsNew, copyInquiryToNewVersion } from '../inquiryPortalLifecycleRepository';
import { persistV2ConfigurationSnapshot } from '../v2InquiryConfigurationRepository';
import { deleteTechnicalOfficeTeams, deleteTestInquiries, ensureCostingReferenceData, removeCostingReferenceData, technicalOfficeTeam } from '../costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * A custom cable on a Sales quotation becomes a real cable: the engineer saves it with its BOM and the quotation goes on
 * with it; a Technical Office manager or Section Head adds it to the Cable Master whenever they like.
 */
describe('new cable built on a Technical Office quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `NC${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const rm = [`NCRM-CU-${stamp}`, `NCRM-PVC-${stamp}`];
  const drum = `NCDRUM-${stamp}`;
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };
  let customerId = '';
  let otherCustomerId = '';
  let seq = 0;
  let costingRef: Awaited<ReturnType<typeof ensureCostingReferenceData>> | null = null;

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
  async function takenQuotation(opts: { owner?: string; send?: boolean; madeBySales?: boolean } = {}) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const owner = opts.owner ?? customerId;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}-${owner}`,
        customerName: `Customer ${stamp}`,
        customerMasterId: owner,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', ...(opts.madeBySales ? { inquiryProcessSource: 'CREATED_BY_SALES' } : {}) },
        lines: { create: [{ lineNumber: 1, materialNumber: null, cableDescription: 'Special Cu/PVC/PVC 3x50 mm2', requestedLengthMeters: 1000 }] },
      },
      include: { lines: true },
    });
    if (opts.send !== false) await sendAndTake(row.id);
    return { id: row.id, number, lineId: row.lines[0].id };
  }

  async function sendAndTake(id: string) {
    await runQuotationFlowAction(id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(id, { action: 'take' }, people.eng);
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

  /** What the manager's Approve button sends: the cable as the page showed it. */
  function reviewed(view: Awaited<ReturnType<typeof getTechnicalOfficeQuotation>>, lineId: string) {
    const nc = view.lines.find((l) => l.id === lineId)?.newCable;
    assert.ok(nc, 'the line shows its new cable');
    return { materialNumber: nc.materialNumber, builtAt: nc.builtAt, cableUpdatedAt: nc.cable?.updatedAt ?? null };
  }

  /** An approved catalog cable shared with every customer (for "Use this" and Add cable). */
  async function catalogCable(suffix: string, approvalStatus = 'APPROVED', extra: Record<string, unknown> = {}) {
    const materialNumber = `NC-${stamp}-${suffix}`;
    await getPrisma()!.cableMaster.create({
      data: {
        materialNumber,
        itemCode: materialNumber,
        customerCode: 'ALL',
        description: `Catalog Cu/PVC/PVC 3x50 mm2 ${suffix}`,
        conductor: 'Copper',
        cores: '3',
        conductorSize: '50',
        insulation: 'PVC',
        sheath: 'PVC',
        diameter: 28,
        weight: 2100,
        approvalStatus,
        sourceBatch: `TO-QUOTATION:INQ-${stamp}-catalog`,
        ...extra,
      },
    });
    return materialNumber;
  }

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng = await person('eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await person('cost', 'COSTING_USER');
    const customer = await prisma.customer.create({ data: { code: `NCC-${stamp}`, name: `Owner ${stamp}` } });
    customerId = customer.id;
    const other = await prisma.customer.create({ data: { code: `NCO-${stamp}`, name: `Other ${stamp}` } });
    otherCustomerId = other.id;
    for (const code of rm) {
      await prisma.rawMaterial.create({ data: { code, description: `Test ${code}`, uom: 'kg', sourceBatch: stamp, priceStatus: 'CONFIGURED', currency: 'USD' } });
      await prisma.rawMaterialPrice.create({
        data: { rawMaterialCode: code, price: 5, currency: 'USD', uom: 'kg', priceBasis: 'PER_KG', workflowStatus: 'APPROVED', isCurrent: true, temporalStatus: 'EFFECTIVE', effectiveFrom: new Date('2026-01-01'), priceDate: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date(), sourceBatch: stamp },
      });
    }
    await prisma.drumMaster.create({
      data: { drumCode: drum, drumType: 'Wooden', flange: 1800, barrel: 1000, innerWidth: 1100, outerWidth: 1280, capacity: 4000, maxWeight: 6000, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', unitPrice: 260, priceCurrency: 'USD', sourceBatch: stamp },
    });
    costingRef = await ensureCostingReferenceData(stamp);
  });

  after(async () => {
    const prisma = getPrisma()!;
    const cables = await prisma.cableMaster.findMany({ where: { sourceBatch: { startsWith: `TO-QUOTATION:INQ-${stamp}` } }, select: { materialNumber: true } });
    const numbers = cables.map((c) => c.materialNumber);
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: inquiries.map((i) => i.id) } } }).catch(() => undefined);
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...numbers, ...inquiries.map((i) => i.id)] } } }).catch(() => undefined);
    await prisma.epcSalesOrder.deleteMany({ where: { inquiryId: { in: inquiries.map((i) => i.id) } } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: numbers } } });
    await prisma.cableEngineeringMapping.deleteMany({ where: { materialNumber: { in: numbers } } });
    const runs = await prisma.costingRun.findMany({ where: { materialNumber: { in: numbers } }, select: { id: true } });
    await prisma.costingLine.deleteMany({ where: { costingRunId: { in: runs.map((r) => r.id) } } }).catch(() => undefined);
    await prisma.costingRun.deleteMany({ where: { materialNumber: { in: numbers } } });
    await prisma.commercialPricingRule.deleteMany({ where: { cableMaterialNumber: { in: numbers } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: numbers } } });
    await prisma.rawMaterialPrice.deleteMany({ where: { rawMaterialCode: { in: rm } } });
    await prisma.rawMaterial.deleteMany({ where: { code: { in: rm } } });
    await prisma.drumMaster.deleteMany({ where: { drumCode: drum } });
    await removeCostingReferenceData(costingRef);
    await prisma.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId] } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await deleteTechnicalOfficeTeams(stamp);
    await disconnectPrisma();
  });

  const setRule = (value: boolean) => setAdminSetting('cables.quotationWaitsForMaster', value);
  const drumsOn = (lineId: string) => getPrisma()!.commercialInquiryLine.update({
    where: { id: lineId },
    data: { drumSchedule: { rows: [{ drumCode: drum, noOfDrums: 1, cuttingLengthM: 1000 }], source: 'MANUAL' }, cableTolerancePercent: 1 },
  });

  it('the quotation goes on to the Sales Order while its cable is not in the master; a manager adds it afterwards and the price stays', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation({ madeBySales: true });
    const material = `NC-${stamp}-A`;

    const built = await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    const builtLine = built.lines.find((l) => l.id === q.lineId)!;
    assert.equal(builtLine.newCable?.status, 'PENDING_APPROVAL');
    assert.equal(builtLine.newCable?.materialNumber, material);
    assert.equal(builtLine.newCable?.cable?.bomLines.length, 2);
    assert.deepEqual([built.canApproveNewCables, built.quotationWaitsForMaster], [false, false], 'an engineer does not add it, and nothing waits for it');
    const master = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } });
    assert.deepEqual([master.approvalStatus, master.visibilityScope, master.ownerCustomerId], ['PENDING_TO_APPROVAL', 'CUSTOMER_ONLY', customerId]);
    const line0 = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.equal(line0.materialNumber, material, 'the line uses it at once');
    assert.equal(await prisma.userNotification.count({ where: { userAccountId: people.manager.id!, entityId: q.id, title: { contains: material } } }), 1, 'the manager is told');
    assert.ok((await listCableImports(people.manager)).quotationCables.some((c) => c.materialNumber === material && c.inquiryId === q.id));

    // By itself, anywhere else, it is still not approved.
    const evidence = await loadImportedCableCalculationEvidence(material);
    assert.equal(evaluateMissingSnapshotForCalculation({ lineNumber: 1, importedCable: evidence }).status, 'BLOCK');
    assert.equal(evaluateMissingSnapshotForCalculation({ lineNumber: 1, importedCable: { ...evidence, usableOnThisQuotation: true } }).status, 'PASS');

    // An approved margin rule covers the cable, as it must for any offer Sales issues alone.
    const scope = { scope: 'CUSTOMER_CABLE_SPECIFIC' as const, currency: 'USD', customerId, cableMaterialNumber: material };
    await prisma.commercialPricingRule.create({ data: { ruleCode: `GM20-${stamp}`, ruleName: `Gross margin 20% ${stamp}`, ruleType: 'GROSS_MARGIN', ...scope, scopeKey: buildPricingScopeKey(scope), percentageValue: 20, priority: 100, workflowStatus: 'APPROVED', status: 'ACTIVE', isCurrent: true, effectiveFrom: new Date('2026-01-01'), approvedBy: 'test', approvedAt: new Date() } });

    await uploadTechnicalOffer(q.id, q.lineId, pdf, people.eng);
    await drumsOn(q.lineId);
    assert.deepEqual(await linesWithNewCableAwaitingApproval(q.id), []);
    await runQuotationFlowAction(q.id, { action: 'release' }, people.eng);
    await runQuotationFlowAction(q.id, { action: 'costing_complete', comment: 'Done' }, people.costing);
    const costed = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.ok(costed.v2CurrentCuttingPlanId && costed.v2CurrentDrumPlanId && Number(costed.materialCost) > 0, 'Costing done built the plans and the cost');
    assert.deepEqual(costed.alarmCodes, [], 'no alarm, so no Sales manager is asked');
    assert.ok(await createV2QuotationDraft(q.id, people.sales));
    await persistV2QuotationPricing(q.id, people.sales);
    await issueV2Quotation(q.id, people.sales);
    const record = { decision: 'ACCEPT', customerReference: 'PO-1', customerDecisionDate: new Date().toISOString().slice(0, 10), note: null, reason: null, recordedByUserId: people.sales.id, recordedByName: people.sales.name, recordedAt: '' };
    await recordCustomerQuotationDecision(q.id, people.sales, { decision: 'ACCEPT' }, { onBehalf: { record, attachment: null } as never });
    assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: q.id } }), 1);
    assert.equal((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } })).approvalStatus, 'PENDING_TO_APPROVAL', 'nothing waited for the master');
    await assert.rejects(buildQuotationLineCable(q.id, q.lineId, { ...cableInput(material), weightKgKm: 9 }, people.eng), 'a cable in an offer is not changed');

    const offerLine = () => prisma.commercialQuotationLine.findFirstOrThrow({ where: { inquiryLineId: q.lineId }, include: { pricingSnapshot: true } });
    const before = await offerLine();
    const view = reviewed(await getTechnicalOfficeQuotation(q.id, people.manager), q.lineId);
    await assert.rejects(approveQuotationLineCable(q.id, q.lineId, view, people.eng), /manager or Section Head/);
    const head = { ...people.eng, technicalOfficeSectionHead: true };
    // A Section Head acts for the own team (decision 5), so this one has a team.
    await technicalOfficeTeam(stamp, 'LOCAL', head);
    const added = await approveQuotationLineCable(q.id, q.lineId, view, head);
    assert.equal(added.lines.find((l) => l.id === q.lineId)?.newCable?.status, 'APPROVED');
    assert.equal((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } })).approvalStatus, 'APPROVED');
    const after = await offerLine();
    assert.deepEqual([after.cableVersionId, after.pricingSnapshot?.finalSellingPrice?.toString()], [before.cableVersionId, before.pricingSnapshot?.finalSellingPrice?.toString()], 'same price, same design');
    const line1 = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.deepEqual([String(line1.materialCost), line1.costingRunId], [String(costed.materialCost), costed.costingRunId]);
    const approvedEvidence = await loadImportedCableCalculationEvidence(material);
    assert.equal(isOfficialImportedCableIdentity(material), false, 'not an 8-digit catalog number');
    assert.equal(importedCableSatisfiesCalculationEngineering(approvedEvidence), true, 'approved master + approved mapping + BOM');
    assert.ok(!(await listCableImports(people.manager)).quotationCables.some((c) => c.materialNumber === material));
  });

  it('Administration can have quotations wait for the master: Release is then refused with the reason until the cable is added', async () => {
    const q = await takenQuotation();
    const material = `NC-${stamp}-B`;
    await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    await drumsOn(q.lineId);
    await setRule(true);
    try {
      assert.equal((await linesWithNewCableAwaitingApproval(q.id)).length, 1);
      await assert.rejects(runQuotationFlowAction(q.id, { action: 'release' }, people.eng), /waiting for the Technical Office manager's approval/);
      const readiness = await getV2QuotationReadiness(q.id, people.sales, 'CREATE_DRAFT');
      assert.ok(readiness.blockingReasons.includes(`Line 1: the new cable ${material} built by the Technical Office is waiting for the Technical Office manager's approval.`), readiness.blockingReasons.join(' | '));
      await approveQuotationLineCable(q.id, q.lineId, reviewed(await getTechnicalOfficeQuotation(q.id, people.manager), q.lineId), people.manager);
      assert.equal((await linesWithNewCableAwaitingApproval(q.id)).length, 0);
    } finally {
      await setRule(false);
    }
    assert.equal((await runQuotationFlowAction(q.id, { action: 'release' }, people.eng)).stage, 'COSTING');
  });

  it('a new version of the quotation keeps the cable and its record; adding it to the master marks both', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation();
    const material = `NC-${stamp}-VER`;
    await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    await runQuotationFlowAction(q.id, { action: 'return_to_sales', comment: 'The length is missing' }, people.eng);
    const next = await copyInquiryToNewVersion(q.id, people.sales, { mode: 'STAFF' });
    const copied = await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: next.id } });
    assert.equal(copied.materialNumber, material);
    assert.deepEqual(await linesWithNewCableAwaitingApproval(next.id), []);
    await sendAndTake(next.id).catch(() => undefined);
    await assert.rejects(buildQuotationLineCable(next.id, copied.id, { ...cableInput(material), weightKgKm: 2400 }, people.eng), /used by an offer or another version/);
    await approveQuotationLineCable(next.id, copied.id, reviewed(await getTechnicalOfficeQuotation(next.id, people.manager), copied.id), people.manager);
    for (const id of [q.lineId, copied.id]) {
      const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id } });
      assert.equal((line.configurationPayload as { toNewCable: { status: string } }).toNewCable.status, 'APPROVED');
    }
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

  // Finding 1: a cable waiting for approval (or rejected) never reaches a line by another route, and Release
  // refuses a line whose material number is such a cable, however it got there.
  it('a pending or rejected Cable Master cable cannot be used, added or released; the VIP library still lists it', async () => {
    const prisma = getPrisma()!;
    const a = await takenQuotation();
    const pending = `NC-${stamp}-P1`;
    await buildQuotationLineCable(a.id, a.lineId, cableInput(pending), people.eng);

    const b = await takenQuotation();
    // Use this from a rematch, naming the pending cable's own number.
    await assert.rejects(useCableMatchOnLine(b.id, b.lineId, { source: 'CABLE_MASTER', id: pending }, people.eng), /not approved yet/);
    assert.equal((await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: b.lineId } })).materialNumber, null);
    // Add cable in bulk with a match taken on it.
    const bulk = await addQuotationCablesInBulk(b.id, { cables: [{ description: 'x', use: { source: 'CABLE_MASTER', id: pending, materialNumber: pending } }] }, people.eng);
    assert.equal(bulk.added, 0);
    assert.match(bulk.failed[0]?.reason ?? '', /not approved yet/);
    // The quotation's library leaves it out; the VIP build page's library (no flag) is unchanged.
    assert.equal(await findLibraryCable('CABLE_MASTER', pending, await quotationLibraryContext(b.id, { approvedCableMasterOnly: true })), null);
    assert.ok(await findLibraryCable('CABLE_MASTER', pending, await quotationLibraryContext(b.id)), 'VIP behaviour unchanged');
    const rematch = await rematchQuotationCables(b.id, b.lineId, people.eng);
    assert.ok(!rematch.lines[0].candidates.some((c) => c.materialNumber === pending), 'not offered by the quotation rematch');

    // However the number got onto a line (a Sales PATCH, an old client), Release refuses it.
    // The manager cannot approve it from this line, so the engineer is told to choose an approved cable.
    await prisma.commercialInquiryLine.update({ where: { id: b.lineId }, data: { materialNumber: pending } });
    await assert.rejects(
      runQuotationFlowAction(b.id, { action: 'release' }, people.eng),
      (err: Error) =>
        err.message === `Line 1: cable ${pending} is not approved in the Cable Master; choose an approved cable.` &&
        !/waiting for the Technical Office manager|after the manager approves/.test(err.message)
    );
    const rejected = await catalogCable('R1', 'REJECTED');
    await prisma.commercialInquiryLine.update({ where: { id: b.lineId }, data: { materialNumber: rejected } });
    await assert.rejects(
      runQuotationFlowAction(b.id, { action: 'release' }, people.eng),
      (err: Error) => err.message === `Line 1: cable ${rejected} is not approved in the Cable Master; choose an approved cable.`
    );
    await assert.rejects(useCableMatchOnLine(b.id, b.lineId, { source: 'CABLE_MASTER', id: rejected }, people.eng), /rejected/);
  });

  // Finding 2: the toNewCable record is the server's and is bound to the quotation line it was built on.
  it('a client payload cannot set or erase toNewCable; a forged record reaches no other customer or quotation cable', async () => {
    const prisma = getPrisma()!;
    const a = await takenQuotation();
    const victim = `NC-${stamp}-V1`;
    const builtView = await buildQuotationLineCable(a.id, a.lineId, cableInput(victim), people.eng);
    const victimBefore = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: victim } });
    assert.equal(victimBefore.sourceBatch, `TO-QUOTATION:${a.number}:${a.lineId}`, 'bound to the quotation and its line');

    // The engineer's own line: a payload sent without the record, or with another one, keeps the stored record.
    await updateInquiryLine(a.id, a.lineId, { configurationPayload: { cableSpec: { cores: 4 }, toNewCable: { materialNumber: 'X-1', status: 'APPROVED' } } } as never, people.eng);
    const kept = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: a.lineId } });
    assert.equal((kept.configurationPayload as { toNewCable?: { materialNumber?: string } }).toNewCable?.materialNumber, victim);
    assert.deepEqual((kept.configurationPayload as { cableSpec?: unknown }).cableSpec, { cores: 4 });
    assert.equal(builtView.lines[0].newCable?.status, 'PENDING_APPROVAL');

    // On another customer's quotation a record naming the victim's cable is sent through the line PATCH: it is dropped.
    const other = await takenQuotation({ owner: otherCustomerId, send: false });
    const forged = { toNewCable: { materialNumber: victim, status: 'PENDING_APPROVAL', builtBy: 'x', builtAt: '2026-01-01T00:00:00.000Z' } };
    await updateInquiryLine(other.id, other.lineId, { configurationPayload: forged } as never, people.eng);
    assert.equal(
      ((await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: other.lineId } })).configurationPayload as { toNewCable?: unknown } | null)?.toNewCable,
      undefined,
      'never set from the client'
    );
    // Even a record forged straight into the database is not bound: the page shows nothing of the cable, the
    // manager cannot approve it, and the engineer cannot overwrite it.
    await prisma.commercialInquiryLine.update({ where: { id: other.lineId }, data: { configurationPayload: forged } });
    await sendAndTake(other.id);
    const view = await getTechnicalOfficeQuotation(other.id, people.manager);
    assert.equal(view.lines[0].newCable?.cable, null, 'another customer\'s cable is not read');
    await assert.rejects(
      approveQuotationLineCable(other.id, other.lineId, { materialNumber: victim, builtAt: '2026-01-01T00:00:00.000Z' }, people.manager),
      /no new cable of this quotation/
    );
    await assert.rejects(buildQuotationLineCable(other.id, other.lineId, { ...cableInput(victim), weightKgKm: 9999 }, people.eng), /already in the Cable Master/);

    // The same customer's other quotation is not bound either.
    const sameCustomer = await takenQuotation({ send: false });
    await prisma.commercialInquiryLine.update({ where: { id: sameCustomer.lineId }, data: { configurationPayload: forged } });
    await sendAndTake(sameCustomer.id);
    assert.equal((await getTechnicalOfficeQuotation(sameCustomer.id, people.manager)).lines[0].newCable?.cable, null);
    await assert.rejects(
      approveQuotationLineCable(sameCustomer.id, sameCustomer.lineId, { materialNumber: victim, builtAt: '2026-01-01T00:00:00.000Z' }, people.manager),
      /no new cable of this quotation/
    );

    const victimAfter = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: victim } });
    assert.equal(victimAfter.approvalStatus, 'PENDING_TO_APPROVAL');
    assert.equal(Number(victimAfter.weight), Number(victimBefore.weight));
    assert.equal(victimAfter.sourceBatch, victimBefore.sourceBatch);
  });

  // Findings 3 and 4: approvals run one at a time under the quotation lock and name what the manager reviewed.
  it('two approvals at once: one approves, the other gets a clean conflict; a cable saved again since is refused', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation();
    const material = `NC-${stamp}-K1`;
    await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    const opened = reviewed(await getTechnicalOfficeQuotation(q.id, people.manager), q.lineId);

    // The engineer saves it again after the manager opened it: the approval of the old view is refused.
    await new Promise((r) => setTimeout(r, 5));
    await buildQuotationLineCable(q.id, q.lineId, { ...cableInput(material), weightKgKm: 2300 }, people.eng);
    await assert.rejects(approveQuotationLineCable(q.id, q.lineId, opened, people.manager), (err: Error & { code?: string }) => err.code === 'CONFLICT' && /changed since you opened it; reload/.test(err.message));
    await assert.rejects(approveQuotationLineCable(q.id, q.lineId, { materialNumber: material }, people.manager), /material number and save time are needed/);
    assert.equal((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } })).approvalStatus, 'PENDING_TO_APPROVAL');

    const fresh = reviewed(await getTechnicalOfficeQuotation(q.id, people.manager), q.lineId);
    const results = await Promise.allSettled([
      approveQuotationLineCable(q.id, q.lineId, fresh, people.manager),
      approveQuotationLineCable(q.id, q.lineId, fresh, people.manager),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one approval');
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    assert.equal((failed.reason as { code?: string }).code, 'CONFLICT', String(failed.reason));
    assert.equal((await prisma.cableEngineeringMapping.count({ where: { materialNumber: material } })), 1, 'one mapping');
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.equal(line.materialNumber, material);
    assert.equal((line.configurationPayload as { toNewCable?: { status?: string } }).toNewCable?.status, 'APPROVED');
    assert.equal(Number((await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: material } })).weight), 2300, 'the cable approved is the one saved last');
  });

  // Finding 5: a pending cable no line names any more is taken out; one an older version still names stays.
  it('the line leaving its pending cable takes the cable out, unless another version still names it', async () => {
    const prisma = getPrisma()!;
    const catalog = await catalogCable('CAT1');

    // Switched to a catalog cable with Use this.
    const a = await takenQuotation();
    const switched = `NC-${stamp}-O1`;
    await buildQuotationLineCable(a.id, a.lineId, cableInput(switched), people.eng);
    await useCableMatchOnLine(a.id, a.lineId, { source: 'CABLE_MASTER', id: catalog }, people.eng);
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: switched } }), 0);
    assert.equal(await prisma.cableBomLine.count({ where: { cableMaterialNumber: switched } }), 0);

    // The line deleted.
    const b = await takenQuotation();
    const deleted = `NC-${stamp}-O2`;
    await buildQuotationLineCable(b.id, b.lineId, cableInput(deleted), people.eng);
    await deleteTechnicalOfficeLine(b.id, b.lineId, people.eng);
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: deleted } }), 0);

    // An earlier version of the same quotation still names it: it stays.
    const c = await takenQuotation();
    const shared = `NC-${stamp}-O3`;
    await buildQuotationLineCable(c.id, c.lineId, cableInput(shared), people.eng);
    const current = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: c.id } });
    const builtLine = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: c.lineId } });
    await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: `${c.number}-OLD`,
        customerId: current.customerId,
        customerName: current.customerName,
        customerMasterId: current.customerMasterId,
        inquiryGroupKey: current.inquiryGroupKey,
        isCurrent: false,
        createdBy: 'test',
        lines: { create: [{ lineNumber: 1, cableDescription: 'old', configurationPayload: builtLine.configurationPayload ?? {} }] },
      },
    });
    await useCableMatchOnLine(c.id, c.lineId, { source: 'CABLE_MASTER', id: catalog }, people.eng);
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: shared } }), 1, 'another version still names it');
    assert.equal((await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: c.lineId } })).materialNumber, catalog);
  });
  // Round 2, finding 1: "Copy as new" is another quotation, so its line does not inherit the new-cable record.
  it('copy as new drops the new-cable record; the original line keeps it', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation();
    const material = `NC-${stamp}-CP1`;
    await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    const original = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    await prisma.commercialInquiryLine.update({
      where: { id: q.lineId },
      data: { configurationPayload: { ...(original.configurationPayload as Record<string, unknown>), cableSpec: { cores: 3 } } },
    });
    const copy = await copyInquiryAsNew(q.id, people.eng);
    try {
      const copied = await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: copy.id } });
      const payload = copied.configurationPayload as Record<string, unknown> | null;
      assert.equal(copied.materialNumber, null, 'a custom cable again');
      assert.equal(payload?.toNewCable, undefined, 'no new-cable record on the copy');
      assert.deepEqual(payload?.cableSpec, { cores: 3 }, 'the rest of the payload is copied');
      assert.equal((await linesWithNewCableAwaitingApproval(copy.id)).length, 0, 'Release is not blocked on the copy');
      const kept = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
      assert.equal((kept.configurationPayload as { toNewCable?: { materialNumber?: string } }).toNewCable?.materialNumber, material);
    } finally {
      await prisma.commercialInquiry.delete({ where: { id: copy.id } }).catch(() => undefined);
    }
  });

  // Round 2, finding 2: a line edit takes the quotation lock and writes from the line as it is now.
  it('a line edit after or racing an approval keeps the approved material number and record', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation();
    const material = `NC-${stamp}-RC1`;
    await buildQuotationLineCable(q.id, q.lineId, cableInput(material), people.eng);
    // What the engineer's page read before the approval: no material number, the record still waiting.
    const stale = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.equal(stale.materialNumber, material);
    const stalePayload = { ...(stale.configurationPayload as Record<string, unknown>), cableSpec: { colour: 'black' } };

    await approveQuotationLineCable(q.id, q.lineId, reviewed(await getTechnicalOfficeQuotation(q.id, people.manager), q.lineId), people.manager);
    // The edit sent from the stale read (spec and tolerance, the payload still holding the waiting record).
    await updateInquiryLine(q.id, q.lineId, { configurationPayload: stalePayload, cableTolerancePercent: 3 } as never, people.eng);
    const afterEdit = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.equal(afterEdit.materialNumber, material, 'the approved number stays');
    assert.equal((afterEdit.configurationPayload as { toNewCable?: { status?: string } }).toNewCable?.status, 'APPROVED');
    assert.deepEqual((afterEdit.configurationPayload as { cableSpec?: unknown }).cableSpec, { colour: 'black' });
    assert.equal(Number(afterEdit.cableTolerancePercent), 3);

    // Edits racing the approval: whichever order the lock gives them, the line ends approved.
    const r = await takenQuotation();
    const raced = `NC-${stamp}-RC2`;
    await buildQuotationLineCable(r.id, r.lineId, cableInput(raced), people.eng);
    const racedStale = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: r.lineId } });
    const opened = reviewed(await getTechnicalOfficeQuotation(r.id, people.manager), r.lineId);
    const results = await Promise.allSettled([
      updateInquiryLine(r.id, r.lineId, { configurationPayload: racedStale.configurationPayload, cableTolerancePercent: 1 } as never, people.eng),
      approveQuotationLineCable(r.id, r.lineId, opened, people.manager),
      updateInquiryLine(r.id, r.lineId, { configurationPayload: racedStale.configurationPayload, cableTolerancePercent: 2 } as never, people.eng),
      updateInquiryLine(r.id, r.lineId, { cableTolerancePercent: 4 } as never, people.eng),
    ]);
    for (const res of results) assert.equal(res.status, 'fulfilled', res.status === 'rejected' ? String(res.reason) : '');
    const racedLine = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: r.lineId } });
    assert.equal(racedLine.materialNumber, raced);
    assert.equal((racedLine.configurationPayload as { toNewCable?: { status?: string } }).toNewCable?.status, 'APPROVED');
    assert.equal(await prisma.cableMaster.count({ where: { materialNumber: raced, approvalStatus: 'APPROVED' } }), 1);
  });

  // Round 2, finding 4: another customer's cable answers like a number that does not exist.
  it("the not-approved reason is not given for another customer's cable", async () => {
    const a = await takenQuotation();
    const hidden = `NC-${stamp}-H1`;
    await buildQuotationLineCable(a.id, a.lineId, cableInput(hidden), people.eng);
    const other = await takenQuotation({ owner: otherCustomerId });
    await assert.rejects(
      useCableMatchOnLine(other.id, other.lineId, { source: 'CABLE_MASTER', id: hidden }, people.eng),
      (err: Error) => /no longer in the library/.test(err.message) && !/approved|rejected/.test(err.message)
    );
    await assert.rejects(
      addTechnicalOfficeLine(other.id, { materialNumber: hidden, requestedLengthMeters: 100 }, people.eng),
      (err: Error) => err.message === 'Choose a cable from the Cable Master.'
    );
    // The owner's own quotation still reads why.
    const own = await takenQuotation();
    await assert.rejects(addTechnicalOfficeLine(own.id, { materialNumber: hidden, requestedLengthMeters: 100 }, people.eng), /not approved yet/);
  });
  // Round 3: the V2 configuration save locks the quotation like the other line writes and keeps the stored record.
  it('a V2 configuration save keeps the server record and ignores one sent by the client', async () => {
    const prisma = getPrisma()!;
    const q = await takenQuotation({ send: false });
    const stored = { materialNumber: `NC-${stamp}-V2`, status: 'PENDING_APPROVAL', builtBy: 'eng', builtAt: new Date().toISOString(), approvedBy: null, approvedAt: null };
    await prisma.commercialInquiryLine.update({ where: { id: q.lineId }, data: { configurationPayload: { colour: 'black', toNewCable: stored } } });
    const selections = { toNewCable: { materialNumber: `NC-${stamp}-FORGED`, status: 'APPROVED' } } as never;
    await persistV2ConfigurationSnapshot(q.id, q.lineId, { selections, catalogSource: 'POSTGRESQL', catalogAuthoritative: true }, people.eng);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: q.lineId } });
    assert.equal(line.materialNumber, null);
    assert.deepEqual((line.configurationPayload as { toNewCable?: unknown }).toNewCable, stored);
  });
});
