/**
 * A new cable built on a Technical Office quotation (Sales path), and its approval by the Technical Office manager.
 *
 *   build   — the engineer holding the quotation gives a custom line's cable its material number, construction
 *             and BOM. The cable goes into the Cable Master for this customer only, waiting for approval
 *             (approvalStatus PENDING_TO_APPROVAL), with its BOM; the line records it and uses it at once.
 *   approve — a Technical Office manager or Section Head adds it to the master, whenever they like, also after the
 *             quotation left the Technical Office: the Cable Master record and its engineering mapping are
 *             approved. The price of the quotation does not change. The line is then an approved catalog cable
 *             (Cable Master + BOM + approved mapping), which is what the V2 offer gate accepts without a V2
 *             configuration snapshot.
 *
 * The VIP custom-cable request flow (customCableRequestRepository) is separate and is not touched here.
 */
import { setCableVersionContext } from '../cableVersions/cableVersionContext';
import { repinLinesOfPendingCable } from '../cableVersions/cableVersionService';
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { normalizeBomStage, validateCustomCableBom, type CustomCableBomLineInput } from '../../domain/customCableBom';
import { CABLE_ATTRIBUTE_KEYS, type CableAttributes } from '../../domain/cableWorkbook';
import { CABLE_VISIBILITY_CUSTOMER_ONLY } from '../../domain/cableVisibility';
import { pendingCableOnLine, quotationCableBatch, readLineNewCable, writeLineNewCable, type LineNewCable } from '../../domain/cableLibrary/lineNewCable';
import { notificationPaths } from '../../domain/notificationTargets';
import { appendServerAudit } from '../serverAudit';
import { assertLineOfInquiry, assertWritable, getTechnicalOfficeQuotation, recordTechnicalActivity, requireEngineer } from '../quotationFlowTechnicalRepository';
import { mayAddCablesToMaster } from './cableMasterRights';
import { tellCableApprovers } from './cableApprovers';
import { QUOTATION_OF_CABLE_SELECT, isQuotationBoundCable, removeOrphanQuotationCableQuietly } from './quotationNewCableBinding';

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

/**
 * Inside the transaction: the quotation row locked (the same lock Release takes, so a release, a save and an
 * approval of this quotation run one after the other), then the quotation and the line read again as they are
 * now. Every check after this reads this fresh state, never what was read before the lock.
 */
async function lockedLine(tx: Prisma.TransactionClient, inquiryId: string, lineId: string, actor: RequestActor, opts: { toWrite: boolean } = { toWrite: true }) {
  await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiryId} FOR UPDATE`;
  const inquiry = await tx.commercialInquiry.findUnique({
    where: { id: inquiryId },
    select: { ...QUOTATION_OF_CABLE_SELECT, isCurrent: true, status: true, commercialMetadata: true },
  });
  if (!inquiry) throw issue('NOT_FOUND', 'The quotation was not found.');
  if (opts.toWrite) assertWritable(inquiry, actor);
  const line = await tx.commercialInquiryLine.findFirst({
    where: { id: lineId, inquiryId },
    select: { id: true, lineNumber: true, materialNumber: true, cableDescription: true, configurationPayload: true },
  });
  if (!line) throw issue('NOT_FOUND', 'That cable line is not on this quotation.');
  return { inquiry, line };
}

/** Another version, another line or an offer already uses this cable: its design and BOM are what they were made with. */
async function isUsedBeyondLine(tx: Prisma.TransactionClient, materialNumber: string, lineId: string): Promise<boolean> {
  const [lines, offers] = await Promise.all([
    tx.commercialInquiryLine.count({ where: { materialNumber, id: { not: lineId } } }),
    tx.commercialQuotationLine.count({ where: { materialNumber } }),
  ]);
  return lines + offers > 0;
}

interface BuildInput {
  materialNumber: string;
  diameter: number;
  weight: number;
  bom: CustomCableBomLineInput[];
  attributes: CableAttributes;
  description: string;
  itemCode: string;
}

/** What the engineer sent, checked before any lock is taken (it does not depend on the stored state). */
async function readBuildInput(body: Record<string, unknown>): Promise<BuildInput> {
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
  const known = new Set((await db().rawMaterial.findMany({ where: { code: { in: codes } }, select: { code: true } })).map((r) => r.code.toUpperCase()));
  const unknown = codes.filter((c) => !known.has(c.toUpperCase()));
  if (unknown.length > 0) throw issue('VALIDATION_FAILED', `Raw material not in master data: ${unknown.join(', ')}.`);
  return {
    materialNumber,
    diameter,
    weight,
    bom,
    attributes: cleanAttributes(body.attributes),
    description: String(body.description ?? '').trim().slice(0, 500),
    itemCode: String(body.itemCode ?? '').trim().slice(0, 80),
  };
}

/**
 * The engineer saves the custom line's cable as a new Cable Master cable (waiting for the manager). Saving again
 * before approval replaces the cable and its BOM; under another number, the earlier cable is taken out once no
 * line names it.
 */
export async function buildQuotationLineCable(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const prisma = db();
  const first = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(first.inquiry, actor);
  const input = await readBuildInput(body);
  const { materialNumber } = input;

  const outcome = await prisma.$transaction(async (tx) => {
    const { inquiry, line } = await lockedLine(tx, first.inquiryId, lineId, actor);
    const recorded = readLineNewCable(line.configurationPayload);
    if ((line.materialNumber && !pendingCableOnLine(line)) || recorded?.status === 'APPROVED') {
      throw issue('INVALID_STATE', `Line ${line.lineNumber} already has a Cable Master cable. Only a custom cable is built here.`);
    }
    if (!inquiry.customerMasterId) throw issue('VALIDATION_FAILED', 'The quotation has no customer from Customer Master; a new cable needs its owner.');

    // The material number is unique whatever its case, so another cable spelt NC-1 / nc-1 is the same number.
    const existing = await tx.cableMaster.findFirst({
      where: { materialNumber: { equals: materialNumber, mode: 'insensitive' } },
      select: { materialNumber: true, approvalStatus: true, sourceBatch: true, ownerCustomerId: true },
    });
    // Only the cable this line built earlier, still waiting for approval and bound to this quotation, may be
    // saved again under the same number.
    const ownPending =
      existing !== null &&
      existing.materialNumber === materialNumber &&
      recorded?.materialNumber === materialNumber &&
      existing.approvalStatus === 'PENDING_TO_APPROVAL' &&
      (await isQuotationBoundCable(tx, inquiry, line.id, existing));
    if (existing && !ownPending) {
      throw issue('VALIDATION_FAILED', `Material number ${existing.materialNumber} is already in the Cable Master. Choose it with Add cable, or give the new cable another number.`);
    }

    if (ownPending && (await isUsedBeyondLine(tx, materialNumber, line.id))) {
      throw issue('INVALID_STATE', `Cable ${materialNumber} is already used by an offer or another version of this quotation, so it is not changed. Give the changed cable another number.`);
    }

    const sourceBatch = quotationCableBatch(inquiry.inquiryNumber, line.id);
    const cableData = {
      itemCode: input.itemCode || materialNumber,
      // As the VIP custom cable: the customer's own code, else its Customer Master id.
      customerCode: inquiry.customerId ?? inquiry.customerMasterId,
      description: input.description || line.cableDescription || `Custom cable ${materialNumber}`,
      family: input.attributes.family || null,
      voltage: input.attributes.voltage || null,
      conductor: input.attributes.conductor || null,
      conductorSize: input.attributes.conductorSize || null,
      cores: input.attributes.cores || null,
      insulation: input.attributes.insulation || null,
      screen: input.attributes.screen || null,
      armour: input.attributes.armour || null,
      sheath: input.attributes.sheath || null,
      standard: input.attributes.standard || null,
      sheathColour: input.attributes.sheathColour || null,
      coreColour: input.attributes.coreColour || null,
      diameter: new Prisma.Decimal(input.diameter),
      weight: new Prisma.Decimal(input.weight),
      uom: 'M',
      approvalStatus: 'PENDING_TO_APPROVAL',
      visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY,
      ownerCustomerId: inquiry.customerMasterId,
      sourceBatch,
      updatedBy: actorName(actor),
    };

    await setCableVersionContext(tx, { by: actorName(actor), reason: 'New cable built on the quotation', batch: sourceBatch });
    if (ownPending) {
      // Conditional on the state read above: an approval that slipped in between leaves nothing to replace.
      const updated = await tx.cableMaster.updateMany({ where: { materialNumber, approvalStatus: 'PENDING_TO_APPROVAL' }, data: cableData });
      if (updated.count !== 1) throw issue('CONFLICT', `Cable ${materialNumber} changed while you saved it. Reload and try again.`);
      // The draft's lines follow the draft (it has no earlier approved design to stay priced with).
      await repinLinesOfPendingCable(tx, materialNumber);
      await tx.cableBomLine.deleteMany({ where: { cableMaterialNumber: materialNumber } });
    } else {
      await tx.cableMaster.create({ data: { materialNumber, ...cableData, createdBy: actorName(actor) } });
    }
    await tx.cableBomLine.createMany({
      data: input.bom.map((l) => ({
        cableMaterialNumber: materialNumber,
        rawMaterialCode: String(l.rawMaterialCode).trim(),
        consumption: new Prisma.Decimal(Number(l.consumption)),
        uom: String(l.uom).toLowerCase(),
        bomVersion: 1,
        processStage: normalizeBomStage(l.stage),
        sourceBatch,
      })),
    });
    // Written on the payload as it is now (read under the lock), so nothing saved on the line meanwhile is lost.
    const payload = writeLineNewCable(line.configurationPayload, {
      materialNumber,
      status: 'PENDING_APPROVAL',
      builtBy: actorName(actor),
      builtAt: new Date().toISOString(),
      approvedBy: null,
      approvedAt: null,
    });
    await tx.commercialInquiryLine.update({
      where: { id: line.id },
      data: { materialNumber, cableDescription: cableData.description, cableAuthorityStatus: 'EXISTING_CABLE', status: 'CABLE_VALIDATED', configurationPayload: payload as Prisma.InputJsonValue },
    });
    return {
      inquiry,
      line,
      ownPending,
      // A different number than the one saved before: the earlier pending cable is taken out once unused.
      replaced: recorded && recorded.status === 'PENDING_APPROVAL' && recorded.materialNumber !== materialNumber ? recorded.materialNumber : null,
    };
  }).catch((err: unknown) => {
    // Two saves of the same new number at the same moment: the second finds it taken.
    if ((err as { code?: string })?.code === 'P2002') {
      throw issue('CONFLICT', `Material number ${materialNumber} was just saved by someone else. Reload, or give the new cable another number.`);
    }
    throw err;
  });

  await removeOrphanQuotationCableQuietly(prisma, outcome.inquiry.id, outcome.replaced);
  await recordTechnicalActivity(
    outcome.inquiry.id,
    actor,
    'NEW_CABLE_BUILT',
    `Line ${outcome.line.lineNumber}: new cable ${materialNumber} saved with ${input.bom.length} BOM line(s). The quotation uses it; adding it to the Cable Master waits for a Technical Office manager or Section Head.`
  );
  await appendServerAudit({
    actorId: actor.id,
    actorName: actorName(actor),
    entity: 'CableMaster',
    entityId: materialNumber,
    action: outcome.ownPending ? 'UPDATE_QUOTATION_CABLE' : 'CREATE_QUOTATION_CABLE',
    newValue: {
      inquiryNumber: outcome.inquiry.inquiryNumber,
      lineNumber: outcome.line.lineNumber,
      visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY,
      bomLineCount: input.bom.length,
      ...(outcome.replaced ? { replaced: outcome.replaced } : {}),
    },
    message: `Technical Office built cable ${materialNumber} for ${outcome.inquiry.inquiryNumber} line ${outcome.line.lineNumber}`,
  });
  if (!outcome.ownPending) {
    await tellCableApprovers(actor, {
      title: `Cable ${materialNumber} waits for the Cable Master`,
      message: `${actorName(actor) || 'An engineer'} built cable ${materialNumber} on ${outcome.inquiry.inquiryNumber}. The quotation goes on; open it to add the cable to the master.`,
      eventCode: 'CABLE_IMPORT_PENDING', entityType: 'CommercialInquiry', entityId: outcome.inquiry.id, link: notificationPaths.toQuotation(outcome.inquiry.id),
    }).catch((err) => console.error('[quotation-new-cable] managers not told', err));
  }
  return getTechnicalOfficeQuotation(outcome.inquiry.id, actor);
}

const CHANGED_SINCE_OPENED = 'The cable changed since you opened it; reload.';

/** The approval names the cable the manager reviewed: its number, when it was saved, and the cable's last change. */
function assertReviewedCable(body: Record<string, unknown>, recorded: LineNewCable, cableUpdatedAt: Date) {
  const materialNumber = typeof body.materialNumber === 'string' ? body.materialNumber.trim() : '';
  const builtAt = typeof body.builtAt === 'string' ? body.builtAt : '';
  if (!materialNumber || !builtAt) throw issue('VALIDATION_FAILED', 'Approve the cable from the quotation page (its material number and save time are needed).');
  if (materialNumber !== recorded.materialNumber || builtAt !== (recorded.builtAt ?? '')) throw issue('CONFLICT', CHANGED_SINCE_OPENED);
  if (body.cableUpdatedAt !== undefined && body.cableUpdatedAt !== null) {
    const sent = new Date(String(body.cableUpdatedAt));
    if (Number.isNaN(sent.getTime()) || sent.getTime() !== cableUpdatedAt.getTime()) throw issue('CONFLICT', CHANGED_SINCE_OPENED);
  }
}

/**
 * A Technical Office manager or Section Head adds the new cable of a line to the master: Cable Master approved, its engineering mapping
 * approved (the cable's engineering record), and every line that uses it says so. It may be done at any step of the quotation. The body names what the
 * manager reviewed (materialNumber, builtAt, cableUpdatedAt); a cable saved again since is refused.
 */
export async function approveQuotationLineCable(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  if (!mayAddCablesToMaster(actor)) {
    throw issue('FORBIDDEN', 'Only a Technical Office manager or Section Head adds a new cable to the Cable Master.');
  }
  const prisma = db();
  const first = await assertLineOfInquiry(inquiryId, lineId);
  const name = actorName(actor);
  const now = new Date();

  const outcome = await prisma.$transaction(async (tx) => {
    const { inquiry, line } = await lockedLine(tx, first.inquiryId, lineId, actor, { toWrite: false });
    const recorded = readLineNewCable(line.configurationPayload);
    if (recorded?.status === 'APPROVED') {
      // A second approval that waited on the lock behind the first one.
      throw issue('CONFLICT', `The new cable ${recorded.materialNumber} on line ${line.lineNumber} is already approved. Reload.`);
    }
    if (!recorded || (line.materialNumber && line.materialNumber !== recorded.materialNumber)) {
      throw issue('INVALID_STATE', `Line ${line.lineNumber} has no new cable waiting for approval.`);
    }
    const materialNumber = recorded.materialNumber;
    const cable = await tx.cableMaster.findUnique({ where: { materialNumber } });
    if (!cable || !(await isQuotationBoundCable(tx, inquiry, line.id, cable))) {
      throw issue('INVALID_STATE', `Line ${line.lineNumber} has no new cable of this quotation waiting for approval.`);
    }
    if (cable.approvalStatus !== 'PENDING_TO_APPROVAL') throw issue('CONFLICT', `Cable ${materialNumber} is not waiting for approval. Reload.`);
    assertReviewedCable(body, recorded, cable.updatedAt);
    const bomCount = await tx.cableBomLine.count({ where: { cableMaterialNumber: materialNumber, status: 'ACTIVE' } });
    if (bomCount === 0) throw issue('VALIDATION_FAILED', 'The cable and its BOM must exist before approval. Ask the engineer to save the cable again.');

    const approvedNow = await tx.cableMaster.updateMany({
      where: { materialNumber, approvalStatus: 'PENDING_TO_APPROVAL', updatedAt: cable.updatedAt },
      data: { approvalStatus: 'APPROVED', updatedBy: name },
    });
    if (approvedNow.count !== 1) throw issue('CONFLICT', CHANGED_SINCE_OPENED);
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
    const approvedRecord: LineNewCable = { ...recorded, status: 'APPROVED', approvedBy: name, approvedAt: now.toISOString() };
    await tx.commercialInquiryLine.update({
      where: { id: line.id },
      data: {
        configurationPayload: writeLineNewCable(line.configurationPayload, approvedRecord) as Prisma.InputJsonValue,
        // A line saved before lines took the number at once takes it now; any other keeps its state, its price and its cable version.
        ...(line.materialNumber ? {} : { materialNumber, cableDescription: cable.description, cableAuthorityStatus: 'EXISTING_CABLE' as const, status: 'CABLE_VALIDATED' as const }),
      },
    });
    // The other versions of the quotation that use it.
    const others = await tx.commercialInquiryLine.findMany({ where: { materialNumber, id: { not: line.id } }, select: { id: true, materialNumber: true, configurationPayload: true } });
    for (const other of others) {
      const waiting = pendingCableOnLine(other);
      if (waiting) await tx.commercialInquiryLine.update({ where: { id: other.id }, data: { configurationPayload: writeLineNewCable(other.configurationPayload, { ...approvedRecord, builtBy: waiting.builtBy, builtAt: waiting.builtAt }) as Prisma.InputJsonValue } });
    }
    return { inquiry, line, materialNumber };
  });

  await recordTechnicalActivity(outcome.inquiry.id, actor, 'NEW_CABLE_APPROVED', `Line ${outcome.line.lineNumber}: new cable ${outcome.materialNumber} added to the Cable Master.`);
  await appendServerAudit({
    actorId: actor.id,
    actorName: name,
    entity: 'CableMaster',
    entityId: outcome.materialNumber,
    action: 'APPROVE_QUOTATION_CABLE',
    newValue: { inquiryNumber: outcome.inquiry.inquiryNumber, lineNumber: outcome.line.lineNumber, approvalStatus: 'APPROVED', mapping: 'APPROVED' },
    message: `Added to the Cable Master: cable ${outcome.materialNumber} for ${outcome.inquiry.inquiryNumber} line ${outcome.line.lineNumber}`,
  });
  return getTechnicalOfficeQuotation(outcome.inquiry.id, actor);
}
