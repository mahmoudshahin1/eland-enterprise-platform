import type { Prisma } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';
import { packingAccess } from '../../domain/packing/packingAccess';
import { validatePackingItem, validatePackingRule, validatePalletSetting } from '../../domain/packing/packingInputValidation';
import type { RequestActor } from '../auth';
import { appendServerAuditTx } from '../serverAudit';
import { actorLabel, actorMayApproveFootprint, requirePackingEdit, requirePackingRead, requirePrisma } from './packingAuth';
import { loadPackingCatalog, palletView, ruleView } from './packingCatalogRepository';

/**
 * R13-7A: the Packing Options screen's data and its changes (rules, spools and coils, the pallet setting).
 * Nothing is deleted: a rule or item is closed with a valid-to date, a pallet setting is replaced by a new version.
 * Every change writes an audit entry in the same transaction. No price is read or returned.
 */

const AUDIT_ENTITY = 'PackingMaster';

export async function getPackingMaster(actor: RequestActor) {
  const access = requirePackingRead(actor);
  const prisma = requirePrisma();
  const catalog = await loadPackingCatalog(prisma, { includeClosed: true });
  const history = await prisma.packingPalletSetting.findMany({ orderBy: { versionNo: 'desc' }, take: 10 });
  const drums = access.canEdit
    ? await prisma.drumMaster.findMany({ select: { drumCode: true, drumType: true, description: true }, orderBy: { drumCode: 'asc' } })
    : [];
  return {
    access,
    /** Approving the pallet footprint is for Technical Office manager level only. */
    canApproveFootprint: actorMayApproveFootprint(actor),
    rules: catalog.rules,
    items: catalog.items,
    pallet: catalog.pallet,
    palletHistory: history.map(palletView),
    drums,
  };
}

async function resolveItem(tx: Prisma.TransactionClient, itemCode: string, coilType: string) {
  const item = await tx.packingItem.findUnique({ where: { code: itemCode } });
  if (!item) throw issue('VALIDATION_FAILED', `The spool or coil ${itemCode} is not in the list. Add it first.`);
  if (item.validTo && item.validTo.getTime() <= Date.now()) throw issue('VALIDATION_FAILED', `The spool or coil ${itemCode} is retired.`);
  if (item.itemType !== coilType) throw issue('VALIDATION_FAILED', `${itemCode} is a ${item.itemType.toLowerCase().replace(/_/g, ' ')}, not a ${coilType.toLowerCase().replace(/_/g, ' ')}.`);
  return item;
}

async function ruleData(tx: Prisma.TransactionClient, raw: Record<string, unknown>) {
  const parsed = validatePackingRule(raw);
  if (parsed.ok === false) throw issue('VALIDATION_FAILED', parsed.errors.join(' '), { errors: parsed.errors });
  const v = parsed.value;
  let packingItemId: string | null = null;
  if (v.packingKind === 'COIL') {
    packingItemId = (await resolveItem(tx, v.itemCode as string, v.coilType as string)).id;
  } else {
    const drum = await tx.drumMaster.findUnique({ where: { drumCode: v.drumCode as string }, select: { drumCode: true } });
    if (!drum) throw issue('VALIDATION_FAILED', `The drum ${v.drumCode} is not in the Drum Master.`);
  }
  return {
    family: v.family,
    construction: v.construction,
    sizeLabel: v.sizeLabel,
    minConductorSizeMm2: v.minConductorSizeMm2,
    maxConductorSizeMm2: v.maxConductorSizeMm2,
    minDiameterMm: v.minDiameterMm,
    maxDiameterMm: v.maxDiameterMm,
    packingKind: v.packingKind,
    coilType: v.packingKind === 'COIL' ? v.coilType : null,
    drumCode: v.packingKind === 'DRUM' ? v.drumCode : null,
    packingItemId,
    pieceLengthM: v.pieceLengthM,
    piecesPerPallet: v.piecesPerPallet,
    maxLengthM: v.maxLengthM,
    maxWeightKg: v.maxWeightKg,
    isDefault: v.isDefault,
    note: v.note,
    ...(v.validFrom ? { validFrom: new Date(v.validFrom) } : {}),
    validTo: v.validTo ? new Date(v.validTo) : null,
  };
}

export async function createPackingOption(raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const data = await ruleData(tx, raw);
    const last = await tx.packingOption.aggregate({ _max: { sequence: true } });
    const row = await tx.packingOption.create({
      data: { ...data, sequence: (last._max.sequence ?? 0) + 1, source: 'Added in Master Data', createdBy: actor.id ?? null },
      include: { packingItem: true },
    });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: row.id, action: 'PACKING_OPTION_ADDED', newValue: ruleView(row) as unknown as object });
    return ruleView(row);
  });
}

/** Changing a rule closes the old row and adds the new one in its place (same table and sheet position): the history stays. */
export async function replacePackingOption(id: string, raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await tx.packingOption.findUnique({ where: { id }, include: { packingItem: true } });
    if (!old) throw issue('NOT_FOUND', 'The packing rule was not found.');
    if (old.validTo && old.validTo.getTime() <= Date.now()) throw issue('CONFLICT', 'The packing rule is closed. Add a new one.');
    const data = await ruleData(tx, raw);
    const now = new Date();
    await tx.packingOption.update({ where: { id }, data: { validTo: now } });
    const row = await tx.packingOption.create({
      data: { ...data, validFrom: now, sourceTable: old.sourceTable, sequence: old.sequence, source: old.source, createdBy: actor.id ?? null },
      include: { packingItem: true },
    });
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actorLabel(actor),
      entity: AUDIT_ENTITY,
      entityId: row.id,
      action: 'PACKING_OPTION_REPLACED',
      oldValue: ruleView(old) as unknown as object,
      newValue: ruleView(row) as unknown as object,
    });
    return ruleView(row);
  });
}

export async function closePackingOption(id: string, actor: RequestActor) {
  requirePackingEdit(actor);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await tx.packingOption.findUnique({ where: { id }, include: { packingItem: true } });
    if (!old) throw issue('NOT_FOUND', 'The packing rule was not found.');
    if (old.validTo && old.validTo.getTime() <= Date.now()) throw issue('CONFLICT', 'The packing rule is already closed.');
    const row = await tx.packingOption.update({ where: { id }, data: { validTo: new Date() }, include: { packingItem: true } });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: id, action: 'PACKING_OPTION_CLOSED', oldValue: ruleView(old) as unknown as object, newValue: ruleView(row) as unknown as object });
    return ruleView(row);
  });
}

/** Adds a spool or coil, or changes the one with this code (its empty weight above all). Its type and its size cannot change while a rule uses it. */
export async function savePackingItem(raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  const parsed = validatePackingItem(raw);
  if (parsed.ok === false) throw issue('VALIDATION_FAILED', parsed.errors.join(' '), { errors: parsed.errors });
  const v = parsed.value;
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const existing = await tx.packingItem.findUnique({ where: { code: v.code } });
    if (existing) {
      const sameNumber = (a: unknown, b: number | null) => (a === null || a === undefined ? b === null : b !== null && Math.abs(Number(a) - b) < 1e-9);
      const typeChanged = existing.itemType !== v.itemType;
      const sizeChanged = !sameNumber(existing.outerDiameterMm, v.outerDiameterMm) || !sameNumber(existing.barrelMm, v.barrelMm) || !sameNumber(existing.heightMm, v.heightMm);
      if (typeChanged || sizeChanged) {
        const used = await tx.packingOption.count({ where: { packingItemId: existing.id } });
        // The sizes were confirmed by the owner and pallets are counted from them: a size in use is not overwritten (its label and empty weight can change).
        if (used > 0) throw issue('CONFLICT', `${v.code} is used by packing rules: its ${typeChanged ? 'type' : 'size (outer diameter, barrel and height)'} cannot change. Its label and empty weight can.`);
      }
    }
    const data = { itemType: v.itemType, label: v.label, outerDiameterMm: v.outerDiameterMm, barrelMm: v.barrelMm, heightMm: v.heightMm, emptyWeightKg: v.emptyWeightKg };
    const row = existing
      ? await tx.packingItem.update({ where: { code: v.code }, data })
      : await tx.packingItem.create({ data: { code: v.code, ...data, createdBy: actor.id ?? null } });
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actorLabel(actor),
      entity: AUDIT_ENTITY,
      entityId: row.id,
      action: existing ? 'PACKING_ITEM_CHANGED' : 'PACKING_ITEM_ADDED',
      oldValue: existing ? (existing as unknown as object) : undefined,
      newValue: row as unknown as object,
    });
    return row;
  });
}

/** Retires a spool or coil. Refused while an open rule still uses it. */
export async function retirePackingItem(code: string, actor: RequestActor) {
  requirePackingEdit(actor);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const item = await tx.packingItem.findUnique({ where: { code } });
    if (!item) throw issue('NOT_FOUND', 'The spool or coil was not found.');
    const open = await tx.packingOption.count({ where: { packingItemId: item.id, OR: [{ validTo: null }, { validTo: { gt: new Date() } }] } });
    if (open > 0) throw issue('CONFLICT', `${code} is used by ${open} open packing rule${open === 1 ? '' : 's'}: close them first.`);
    const row = await tx.packingItem.update({ where: { code }, data: { validTo: new Date() } });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: item.id, action: 'PACKING_ITEM_RETIRED', oldValue: item as unknown as object, newValue: row as unknown as object });
    return row;
  });
}

/**
 * A new pallet setting version (the old one is closed, not overwritten). The footprint is approved only by Technical Office
 * manager level; any other save of a changed footprint puts it back to waiting for approval.
 */
export async function savePalletSetting(raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  const parsed = validatePalletSetting(raw);
  if (parsed.ok === false) throw issue('VALIDATION_FAILED', parsed.errors.join(' '), { errors: parsed.errors });
  const v = parsed.value;
  if (v.footprintStatus === 'APPROVED' && !actorMayApproveFootprint(actor)) {
    throw issue('FORBIDDEN', 'Only a Technical Office manager approves the pallet footprint.');
  }
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const current = await tx.packingPalletSetting.findFirst({ where: { validTo: null }, orderBy: { versionNo: 'desc' } });
    const sameFootprint =
      current !== null &&
      Number(current.footprintLengthMm ?? NaN) === (v.footprintLengthMm ?? NaN) &&
      Number(current.footprintWidthMm ?? NaN) === (v.footprintWidthMm ?? NaN);
    // A changed footprint is pending again unless a manager approves it in this same save.
    const footprintStatus = v.footprintStatus === 'APPROVED' ? 'APPROVED' : sameFootprint && current ? current.footprintStatus : 'PENDING_APPROVAL';
    const now = new Date();
    if (current) await tx.packingPalletSetting.update({ where: { id: current.id }, data: { validTo: now } });
    const versionNo = (current?.versionNo ?? 0) + 1;
    const row = await tx.packingPalletSetting.create({
      data: {
        versionNo,
        maxStackHeightMm: v.maxStackHeightMm,
        footprintLengthMm: v.footprintLengthMm,
        footprintWidthMm: v.footprintWidthMm,
        footprintStatus,
        footprintNote: v.footprintNote,
        emptyWeightKg: v.emptyWeightKg,
        ownHeightMm: v.ownHeightMm,
        maxPayloadKg: v.maxPayloadKg,
        validFrom: now,
        createdBy: actor.id ?? null,
      },
    });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: row.id, action: 'PALLET_SETTING_SAVED', oldValue: current ? (palletView(current) as unknown as object) : undefined, newValue: palletView(row) as unknown as object });
    return palletView(row);
  });
}

export { packingAccess };
