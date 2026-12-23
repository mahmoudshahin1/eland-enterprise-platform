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
  cableNotYetMessage, compareImportDrum, drumChangeOf, drumLengthWarnings, drumNotYetMessage, drumRowBlockers, pairCableDrums,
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

/** The waiting rows of one batch that a cable drum list may still depend on. */
function waitingOfBatch(batch: DrumBatchRows) {
  return {
    cables: new Map(batch.rows.filter((r) => r.status === PENDING).map((r) => [r.materialNumber.toUpperCase(), r])),
    drums: new Map(batch.drumRows.filter((r) => r.status === PENDING).map((r) => [r.drumCode.toUpperCase(), r])),
  };
}

/** Why a waiting list cannot be approved at all, and what it waits for when the same import still brings it. */
function listNeeds(batch: DrumBatchRows, live: DrumLiveState, materialNumber: string, codes: readonly string[]) {
  const waiting = waitingOfBatch(batch);
  const blockers: string[] = [];
  const notes: string[] = [];
  if (!live.cableNumbers.has(materialNumber.toUpperCase())) {
    if (waiting.cables.has(materialNumber.toUpperCase())) notes.push(cableNotYetMessage(materialNumber));
    else blockers.push(`Cable ${materialNumber} is not in the Cable Master.`);
  }
  for (const code of new Set(codes)) {
    if (live.master.get(code)) continue;
    if (waiting.drums.has(code.toUpperCase())) notes.push(drumNotYetMessage(code));
    else blockers.push(`Drum ${code} is not in the Drum Master.`);
  }
  return { blockers, notes };
}

const rowsOfLists = (rows: DrumBatchRows['cableDrumRows']) => [...groupByCable([...rows].sort((a, b) => a.sheetRow - b.sheetRow)).values()];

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
  const cableDrums = rowsOfLists(batch.cableDrumRows).map((rows): CableImportCableDrumView => {
    const [first] = rows;
    const cannotApprove = first.status === PENDING ? listNeeds(batch, live, first.materialNumber, rows.map((r) => r.drumCode)).blockers : [];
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
  const waiting = waitingOfBatch(batch);
  /** The drum as an approval of this batch would leave it, else as it is now. */
  const drumAfter = (code: string): DrumMasterRecord | null => {
    const staged = waiting.drums.get(code.toUpperCase());
    const now = live.master.get(code);
    return staged ? classifyImportDrums([{ sheetRow: staged.sheetRow, values: stagedValuesOf(staged.params) }], now ? [now] : [])[0].uploaded ?? now : now;
  };
  const figuresAfter = (materialNumber: string) => {
    const staged = waiting.cables.get(materialNumber.toUpperCase());
    const now = live.figures.get(materialNumber.toUpperCase());
    const given = (column: string) => {
      const n = staged ? storedImportNumber(stagedValuesOf(staged.params)[column]) : null;
      return n && n.ok ? n.value : null;
    };
    return { diameterMm: given('Outer Diameter mm') ?? now?.diameterMm ?? null, weightKgKm: given('Weight kg/km') ?? now?.weightKgKm ?? null };
  };
  const cableDrums = rowsOfLists(batch.cableDrumRows).map((rows): ImportCableDrumReview => {
    const [first] = rows;
    const pending = first.status === PENDING;
    const file = rows.map(listEntryOf);
    if (!pending) {
      return { id: first.id, materialNumber: first.materialNumber, live: false, lines: pairCableDrums(file, first.listAtUpload as unknown as CableDrumEntry[]), blockers: [], notes: [] };
    }
    const needs = listNeeds(batch, live, first.materialNumber, rows.map((r) => r.drumCode));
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
