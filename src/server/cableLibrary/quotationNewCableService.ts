/**
 * A new cable built on a Technical Office quotation (Sales path), and its approval by the Technical Office manager.
 *
 *   build   — the engineer holding the quotation gives a custom line's cable its material number, construction
 *             and BOM. The cable goes into the Cable Master for this customer only, waiting for approval
 *             (approvalStatus PENDING_TO_APPROVAL), with its BOM; the line records it and keeps no material number.
 *   approve — the Technical Office manager approves it: the Cable Master record and its engineering mapping are
 *             approved and the line takes the material number. The line is then an approved catalog cable
 *             (Cable Master + BOM + approved mapping), which is what the V2 offer gate accepts without a V2
 *             configuration snapshot.
 *
 * The VIP custom-cable request flow (customCableRequestRepository) is separate and is not touched here.
 */
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { flowActorRoles } from '../../domain/quotationFlow';
import { normalizeBomStage, validateCustomCableBom, type CustomCableBomLineInput } from '../../domain/customCableBom';
import { CABLE_ATTRIBUTE_KEYS, type CableAttributes } from '../../domain/cableWorkbook';
import { CABLE_VISIBILITY_CUSTOMER_ONLY } from '../../domain/cableVisibility';
import { readLineNewCable, writeLineNewCable } from '../../domain/cableLibrary/lineNewCable';
import { appendServerAudit } from '../serverAudit';
import { assertLineOfInquiry, assertWritable, getTechnicalOfficeQuotation, recordTechnicalActivity, requireEngineer } from '../quotationFlowTechnicalRepository';

/** Same rule as the VIP custom cable: 1–40 letters, digits, dots or dashes, starting with a letter or digit. */
const MATERIAL_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,39}$/;

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

function cleanAttributes(input: unknown): CableAttributes {
  const source = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(
    CABLE_ATTRIBUTE_KEYS.map((key) => [key, String(source[key] ?? '').trim().slice(0, 200)] as const).filter(([, v]) => v)
  );
}

const actorName = (actor: RequestActor) => actor.name || actor.email || null;

async function loadLine(inquiryId: string, lineId: string) {
  const line = await assertLineOfInquiry(inquiryId, lineId);
  const inquiry = await db().commercialInquiry.findUnique({
    where: { id: line.inquiryId },
    select: { id: true, inquiryNumber: true, customerMasterId: true },
  });
  if (!inquiry) throw issue('NOT_FOUND', 'The quotation was not found.');
  return { line, inquiry };
}

/**
 * The engineer saves the custom line's cable as a new Cable Master cable (waiting for the manager). Saving again
 * before approval replaces the cable and its BOM.
 */
export async function buildQuotationLineCable(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const prisma = db();
  const { line, inquiry } = await loadLine(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  const recorded = readLineNewCable(line.configurationPayload);
  if (line.materialNumber || recorded?.status === 'APPROVED') {
    throw issue('INVALID_STATE', `Line ${line.lineNumber} already has a Cable Master cable. Only a custom cable is built here.`);
  }

  const materialNumber = String(body.materialNumber ?? '').trim();
  if (!MATERIAL_NUMBER_PATTERN.test(materialNumber)) {
    throw issue('VALIDATION_FAILED', 'Material number must be 1–40 letters, digits, dots or dashes and start with a letter or digit.');
  }
  const diameter = Number(body.outerDiameterMm);
  const weight = Number(body.weightKgKm);
  if (!(diameter > 0) || !(weight > 0)) throw issue('VALIDATION_FAILED', 'Outer diameter (mm) and weight (kg/km) must be greater than zero.');
  const bom = (Array.isArray(body.bomLines) ? body.bomLines : []) as CustomCableBomLineInput[];
  const bomCheck = validateCustomCableBom(bom);
  if (bomCheck.ok === false) throw issue('VALIDATION_FAILED', bomCheck.message);
  const codes = bom.map((l) => String(l.rawMaterialCode).trim());
  const known = new Set((await prisma.rawMaterial.findMany({ where: { code: { in: codes } }, select: { code: true } })).map((r) => r.code.toUpperCase()));
  const unknown = codes.filter((c) => !known.has(c.toUpperCase()));
  if (unknown.length > 0) throw issue('VALIDATION_FAILED', `Raw material not in master data: ${unknown.join(', ')}.`);
  if (!inquiry.customerMasterId) throw issue('VALIDATION_FAILED', 'The quotation has no customer from Customer Master; a new cable needs its owner.');

  const existing = await prisma.cableMaster.findUnique({ where: { materialNumber }, select: { materialNumber: true, approvalStatus: true } });
  // Only the cable this line built earlier, still waiting for approval, may be saved again under the same number.
  const ownPending = existing && recorded?.materialNumber === materialNumber && existing.approvalStatus === 'PENDING_TO_APPROVAL';
  if (existing && !ownPending) {
    throw issue('VALIDATION_FAILED', `Material number ${materialNumber} is already in the Cable Master. Choose it with Add cable, or give the new cable another number.`);
  }

  const attributes = cleanAttributes(body.attributes);
  const description = String(body.description ?? '').trim().slice(0, 500) || line.cableDescription || `Custom cable ${materialNumber}`;
  const cableData = {
    itemCode: String(body.itemCode ?? '').trim().slice(0, 80) || materialNumber,
    customerCode: inquiry.customerMasterId,
    description,
    family: attributes.family || null,
    voltage: attributes.voltage || null,
    conductor: attributes.conductor || null,
    conductorSize: attributes.conductorSize || null,
    cores: attributes.cores || null,
    insulation: attributes.insulation || null,
    screen: attributes.screen || null,
    armour: attributes.armour || null,
    sheath: attributes.sheath || null,
    standard: attributes.standard || null,
    sheathColour: attributes.sheathColour || null,
    coreColour: attributes.coreColour || null,
    diameter: new Prisma.Decimal(diameter),
    weight: new Prisma.Decimal(weight),
    uom: 'M',
    approvalStatus: 'PENDING_TO_APPROVAL',
    visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY,
    ownerCustomerId: inquiry.customerMasterId,
    sourceBatch: `TO-QUOTATION:${inquiry.inquiryNumber}`,
    updatedBy: actorName(actor),
  };
  // A different number than the one saved before: the earlier pending cable is taken out again.
  const replaced = recorded && recorded.status === 'PENDING_APPROVAL' && recorded.materialNumber !== materialNumber ? recorded.materialNumber : null;

  await prisma.$transaction(async (tx) => {
    if (replaced) {
      const old = await tx.cableMaster.findUnique({ where: { materialNumber: replaced }, select: { approvalStatus: true, sourceBatch: true } });
      if (old && old.approvalStatus === 'PENDING_TO_APPROVAL' && old.sourceBatch === cableData.sourceBatch) {
        await tx.cableBomLine.deleteMany({ where: { cableMaterialNumber: replaced } });
        await tx.cableEngineeringMapping.deleteMany({ where: { materialNumber: replaced } });
        await tx.cableMaster.delete({ where: { materialNumber: replaced } });
      }
    }
    if (ownPending) {
      await tx.cableMaster.update({ where: { materialNumber }, data: cableData });
      await tx.cableBomLine.deleteMany({ where: { cableMaterialNumber: materialNumber } });
    } else {
      await tx.cableMaster.create({ data: { materialNumber, ...cableData, createdBy: actorName(actor) } });
    }
    await tx.cableBomLine.createMany({
      data: bom.map((l) => ({
        cableMaterialNumber: materialNumber,
        rawMaterialCode: String(l.rawMaterialCode).trim(),
        consumption: new Prisma.Decimal(Number(l.consumption)),
        uom: String(l.uom).toLowerCase(),
        bomVersion: 1,
        processStage: normalizeBomStage(l.stage),
        sourceBatch: cableData.sourceBatch,
      })),
    });
    const payload = writeLineNewCable(line.configurationPayload, {
      materialNumber,
      status: 'PENDING_APPROVAL',
      builtBy: actorName(actor),
      builtAt: new Date().toISOString(),
      approvedBy: null,
      approvedAt: null,
    });
    await tx.commercialInquiryLine.update({ where: { id: line.id }, data: { configurationPayload: payload as Prisma.InputJsonValue } });
  });

  await recordTechnicalActivity(
    line.inquiryId,
    actor,
    'NEW_CABLE_BUILT',
    `Line ${line.lineNumber}: new cable ${materialNumber} saved with ${bom.length} BOM line(s); it waits for the Technical Office manager's approval.`
  );
  await appendServerAudit({
    actorId: actor.id,
    actorName: actorName(actor),
    entity: 'CableMaster',
    entityId: materialNumber,
    action: ownPending ? 'UPDATE_QUOTATION_CABLE' : 'CREATE_QUOTATION_CABLE',
    newValue: { inquiryNumber: inquiry.inquiryNumber, lineNumber: line.lineNumber, visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY, bomLineCount: bom.length },
    message: `Technical Office built cable ${materialNumber} for ${inquiry.inquiryNumber} line ${line.lineNumber}`,
  });
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

/**
 * The Technical Office manager approves the new cable of a line: Cable Master approved, its engineering mapping
 * approved (the cable's engineering record), and the line takes the material number.
 */
export async function approveQuotationLineCable(inquiryId: string, lineId: string, actor: RequestActor) {
  requireEngineer(actor);
  if (!flowActorRoles(actor).technicalOfficeManager) {
    throw issue('FORBIDDEN', 'Only a Technical Office manager approves a new cable.');
  }
  const prisma = db();
  const { line, inquiry } = await loadLine(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  const recorded = readLineNewCable(line.configurationPayload);
  if (!recorded || recorded.status !== 'PENDING_APPROVAL' || line.materialNumber) {
    throw issue('INVALID_STATE', `Line ${line.lineNumber} has no new cable waiting for approval.`);
  }
  const materialNumber = recorded.materialNumber;
  const cable = await prisma.cableMaster.findUnique({ where: { materialNumber } });
  const bomCount = await prisma.cableBomLine.count({ where: { cableMaterialNumber: materialNumber, status: 'ACTIVE' } });
  if (!cable || bomCount === 0) throw issue('VALIDATION_FAILED', 'The cable and its BOM must exist before approval. Ask the engineer to save the cable again.');
  if (cable.approvalStatus !== 'PENDING_TO_APPROVAL') throw issue('INVALID_STATE', `Cable ${materialNumber} is not waiting for approval.`);
  const name = actorName(actor);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.cableMaster.update({ where: { materialNumber }, data: { approvalStatus: 'APPROVED', updatedBy: name } });
    const attributeColumns = {
      family: cable.family,
      voltage: cable.voltage,
      conductor: cable.conductor,
      conductorSize: cable.conductorSize,
      cores: cable.cores,
      insulation: cable.insulation,
      screen: cable.screen,
      armour: cable.armour,
      sheath: cable.sheath,
      sheathColour: cable.sheathColour,
      coreColour: cable.coreColour,
      standard: cable.standard,
    };
    const mapping = await tx.cableEngineeringMapping.findFirst({ where: { materialNumber, isCurrent: true }, select: { id: true } });
    const approval = { status: 'APPROVED' as const, approvedBy: name, approvedAt: now, reviewedBy: name, reviewedAt: now };
    if (mapping) {
      await tx.cableEngineeringMapping.update({ where: { id: mapping.id }, data: { ...attributeColumns, ...approval } });
    } else {
      await tx.cableEngineeringMapping.create({
        data: {
          materialNumber,
          ...attributeColumns,
          ...approval,
          mappingStatus: 'COMPLETE',
          dataSource: `Technical Office quotation ${inquiry.inquiryNumber}`,
          attributes: {},
          createdBy: recorded.builtBy,
          submittedBy: recorded.builtBy,
        },
      });
    }
    const payload = writeLineNewCable(line.configurationPayload, { ...recorded, status: 'APPROVED', approvedBy: name, approvedAt: now.toISOString() });
    await tx.commercialInquiryLine.update({
      where: { id: line.id },
      data: {
        materialNumber,
        cableDescription: cable.description,
        cableAuthorityStatus: 'EXISTING_CABLE',
        status: 'CABLE_VALIDATED',
        configurationPayload: payload as Prisma.InputJsonValue,
      },
    });
  });

  await recordTechnicalActivity(line.inquiryId, actor, 'NEW_CABLE_APPROVED', `Line ${line.lineNumber}: new cable ${materialNumber} approved; the line now uses it.`);
  await appendServerAudit({
    actorId: actor.id,
    actorName: name,
    entity: 'CableMaster',
    entityId: materialNumber,
    action: 'APPROVE_QUOTATION_CABLE',
    newValue: { inquiryNumber: inquiry.inquiryNumber, lineNumber: line.lineNumber, approvalStatus: 'APPROVED', mapping: 'APPROVED' },
    message: `Technical Office manager approved cable ${materialNumber} for ${inquiry.inquiryNumber} line ${line.lineNumber}`,
  });
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}
