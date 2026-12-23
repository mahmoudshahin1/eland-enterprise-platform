import { Prisma } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';
import { drumVersionVerifyErrors, validateDrumSafetyData, type DrumSafetyData } from '../../domain/stackingSafety/safetyDataValidation';
import type { DrumOrientation, DrumSafetyVersionView, SafetyStatus } from '../../domain/stackingSafety/safetyTypes';
import type { RequestActor } from '../auth';
import { appendServerAuditTx } from '../serverAudit';
import { actorLabel, requirePackingEdit, requirePackingRead, requirePrisma, verifierName, verifierNames } from './packingAuth';
import { num } from './packingCatalogRepository';

/**
 * R13-7A: verified drum safety data. A version starts as a DRAFT, is checked against the manufacturer's document and then
 * VERIFIED (by the person who verifies, recorded with the date). A verified version is never edited: a change is a new
 * version. A version is retired, never deleted. Only a VERIFIED, valid version counts in the stacking checks.
 */

const AUDIT_ENTITY = 'DrumSafetyProfile';

type VersionRow = Prisma.DrumSafetyProfileVersionGetPayload<Record<string, never>>;

export interface DrumSafetyVersionRecord extends DrumSafetyVersionView {
  id: string;
  /** The verifying user's id (an older value may be a name). */
  verifiedBy: string | null;
  /** The verifier's name, looked up from the id. */
  verifiedByName: string | null;
  verifiedAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export function drumVersionView(row: VersionRow, names?: Map<string, string>): DrumSafetyVersionRecord {
  return {
    id: row.id,
    versionNo: row.versionNo,
    status: row.status as SafetyStatus,
    validFrom: row.validFrom ? row.validFrom.toISOString() : null,
    validTo: row.validTo ? row.validTo.toISOString() : null,
    manufacturer: row.manufacturer,
    manufacturerModel: row.manufacturerModel,
    stackingInstructionRef: row.stackingInstructionRef,
    stackingPermitted: row.stackingPermitted,
    maxVerticalLoadKg: num(row.maxVerticalLoadKg),
    supportArrangement: row.supportArrangement,
    permittedOrientations: Array.isArray(row.permittedOrientations) ? (row.permittedOrientations as DrumOrientation[]) : null,
    maxTiers: row.maxTiers,
    canBeStackedOn: Array.isArray(row.canBeStackedOn) ? (row.canBeStackedOn as string[]) : null,
    approvedSecuringMethod: row.approvedSecuringMethod,
    verifiedBy: row.verifiedBy,
    verifiedByName: verifierName(names, row.verifiedBy),
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

function versionData(data: DrumSafetyData) {
  return {
    manufacturer: data.manufacturer,
    manufacturerModel: data.manufacturerModel,
    stackingInstructionRef: data.stackingInstructionRef,
    stackingPermitted: data.stackingPermitted,
    maxVerticalLoadKg: data.maxVerticalLoadKg,
    supportArrangement: data.supportArrangement,
    // Empty = not entered: stored as a database null, so a draft edit can clear a list it had.
    permittedOrientations: data.permittedOrientations ?? Prisma.DbNull,
    maxTiers: data.maxTiers,
    canBeStackedOn: data.canBeStackedOn ?? Prisma.DbNull,
    approvedSecuringMethod: data.approvedSecuringMethod,
    validFrom: data.validFrom ? new Date(data.validFrom) : null,
    validTo: data.validTo ? new Date(data.validTo) : null,
  };
}

function parsed(raw: Record<string, unknown>): DrumSafetyData {
  const result = validateDrumSafetyData(raw);
  if (result.ok === false) throw issue('VALIDATION_FAILED', result.errors.join(' '), { errors: result.errors });
  return result.value;
}

/** Every drum of the Drum Master with its safety versions (the drum's price is not read). */
export async function listDrumSafety(actor: RequestActor) {
  const access = requirePackingRead(actor);
  const prisma = requirePrisma();
  const [drums, profiles] = await Promise.all([
    prisma.drumMaster.findMany({ select: { drumCode: true, drumType: true, description: true, flange: true, outerWidth: true }, orderBy: { drumCode: 'asc' } }),
    prisma.drumSafetyProfile.findMany({ include: { versions: { orderBy: { versionNo: 'desc' } } } }),
  ]);
  const byCode = new Map(profiles.map((p) => [p.drumCode, p]));
  const names = await verifierNames(prisma, profiles.flatMap((p) => p.versions.map((v) => v.verifiedBy)));
  return {
    access,
    drums: drums.map((d) => ({
      drumCode: d.drumCode,
      drumType: d.drumType,
      description: d.description,
      flangeMm: num(d.flange),
      outerWidthMm: num(d.outerWidth),
      versions: (byCode.get(d.drumCode)?.versions ?? []).map((v) => drumVersionView(v, names)),
    })),
  };
}

export async function addDrumSafetyVersion(drumCode: string, raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  const data = parsed(raw);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const drum = await tx.drumMaster.findUnique({ where: { drumCode }, select: { drumCode: true } });
    if (!drum) throw issue('NOT_FOUND', `The drum ${drumCode} is not in the Drum Master.`);
    const profile = await tx.drumSafetyProfile.upsert({ where: { drumCode }, update: {}, create: { drumCode } });
    const last = await tx.drumSafetyProfileVersion.aggregate({ where: { profileId: profile.id }, _max: { versionNo: true } });
    const row = await tx.drumSafetyProfileVersion.create({
      data: { profileId: profile.id, versionNo: (last._max.versionNo ?? 0) + 1, status: 'DRAFT', createdBy: actor.id ?? null, ...versionData(data) },
    });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${drumCode}#${row.versionNo}`, action: 'DRUM_SAFETY_VERSION_ADDED', newValue: drumVersionView(row) as unknown as object });
    return drumVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}

async function findVersion(tx: Prisma.TransactionClient, drumCode: string, versionNo: number) {
  const profile = await tx.drumSafetyProfile.findUnique({ where: { drumCode } });
  const row = profile ? await tx.drumSafetyProfileVersion.findUnique({ where: { profileId_versionNo: { profileId: profile.id, versionNo } } }) : null;
  if (!row) throw issue('NOT_FOUND', `Version ${versionNo} of the safety data of drum ${drumCode} was not found.`);
  return row;
}

export async function updateDrumSafetyDraft(drumCode: string, versionNo: number, raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  const data = parsed(raw);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await findVersion(tx, drumCode, versionNo);
    if (old.status !== 'DRAFT') throw issue('CONFLICT', 'Only a draft version is edited. Add a new version to change a verified one.');
    const row = await tx.drumSafetyProfileVersion.update({ where: { id: old.id }, data: versionData(data) });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${drumCode}#${versionNo}`, action: 'DRUM_SAFETY_DRAFT_CHANGED', oldValue: drumVersionView(old) as unknown as object, newValue: drumVersionView(row) as unknown as object });
    return drumVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}

export async function verifyDrumSafetyVersion(drumCode: string, versionNo: number, actor: RequestActor) {
  requirePackingEdit(actor);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await findVersion(tx, drumCode, versionNo);
    if (old.status !== 'DRAFT') throw issue('CONFLICT', 'Only a draft version is verified.');
    const errors = drumVersionVerifyErrors(parsed(drumVersionView(old) as unknown as Record<string, unknown>));
    if (errors.length) throw issue('VALIDATION_FAILED', errors.join(' '), { errors });
    const row = await tx.drumSafetyProfileVersion.update({ where: { id: old.id }, data: { status: 'VERIFIED', verifiedBy: actor.id, verifiedAt: new Date() } });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${drumCode}#${versionNo}`, action: 'DRUM_SAFETY_VERIFIED', oldValue: drumVersionView(old) as unknown as object, newValue: drumVersionView(row) as unknown as object });
    return drumVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}

export async function retireDrumSafetyVersion(drumCode: string, versionNo: number, actor: RequestActor) {
  requirePackingEdit(actor);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await findVersion(tx, drumCode, versionNo);
    if (old.status === 'RETIRED') throw issue('CONFLICT', 'The version is already retired.');
    const row = await tx.drumSafetyProfileVersion.update({ where: { id: old.id }, data: { status: 'RETIRED' } });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${drumCode}#${versionNo}`, action: 'DRUM_SAFETY_RETIRED', oldValue: drumVersionView(old) as unknown as object, newValue: drumVersionView(row) as unknown as object });
    return drumVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}
