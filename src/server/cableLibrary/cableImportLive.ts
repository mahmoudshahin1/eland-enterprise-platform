/**
 * What is in force now for the cables a waiting import row names (R13-14.1): the queue, the review and the approval read it here, so they
 * agree. Everything is read in a few queries for all rows together.
 */
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { CurrentBomLine, ImportBomLine } from '../../domain/cableLibrary/cableImport';

type Db = Prisma.TransactionClient;

export const stagedBomOf = (value: Prisma.JsonValue | null): ImportBomLine[] => (Array.isArray(value) ? (value as unknown as ImportBomLine[]) : []);
export const stagedValuesOf = (value: Prisma.JsonValue | null): Record<string, string | undefined> => (value ?? {}) as Record<string, string | undefined>;

/**
 * For each staged material number (by upper case), the number of the cable it means in the Cable Master: the same number, else the one that
 * differs only in letter case. Absent when there is none (or when several differ only in case and none is exact).
 */
export async function masterNumbersOf(db: Db, numbers: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (numbers.length === 0) return out;
  const exact = new Set((await db.cableMaster.findMany({ where: { materialNumber: { in: [...numbers] } }, select: { materialNumber: true } })).map((c) => c.materialNumber));
  const rest = numbers.filter((n) => !exact.has(n));
  const other = rest.length ? await db.cableMaster.findMany({ where: { materialNumber: { in: rest, mode: 'insensitive' } }, select: { materialNumber: true } }) : [];
  const byCase = new Map<string, string[]>();
  for (const c of other) byCase.set(c.materialNumber.toUpperCase(), [...(byCase.get(c.materialNumber.toUpperCase()) ?? []), c.materialNumber]);
  for (const n of numbers) {
    const found = exact.has(n) ? [n] : byCase.get(n.toUpperCase()) ?? [];
    if (found.length === 1) out.set(n.toUpperCase(), found[0]);
  }
  return out;
}

/** The lines of the BOM version in force (the highest approved or published one) of each cable, by upper-case material number. */
export async function currentBomLinesOf(db: Db, materials: string[]): Promise<Map<string, CurrentBomLine[]>> {
  const out = new Map<string, CurrentBomLine[]>();
  if (materials.length === 0) return out;
  const versions = await db.bomVersion.findMany({ where: { cableMaterialNumber: { in: materials }, status: { in: ['APPROVED', 'PUBLISHED'] } }, orderBy: { versionNo: 'desc' }, select: { cableMaterialNumber: true, versionNo: true } });
  const inForce = new Map<string, number>();
  for (const v of versions) if (!inForce.has(v.cableMaterialNumber)) inForce.set(v.cableMaterialNumber, v.versionNo);
  const lines = await db.cableBomLine.findMany({ where: { cableMaterialNumber: { in: materials }, status: 'ACTIVE' }, select: { cableMaterialNumber: true, rawMaterialCode: true, processStage: true, consumption: true, uom: true, bomVersion: true } });
  for (const l of lines) {
    // A cable with no approved version row keeps its legacy BOM (version 1).
    if (l.bomVersion !== (inForce.get(l.cableMaterialNumber) ?? 1)) continue;
    const key = l.cableMaterialNumber.toUpperCase();
    out.set(key, [...(out.get(key) ?? []), { rawMaterialCode: l.rawMaterialCode, processStage: l.processStage, consumption: Number(l.consumption), uom: l.uom }]);
  }
  return out;
}

/** One cable's BOM as a list that compares equal whatever order the lines were read in. */
export const bomSignature = (lines: readonly CurrentBomLine[] | undefined): string =>
  JSON.stringify((lines ?? []).map((l) => `${l.rawMaterialCode}|${l.processStage}|${l.consumption}|${l.uom}`).sort());

/** The cables themselves, with the columns the template is compared with, by upper-case material number. */
export async function comparedCablesOf(db: Db, materials: string[]): Promise<Map<string, Record<string, unknown>>> {
  const cables = materials.length
    ? await db.cableMaster.findMany({
        where: { materialNumber: { in: materials } },
        select: { materialNumber: true, itemCode: true, description: true, family: true, voltage: true, conductor: true, conductorSize: true, cores: true, insulation: true, screen: true, armour: true, sheath: true, standard: true, diameter: true, weight: true },
      })
    : [];
  return new Map(cables.map((c) => [c.materialNumber.toUpperCase(), c as unknown as Record<string, unknown>]));
}

/** The codes among these rows' BOM lines that are in the raw material master now, with their descriptions. */
export async function rawMaterialsOf(db: Db, codes: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(codes)];
  const materials = wanted.length ? await db.rawMaterial.findMany({ where: { code: { in: wanted } }, select: { code: true, description: true } }) : [];
  return new Map(materials.map((m) => [m.code, m.description]));
}

export interface StagedRowState {
  id: string;
  status: string;
  materialNumber: string;
  existingMaterial: boolean;
}

/**
 * What the waiting rows of one batch are compared with now, and its fingerprint. The review sends the fingerprint with what it shows; the
 * approval works it out again, so it applies only what the approver saw.
 */
export async function batchLiveState(db: Db, rows: readonly StagedRowState[]) {
  const waiting = rows.filter((r) => r.status === 'PENDING_APPROVAL');
  const masters = await masterNumbersOf(db, waiting.map((r) => r.materialNumber));
  const present = waiting.filter((r) => r.existingMaterial).map((r) => masters.get(r.materialNumber.toUpperCase())).filter((m): m is string => Boolean(m));
  const cables = await comparedCablesOf(db, present);
  const currentBom = await currentBomLinesOf(db, present);
  // The TDS files on the waiting rows are part of what the approver saw.
  // The review shows the files from this same read, so what is shown is what the fingerprint covers.
  const tds = waiting.length ? await db.cableImportTds.findMany({ where: { rowId: { in: waiting.map((r) => r.id) }, status: 'PENDING_APPROVAL' }, select: { id: true, rowId: true, fileName: true, matchedBy: true, uploadedByUserId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : [];
  const tdsByRow = new Map<string, typeof tds>();
  for (const t of tds) tdsByRow.set(t.rowId!, [...(tdsByRow.get(t.rowId!) ?? []), t]);
  const tdsOf = (rowId: string) => (tdsByRow.get(rowId) ?? []).map((t) => t.id).sort();
  const seen = [...rows]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => {
      if (r.status !== 'PENDING_APPROVAL') return [r.id, r.status];
      const master = masters.get(r.materialNumber.toUpperCase()) ?? null;
      if (!r.existingMaterial || !master) return [r.id, r.status, master, tdsOf(r.id)];
      return [r.id, r.status, master, cables.get(master.toUpperCase()), bomSignature(currentBom.get(master.toUpperCase())), tdsOf(r.id)];
    });
  return { masters, cables, currentBom, tdsByRow, fingerprint: createHash('sha256').update(JSON.stringify(seen)).digest('hex') };
}
