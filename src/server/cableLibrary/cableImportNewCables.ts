/**
 * The new cables of an approved import, written together (R13-14.1): a file of 2000 cables and 20000 BOM lines is approved in one
 * transaction, so the cables, their BOM lines and their first BOM versions are each written in bulk instead of cable by cable.
 */
import { Prisma } from '@prisma/client';
import { normalizeBomStage } from '../../domain/customCableBom';
import { suggestedClassificationFromCode } from '../../domain/rawMaterialClassification';
import { storedImportNumber } from '../../domain/cableLibrary/cableImport';
import type { RequestActor } from '../auth';
import { setCableVersionContext } from '../cableVersions/cableVersionContext';
import { repinLinesOfPendingCable } from '../cableVersions/cableVersionService';
import { IMPORT_BATCH_PREFIX } from './cableImportApply';
import { stagedBomOf, stagedValuesOf } from './cableImportLive';

type Tx = Prisma.TransactionClient;

export interface NewImportRow {
  materialNumber: string;
  designation: string;
  c2No: string | null;
  params: Prisma.JsonValue;
  bom: Prisma.JsonValue;
  batchId: string;
}

/** Rows of one insert, so a statement never exceeds the database's parameter limit. */
const CHUNK = 1000;
const chunks = <T>(list: T[]): T[][] => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

/**
 * The materials that came with the BOM files of these rows and that nobody loaded yet: added without a price, so Costing sees them as
 * missing prices. `waiting`: they come with a quotation's cables and stay under review until those are added to the master. Copper and aluminium rods are recognised by the rule the raw material import uses. Returns the codes added.
 */
export async function addNewMaterials(tx: Tx, rows: ReadonlyArray<{ bom: Prisma.JsonValue }>, actor: RequestActor, batchId: string, opts: { waiting?: boolean } = {}): Promise<string[]> {
  const wanted = new Map(rows.flatMap((row) => stagedBomOf(row.bom)).filter((l) => l.newMaterial !== undefined).map((l) => [l.rawMaterialCode, l]));
  if (wanted.size === 0) return [];
  const by = actor.name || actor.email || null;
  // Those a quotation brought are confirmed with the cable that uses them.
  if (!opts.waiting) await tx.rawMaterial.updateMany({ where: { code: { in: [...wanted.keys()] }, status: 'REVIEW' }, data: { status: 'ACTIVE' } });
  const there = new Set((await tx.rawMaterial.findMany({ where: { code: { in: [...wanted.keys()] } }, select: { code: true } })).map((m) => m.code));
  const data = [...wanted.values()].filter((l) => !there.has(l.rawMaterialCode)).map((l) => ({
    code: l.rawMaterialCode,
    description: l.newMaterial || l.rawMaterialCode,
    uom: l.uom,
    ...suggestedClassificationFromCode(l.rawMaterialCode, l.newMaterial, l.uom),
    status: opts.waiting ? ('REVIEW' as const) : ('ACTIVE' as const),
    notes: opts.waiting ? `Came with cables ${by ?? 'an engineer'} uploaded on a quotation.` : `Added with a cable import approved by ${by ?? 'the Technical Office'}.`,
    sourceBatch: `${IMPORT_BATCH_PREFIX}${batchId}`,
  }));
  await tx.rawMaterial.createMany({ data, skipDuplicates: true });
  return data.map((m) => m.code);
}

/** The design columns of the Cable Master a staged row gives. */
function designColumnsOf(row: Pick<NewImportRow, 'designation' | 'params'>) {
  const v = stagedValuesOf(row.params);
  const number = (stored: string | undefined) => {
    const n = storedImportNumber(stored);
    return new Prisma.Decimal(n.ok && n.value !== null ? n.value : 0);
  };
  return {
    description: row.designation,
    family: v.Family || null,
    voltage: v.Voltage || null,
    conductor: v.Conductor || null,
    conductorSize: v['Size mm2'] || null,
    cores: v.Cores || null,
    insulation: v.Insulation || null,
    screen: v.Screen || null,
    armour: v.Armour || null,
    sheath: v.Sheath || null,
    standard: v.Standard || null,
    diameter: number(v['Outer Diameter mm']),
    weight: number(v['Weight kg/km']),
  };
}

/**
 * The cable of one quotation line, not in the master yet, takes the design of a later file: the same cable, now waiting with the new upload
 * instead of the first one. The caller has checked that nothing else uses it.
 */
export async function replaceWaitingCable(tx: Tx, row: NewImportRow, actor: RequestActor, quotation: string): Promise<void> {
  const by = actor.name || actor.email || null;
  const source = `${IMPORT_BATCH_PREFIX}${row.batchId}`;
  await setCableVersionContext(tx, { by, reason: `Uploaded again on quotation ${quotation}`, batch: source });
  await tx.cableMaster.update({ where: { materialNumber: row.materialNumber }, data: { ...designColumnsOf(row), sourceBatch: source, updatedBy: by } });
  await replaceWaitingBom(tx, row.materialNumber, stagedBomOf(row.bom), source);
}

/** The BOM of a cable still waiting for the master, written over (nothing but its own line reads it); its line follows the draft. */
export async function replaceWaitingBom(tx: Tx, materialNumber: string, bom: ReadonlyArray<{ rawMaterialCode: string; consumption: number; uom: string; processStage?: string | null }>, sourceBatch: string): Promise<void> {
  await repinLinesOfPendingCable(tx, materialNumber);
  if (bom.length === 0) return;
  await tx.cableBomLine.deleteMany({ where: { cableMaterialNumber: materialNumber } });
  await tx.cableBomLine.createMany({
    data: bom.map((l) => ({ cableMaterialNumber: materialNumber, rawMaterialCode: l.rawMaterialCode, consumption: new Prisma.Decimal(l.consumption), uom: String(l.uom).toLowerCase(), bomVersion: 1, processStage: normalizeBomStage(l.processStage ?? ''), sourceBatch })),
  });
}

/**
 * Creates the cables of rows that are all of one batch. The caller has checked that no number is in the Cable Master. `waiting`: for a
 * quotation, seen by no customer and in no catalog until they are added.
 */
export async function createImportedCables(tx: Tx, rows: NewImportRow[], actor: RequestActor, fileName: string, opts: { waiting?: boolean } = {}): Promise<void> {
  if (rows.length === 0) return;
  const by = actor.name || actor.email || null;
  const source = `${IMPORT_BATCH_PREFIX}${rows[0].batchId}`;
  await setCableVersionContext(tx, { by, reason: opts.waiting ? `Uploaded on quotation ${fileName}` : `Cable import ${fileName} approved`, batch: source });
  const cables = rows.map((row): Prisma.CableMasterCreateManyInput => {
    return {
      materialNumber: row.materialNumber,
      itemCode: row.c2No || row.materialNumber,
      customerCode: 'GLOBAL',
      ...designColumnsOf(row),
      uom: 'M',
      approvalStatus: opts.waiting ? 'PENDING_TO_APPROVAL' : 'APPROVED',
      visibilityScope: opts.waiting ? 'CUSTOMER_ONLY' : 'GLOBAL',
      sourceBatch: source,
      createdBy: by,
      updatedBy: by,
    };
  });
  for (const data of chunks(cables)) await tx.cableMaster.createMany({ data });

  const lines = rows.flatMap((row) =>
    stagedBomOf(row.bom).map((l): Prisma.CableBomLineCreateManyInput => ({
      cableMaterialNumber: row.materialNumber,
      rawMaterialCode: l.rawMaterialCode,
      consumption: new Prisma.Decimal(l.consumption),
      uom: String(l.uom).toLowerCase(),
      bomVersion: 1,
      processStage: normalizeBomStage(l.processStage),
      sourceBatch: source,
    }))
  );
  if (lines.length === 0) return;
  for (const data of chunks(lines)) await tx.cableBomLine.createMany({ data });
  // A new cable's lines are version 1, written down as the BomVersion its first cable version uses (what ensureFirstBomVersion does one by one).
  const withBom = rows.filter((row) => stagedBomOf(row.bom).length > 0).map((row) => row.materialNumber);
  for (const part of chunks(withBom)) {
    await tx.bomVersion.createMany({
      data: part.map((cableMaterialNumber) => ({ cableMaterialNumber, versionNo: 1, label: 'Version 1 (written down when the next BOM was added)', status: 'APPROVED' as const, source: 'R13_10A_BACKFILL', approvedAt: new Date() })),
    });
    await tx.$executeRaw`UPDATE "CableVersion" v SET "bomVersionId" = b."id" FROM "BomVersion" b
      WHERE b."cableMaterialNumber" = v."cableMaterialNumber" AND b."versionNo" = 1 AND v."bomVersionId" IS NULL AND v."cableMaterialNumber" IN (${Prisma.join(part)})`;
  }
}
