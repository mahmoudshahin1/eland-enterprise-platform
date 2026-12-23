import type { Prisma } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';
import {
  containerVersionVerifyErrors,
  isContainerTypeCode,
  validateContainerSafetyData,
  type ContainerSafetyData,
} from '../../domain/stackingSafety/safetyDataValidation';
import { CONTAINER_TYPE_CODES, type ContainerSafetyVersionView, type SafetyStatus } from '../../domain/stackingSafety/safetyTypes';
import type { RequestActor } from '../auth';
import { appendServerAuditTx } from '../serverAudit';
import { actorLabel, requirePackingEdit, requirePackingRead, requirePrisma, verifierName, verifierNames } from './packingAuth';
import { num } from './packingCatalogRepository';

/**
 * R13-7A: verified container safety data, one spec per type code (20STD, 40STD, 40HQ, 40OT each on its own: 40OT never
 * borrows the 40STD values). The table ships empty; the same draft, verify, retire flow as the drum data applies.
 */

const AUDIT_ENTITY = 'ContainerSafetySpec';

type VersionRow = Prisma.ContainerSafetySpecVersionGetPayload<Record<string, never>>;

export interface ContainerSafetyVersionRecord extends ContainerSafetyVersionView {
  id: string;
  /** The verifying user's id (an older value may be a name). */
  verifiedBy: string | null;
  /** The verifier's name, looked up from the id. */
  verifiedByName: string | null;
  verifiedAt: string | null;
  createdBy: string | null;
  createdAt: string;
}

export function containerVersionView(row: VersionRow, names?: Map<string, string>): ContainerSafetyVersionRecord {
  return {
    id: row.id,
    versionNo: row.versionNo,
    status: row.status as SafetyStatus,
    validFrom: row.validFrom ? row.validFrom.toISOString() : null,
    validTo: row.validTo ? row.validTo.toISOString() : null,
    payloadKg: num(row.payloadKg),
    internalLengthMm: num(row.internalLengthMm),
    internalWidthMm: num(row.internalWidthMm),
    internalHeightMm: num(row.internalHeightMm),
    doorWidthMm: num(row.doorWidthMm),
    doorHeightMm: num(row.doorHeightMm),
    loadingClearanceMm: num(row.loadingClearanceMm),
    floorUniformLoadRating: num(row.floorUniformLoadRating),
    floorUniformLoadUnit: row.floorUniformLoadUnit,
    floorConcentratedLoadRating: num(row.floorConcentratedLoadRating),
    floorConcentratedLoadUnit: row.floorConcentratedLoadUnit,
    loadTestBasis: row.loadTestBasis,
    concentratedLoadMethodRef: row.concentratedLoadMethodRef,
    sourceRef: row.sourceRef,
    verifiedBy: row.verifiedBy,
    verifiedByName: verifierName(names, row.verifiedBy),
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

function versionData(data: ContainerSafetyData) {
  const { validFrom, validTo, ...rest } = data;
  return { ...rest, validFrom: validFrom ? new Date(validFrom) : null, validTo: validTo ? new Date(validTo) : null };
}

function parsed(raw: Record<string, unknown>): ContainerSafetyData {
  const result = validateContainerSafetyData(raw);
  if (result.ok === false) throw issue('VALIDATION_FAILED', result.errors.join(' '), { errors: result.errors });
  return result.value;
}

function assertTypeCode(typeCode: string) {
  if (!isContainerTypeCode(typeCode)) throw issue('NOT_FOUND', `${typeCode} is not a container type (${CONTAINER_TYPE_CODES.join(', ')}).`);
}

/** The four container types, each with its safety versions (an empty list until someone enters and verifies them). */
export async function listContainerSafety(actor: RequestActor) {
  const access = requirePackingRead(actor);
  const prisma = requirePrisma();
  const specs = await prisma.containerSafetySpec.findMany({ include: { versions: { orderBy: { versionNo: 'desc' } } } });
  const byCode = new Map(specs.map((s) => [s.typeCode, s]));
  const names = await verifierNames(prisma, specs.flatMap((s) => s.versions.map((v) => v.verifiedBy)));
  return {
    access,
    containers: CONTAINER_TYPE_CODES.map((typeCode) => ({ typeCode, versions: (byCode.get(typeCode)?.versions ?? []).map((v) => containerVersionView(v, names)) })),
  };
}

export async function addContainerSafetyVersion(typeCode: string, raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  assertTypeCode(typeCode);
  const data = parsed(raw);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const spec = await tx.containerSafetySpec.upsert({ where: { typeCode }, update: {}, create: { typeCode } });
    const last = await tx.containerSafetySpecVersion.aggregate({ where: { specId: spec.id }, _max: { versionNo: true } });
    const row = await tx.containerSafetySpecVersion.create({
      data: { specId: spec.id, versionNo: (last._max.versionNo ?? 0) + 1, status: 'DRAFT', createdBy: actor.id ?? null, ...versionData(data) },
    });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${typeCode}#${row.versionNo}`, action: 'CONTAINER_SAFETY_VERSION_ADDED', newValue: containerVersionView(row) as unknown as object });
    return containerVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}

async function findVersion(tx: Prisma.TransactionClient, typeCode: string, versionNo: number) {
  const spec = await tx.containerSafetySpec.findUnique({ where: { typeCode } });
  const row = spec ? await tx.containerSafetySpecVersion.findUnique({ where: { specId_versionNo: { specId: spec.id, versionNo } } }) : null;
  if (!row) throw issue('NOT_FOUND', `Version ${versionNo} of the safety data of container ${typeCode} was not found.`);
  return row;
}

export async function updateContainerSafetyDraft(typeCode: string, versionNo: number, raw: Record<string, unknown>, actor: RequestActor) {
  requirePackingEdit(actor);
  assertTypeCode(typeCode);
  const data = parsed(raw);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await findVersion(tx, typeCode, versionNo);
    if (old.status !== 'DRAFT') throw issue('CONFLICT', 'Only a draft version is edited. Add a new version to change a verified one.');
    const row = await tx.containerSafetySpecVersion.update({ where: { id: old.id }, data: versionData(data) });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${typeCode}#${versionNo}`, action: 'CONTAINER_SAFETY_DRAFT_CHANGED', oldValue: containerVersionView(old) as unknown as object, newValue: containerVersionView(row) as unknown as object });
    return containerVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}

export async function verifyContainerSafetyVersion(typeCode: string, versionNo: number, actor: RequestActor) {
  requirePackingEdit(actor);
  assertTypeCode(typeCode);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await findVersion(tx, typeCode, versionNo);
    if (old.status !== 'DRAFT') throw issue('CONFLICT', 'Only a draft version is verified.');
    const errors = containerVersionVerifyErrors(parsed(containerVersionView(old) as unknown as Record<string, unknown>));
    if (errors.length) throw issue('VALIDATION_FAILED', errors.join(' '), { errors });
    const row = await tx.containerSafetySpecVersion.update({ where: { id: old.id }, data: { status: 'VERIFIED', verifiedBy: actor.id, verifiedAt: new Date() } });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${typeCode}#${versionNo}`, action: 'CONTAINER_SAFETY_VERIFIED', oldValue: containerVersionView(old) as unknown as object, newValue: containerVersionView(row) as unknown as object });
    return containerVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}

export async function retireContainerSafetyVersion(typeCode: string, versionNo: number, actor: RequestActor) {
  requirePackingEdit(actor);
  assertTypeCode(typeCode);
  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    const old = await findVersion(tx, typeCode, versionNo);
    if (old.status === 'RETIRED') throw issue('CONFLICT', 'The version is already retired.');
    const row = await tx.containerSafetySpecVersion.update({ where: { id: old.id }, data: { status: 'RETIRED' } });
    await appendServerAuditTx(tx, { actorId: actor.id, actorName: actorLabel(actor), entity: AUDIT_ENTITY, entityId: `${typeCode}#${versionNo}`, action: 'CONTAINER_SAFETY_RETIRED', oldValue: containerVersionView(old) as unknown as object, newValue: containerVersionView(row) as unknown as object });
    return containerVersionView(row, await verifierNames(tx, [row.verifiedBy]));
  });
}
