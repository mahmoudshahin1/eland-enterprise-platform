/**
 * R13-14.6: what is in force now for the staged drum rows of a cable import. The queue, the review and the approval read it here, so they
 * agree: the Drum Master, the cables the "Cable drums" rows name, their approved drum lists, and a fingerprint of all of it.
 */
import { createHash } from 'node:crypto';
import type { CableImportCableDrumRow, CableImportDrumRow, CableImportRow, Prisma } from '@prisma/client';
import type { DrumMasterRecord } from '../../types';
import { storedImportNumber } from '../../domain/cableLibrary/cableImport';
import { classifyImportDrums, groupByCable } from '../../domain/cableLibrary/importDrumSheets';
import {
  cableNotYetMessage, compareImportDrum, drumChangeOf, drumHolds, drumLengthWarnings, drumNotYetMessage, drumRowBlockers, pairCableDrums,
  type CableDrumEntry, type CableImportCableDrumView, type CableImportDrumView, type ImportCableDrumReview, type ImportDrumReview, type ImportDrumReviewField,
} from '../../domain/cableLibrary/importDrumReview';
import { drumFromRow } from '../masterDataDto';
import { masterNumbersOf, stagedValuesOf } from './cableImportLive';

type Db = Prisma.TransactionClient;

export interface DrumBatchRows {
  rows: ReadonlyArray<Pick<CableImportRow, 'materialNumber' | 'status' | 'params'>>;
  drumRows: ReadonlyArray<CableImportDrumRow>;
  cableDrumRows: ReadonlyArray<CableImportCableDrumRow>;
}

const PENDING = 'PENDING_APPROVAL';

export const listEntryOf = (r: { drumCode: string; lengthM: unknown; isDefault: boolean }): CableDrumEntry => ({ drumCode: r.drumCode, lengthM: Number(r.lengthM), isDefault: r.isDefault });

/** The Drum Master as records, found by code whatever its letter case (the exact code first, as the drum import does). */
export async function drumMasterOf(db: Db) {
  const records = (await db.drumMaster.findMany({ orderBy: { drumCode: 'asc' } })).map(drumFromRow);
  const exact = new Map(records.map((d) => [d.drumCode, d]));
  const byCase = new Map<string, DrumMasterRecord>();
  for (const d of records) if (!byCase.has(d.drumCode.toUpperCase())) byCase.set(d.drumCode.toUpperCase(), d);
  return { records, get: (code: string): DrumMasterRecord | null => exact.get(code) ?? byCase.get(code.toUpperCase()) ?? null };
}

/** The approved drum list in force of each cable, by upper-case material number. */
export async function approvedListsOf(db: Db, materials: readonly string[]): Promise<Map<string, CableDrumEntry[]>> {
  const out = new Map<string, CableDrumEntry[]>();
  if (materials.length === 0) return out;
  const rows = await db.cableDrum.findMany({ where: { materialNumber: { in: [...materials] }, status: 'CURRENT' }, orderBy: [{ isDefault: 'desc' }, { drumCode: 'asc' }, { lengthM: 'asc' }] });
  for (const r of rows) out.set(r.materialNumber.toUpperCase(), [...(out.get(r.materialNumber.toUpperCase()) ?? []), listEntryOf(r)]);
  return out;
}

export async function drumLiveState(db: Db, batches: readonly DrumBatchRows[]) {
  const all = batches.flatMap((b) => [...b.drumRows, ...b.cableDrumRows]);
  const listMaterials = batches.flatMap((b) => b.cableDrumRows.filter((r) => r.status === PENDING).map((r) => r.materialNumber));
  const master = all.some((r) => r.status === PENDING) ? await drumMasterOf(db) : { records: [], get: () => null };
  const cableNumbers = await masterNumbersOf(db, [...new Set(listMaterials)]);
  const present = [...cableNumbers.values()];
  const cables = present.length ? await db.cableMaster.findMany({ where: { materialNumber: { in: present } }, select: { materialNumber: true, diameter: true, weight: true } }) : [];
  const figures = new Map(cables.map((c) => [c.materialNumber.toUpperCase(), { diameterMm: Number(c.diameter), weightKgKm: Number(c.weight) }]));
  const lists = await approvedListsOf(db, present);
  return { master, cableNumbers, figures, lists };
}

export type DrumLiveState = Awaited<ReturnType<typeof drumLiveState>>;

type DrumRowOfBatch = DrumBatchRows['drumRows'][number];
type CableRowOfBatch = DrumBatchRows['rows'][number];

/** A row that still waits, and one the file brought that is not in force (waiting, or rejected). */
const notInForce = (status: string) => status === PENDING || status === 'REJECTED';

/**
 * What a cable drum list of one batch is checked against, built once for the whole batch: the rows still waiting, and the drum and cable
 * figures the file brings that are not in force.
 */
export function batchMaps(batch: DrumBatchRows, live: DrumLiveState) {
  const waitingCables = new Set<string>();
  const waitingDrums = new Set<string>();
  const fileCables = new Map<string, CableRowOfBatch>();
  const fileDrums = new Map<string, DrumRowOfBatch>();
  for (const r of batch.rows) {
    if (r.status === PENDING) waitingCables.add(r.materialNumber.toUpperCase());
    if (notInForce(r.status)) fileCables.set(r.materialNumber.toUpperCase(), r);
  }
  for (const r of batch.drumRows) {
    if (r.status === PENDING) waitingDrums.add(r.drumCode.toUpperCase());
    if (notInForce(r.status)) fileDrums.set(r.drumCode.toUpperCase(), r);
  }
  const written = new Map<string, DrumMasterRecord | null>();
  /** The drum as the file's row would leave it; undefined when the file brings no row for it that is not in force. */
  const drumOfFile = (code: string): DrumMasterRecord | undefined => {
    const key = code.toUpperCase();
    const row = fileDrums.get(key);
    if (!row) return undefined;
    if (!written.has(key)) {
      const now = live.master.get(code);
      written.set(key, classifyImportDrums([{ sheetRow: row.sheetRow, values: stagedValuesOf(row.params) }], now ? [now] : [])[0].uploaded);
    }
    return written.get(key) ?? undefined;
  };
  /** The cable's diameter and weight as the file's row would leave them; undefined when the file brings no such row. */
  const figuresOfFile = (materialNumber: string): CableFigures | undefined => {
    const row = fileCables.get(materialNumber.toUpperCase());
    if (!row) return undefined;
    const now = live.figures.get(materialNumber.toUpperCase());
    const given = (column: string) => {
      const n = storedImportNumber(stagedValuesOf(row.params)[column]);
      return n.ok ? n.value : null;
    };
    return { diameterMm: given('Outer Diameter mm') ?? now?.diameterMm ?? null, weightKgKm: given('Weight kg/km') ?? now?.weightKgKm ?? null };
  };
  return { waitingCables, waitingDrums, drumOfFile, figuresOfFile };
}

type BatchMaps = ReturnType<typeof batchMaps>;

interface CableFigures {
  diameterMm: number | null;
  weightKgKm: number | null;
}

interface Approving {
  cable: boolean;
  drum: (code: string) => boolean;
}

const NOTHING_APPROVED: Approving = { cable: false, drum: () => false };

/**
 * The lines of one waiting list that the drum holds only with a drum or cable change of this file, and that change is neither in force nor
 * being approved: in words, with whether the row it needs still waits. A length that holds today, or not even with the file's values,
 * is no dependency (it keeps its warning).
 */
function listDependencies(maps: BatchMaps, live: DrumLiveState, materialNumber: string, rows: DrumBatchRows['cableDrumRows'], approving: Approving): Array<{ words: string; possible: boolean }> {
  const key = materialNumber.toUpperCase();
  const cableOfFile = maps.figuresOfFile(materialNumber);
  const out: Array<{ words: string; possible: boolean }> = [];
  for (const row of rows) {
    const lengthM = Number(row.lengthM);
    const drumOfFile = maps.drumOfFile(row.drumCode);
    // What is new has no "today": whether it may be approved at all is said elsewhere.
    const drumToday = live.master.get(row.drumCode) ?? drumOfFile ?? null;
    const cableToday = live.figures.get(key) ?? cableOfFile;
    if (!drumToday || !cableToday) continue;
    const drumThen = drumOfFile ?? drumToday;
    const cableThen = cableOfFile ?? cableToday;
    const holds = (drum: DrumMasterRecord, cable: CableFigures) => drumHolds(drum, cable, lengthM);
    if (holds(drumToday, cableToday) || !holds(drumThen, cableThen)) continue;
    const drumApproved = approving.drum(row.drumCode);
    if (holds(drumApproved ? drumThen : drumToday, approving.cable ? cableThen : cableToday)) continue;
    const needsDrum = !drumApproved && !holds(drumToday, cableThen);
    const needsCable = !approving.cable && !holds(drumThen, cableToday);
    const drumWaits = maps.waitingDrums.has(row.drumCode.toUpperCase());
    const cableWaits = maps.waitingCables.has(key);
    const change = needsDrum && needsCable ? 'drum and cable changes' : needsDrum ? 'drum change' : needsCable ? 'cable change' : 'drum or cable change';
    out.push({
      words: `Drum ${row.drumCode} holds this only with the ${change} in this file (${lengthM} m).`,
      possible: needsDrum || needsCable ? (!needsDrum || drumWaits) && (!needsCable || cableWaits) : drumWaits || cableWaits,
    });
  }
  return out;
}

/** Why a waiting list cannot be approved at all, and what it waits for when the same import still brings it. */
function listNeeds(maps: BatchMaps, live: DrumLiveState, materialNumber: string, rows: DrumBatchRows['cableDrumRows']) {
  const blockers: string[] = [];
  const notes: string[] = [];
  if (!live.cableNumbers.has(materialNumber.toUpperCase())) {
    if (maps.waitingCables.has(materialNumber.toUpperCase())) notes.push(cableNotYetMessage(materialNumber));
    else blockers.push(`Cable ${materialNumber} is not in the Cable Master.`);
  }
  for (const code of new Set(rows.map((r) => r.drumCode))) {
    if (live.master.get(code)) continue;
    if (maps.waitingDrums.has(code.toUpperCase())) notes.push(drumNotYetMessage(code));
    else blockers.push(`Drum ${code} is not in the Drum Master.`);
  }
  for (const d of listDependencies(maps, live, materialNumber, rows, NOTHING_APPROVED)) (d.possible ? notes : blockers).push(d.words);
  return { blockers, notes };
}

const rowsOfLists = (rows: DrumBatchRows['cableDrumRows']) => [...groupByCable([...rows].sort((a, b) => a.sheetRow - b.sheetRow)).values()];

/**
 * Why approving these lists with these cable and drum rows would rest on a change of the file that is not approved with them: in the
 * review's words. `batch` is the whole import.
 */
export function listDependencyRefusals(batch: DrumBatchRows, live: DrumLiveState, listRows: DrumBatchRows['cableDrumRows'], cableRows: readonly string[], drumCodes: readonly string[]): string[] {
  const maps = batchMaps(batch, live);
  const cables = new Set(cableRows.map((m) => m.toUpperCase()));
  const drums = new Set(drumCodes.map((c) => c.toUpperCase()));
  return rowsOfLists(listRows).flatMap((rows) => {
    const material = rows[0].materialNumber;
    const approving: Approving = { cable: cables.has(material.toUpperCase()), drum: (code) => drums.has(code.toUpperCase()) };
    return listDependencies(maps, live, material, rows, approving).map((d) => `The drum list of ${material} cannot be approved: ${d.words}`);
  });
}

/** The drum rows and the cable drum lists of one batch as the queue lists them. */
export function drumViewsOf(batch: DrumBatchRows, live: DrumLiveState): { drums: CableImportDrumView[]; cableDrums: CableImportCableDrumView[] } {
  const drums = [...batch.drumRows].sort((a, b) => a.sheetRow - b.sheetRow).map((r): CableImportDrumView => {
    const values = stagedValuesOf(r.params);
    const pending = r.status === PENDING;
    const current = pending ? live.master.get(r.drumCode) : null;
    const fields = pending ? compareImportDrum(values, current).fields : (r.reviewAtUpload as unknown as ImportDrumReviewField[]);
    const change = drumChangeOf(fields);
    const cannotApprove = pending ? drumRowBlockers({ drumCode: r.drumCode, existingDrum: r.existingDrum, values }, current) : [];
    return {
      id: r.id, sheetRow: r.sheetRow, drumCode: r.drumCode, isNew: !r.existingDrum, status: r.status, decisionReason: r.decisionReason,
      proposedChange: r.existingDrum ? change : null, ...(cannotApprove.length ? { cannotApprove } : {}),
    };
  });
  const maps = batchMaps(batch, live);
  const cableDrums = rowsOfLists(batch.cableDrumRows).map((rows): CableImportCableDrumView => {
    const [first] = rows;
    const cannotApprove = first.status === PENDING ? listNeeds(maps, live, first.materialNumber, rows).blockers : [];
    return {
      id: first.id, materialNumber: first.materialNumber, sheetRows: rows.map((r) => r.sheetRow), drums: rows.map(listEntryOf), status: first.status, decisionReason: first.decisionReason,
      ...(cannotApprove.length ? { cannotApprove } : {}),
    };
  });
  return { drums, cableDrums };
}

/** Every drum and every list of one batch for its approver. */
export function drumReviewsOf(batch: DrumBatchRows, live: DrumLiveState): { drums: ImportDrumReview[]; cableDrums: ImportCableDrumReview[] } {
  const drums = [...batch.drumRows].sort((a, b) => a.sheetRow - b.sheetRow).map((r): ImportDrumReview => {
    const values = stagedValuesOf(r.params);
    const pending = r.status === PENDING;
    const current = pending ? live.master.get(r.drumCode) : null;
    return {
      rowId: r.id, sheetRow: r.sheetRow, drumCode: r.drumCode, live: pending, isNew: !r.existingDrum,
      fields: pending ? compareImportDrum(values, current).fields : (r.reviewAtUpload as unknown as ImportDrumReviewField[]),
      blockers: pending ? drumRowBlockers({ drumCode: r.drumCode, existingDrum: r.existingDrum, values }, current).map((b) => `Cannot be approved: ${b}`) : [],
      notes: current?.status === 'INACTIVE' ? ['This drum is inactive in the Drum Master and stays inactive.'] : [],
    };
  });
  const maps = batchMaps(batch, live);
  /** The drum as an approval of this batch would leave it, else as it is now. */
  const drumAfter = (code: string): DrumMasterRecord | null => (maps.waitingDrums.has(code.toUpperCase()) ? maps.drumOfFile(code) : undefined) ?? live.master.get(code);
  const figuresAfter = (materialNumber: string): CableFigures =>
    (maps.waitingCables.has(materialNumber.toUpperCase()) ? maps.figuresOfFile(materialNumber) : undefined) ?? live.figures.get(materialNumber.toUpperCase()) ?? { diameterMm: null, weightKgKm: null };
  const cableDrums = rowsOfLists(batch.cableDrumRows).map((rows): ImportCableDrumReview => {
    const [first] = rows;
    const pending = first.status === PENDING;
    const file = rows.map(listEntryOf);
    if (!pending) {
      return { id: first.id, materialNumber: first.materialNumber, live: false, lines: pairCableDrums(file, first.listAtUpload as unknown as CableDrumEntry[]), blockers: [], notes: [] };
    }
    const needs = listNeeds(maps, live, first.materialNumber, rows);
    const figures = figuresAfter(first.materialNumber);
    const lines = pairCableDrums(file, live.lists.get(first.materialNumber.toUpperCase()) ?? []).map((l) => (l.state === 'REMOVED' ? l : { ...l, warnings: drumLengthWarnings(drumAfter(l.drumCode), figures, l.lengthM) }));
    return { id: first.id, materialNumber: first.materialNumber, live: true, lines, blockers: needs.blockers.map((b) => `Cannot be approved: ${b}`), notes: needs.notes };
  });
  return { drums, cableDrums };
}

/** A fingerprint of what the waiting drum rows of one batch are compared with now; null when the batch has no drum rows at all. */
export function drumFingerprint(batch: DrumBatchRows, live: DrumLiveState): string | null {
  if (batch.drumRows.length === 0 && batch.cableDrumRows.length === 0) return null;
  const figuresOfDrum = (code: string) => {
    const d = live.master.get(code);
    return d ? [d.drumCode, d.description ?? null, d.flange, d.barrel, d.innerWidth, d.outerWidth, d.capacity, d.clearanceMm ?? null, d.maxWeight ?? null, d.emptyDrumNetWeightKg ?? null, d.laggedEmptyDrumNetWeightKg ?? null, d.laggedOuterDiameterMm ?? null, d.laggedOuterWidthMm ?? null, d.status] : null;
  };
  const byId = <T extends { id: string }>(rows: readonly T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const seen = [
    byId(batch.drumRows).map((r) => (r.status === PENDING ? [r.id, r.status, figuresOfDrum(r.drumCode)] : [r.id, r.status])),
    byId(batch.cableDrumRows).map((r) => {
      if (r.status !== PENDING) return [r.id, r.status];
      const key = r.materialNumber.toUpperCase();
      return [r.id, r.status, live.cableNumbers.get(key) ?? null, live.figures.get(key) ?? null, live.lists.get(key) ?? [], figuresOfDrum(r.drumCode)];
    }),
  ];
  return createHash('sha256').update(JSON.stringify(seen)).digest('hex');
}
