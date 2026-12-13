// Import Center: promotion planner / executor (Task 9) and dry run.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 9, with the reviewer's promotion policy P1-P12.
//
// One planner serves both the dry run and the real execution, so the numbers a user approves are
// the numbers that are written:
//   mode 'dry'     -> plans every staged row, writes NOTHING to promotion tables (only the per-row
//                     promotionOutcome/promotionReason columns on the staging rows, as PLAN_*).
//   mode 'execute' -> same plan, then writes in chunks (one transaction per chunk) with a checkpoint.
//
// Hard rules enforced here:
//   P1  CableMaster / DrumMaster / RawMaterial are only ever READ. There is no write path to them.
//   P2  Matching is exact against the masters of the database the job runs in.
//   P5  A DBOM (or routing) header and ALL of its item rows are promoted atomically: one blocking row
//       anywhere in the group holds the whole group.
//   P8  Everything not promoted is HELD with a reason code stored on the staging row.
//   P9  Every written row carries importBatchId + sourceRowId; writes are idempotent (natural-key /
//       (importBatchId, sourceRowId) uniqueness + skipDuplicates) and resumable from a checkpoint.

import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { updateJobProgress } from '../jobs/jobQueue';
import { mapRecordStatus } from './validation';
import { isRawSourceType } from './fieldCatalog';

export const PROMOTION_CHUNK_SIZE = 1000;
const SOURCE_MATERIAL_CHUNK = 5000;

export type PromotionMode = 'dry' | 'execute';

/** Source data types that promote, in execution order. 'source_material' is derived last. */
export const PROMOTION_STAGES = [
  'c2_cable',
  'c2_drum',
  'c2_putup_drum',
  'c2_drum_usage',
  'c2_dbom',
  'c2_dbom_item',
  'c2_routing',
  'c2_mbom',
  'source_material',
] as const;
export type PromotionStage = (typeof PROMOTION_STAGES)[number];

/** Dataset keys written to ImportDatasetVersion (header types own their item rows). */
const DATASET_OF_STAGE: Partial<Record<PromotionStage, string>> = {
  c2_cable: 'c2_cable',
  c2_drum: 'c2_drum',
  c2_putup_drum: 'c2_putup_drum',
  c2_drum_usage: 'c2_drum_usage',
  c2_dbom: 'c2_dbom',
  c2_dbom_item: 'c2_dbom',
  c2_routing: 'c2_routing',
  c2_mbom: 'c2_routing',
};

export const HELD = {
  NEW_CABLE: 'HELD_NEW_CABLE_NEEDS_CODES',
  NEW_DRUM: 'HELD_NEW_DRUM_NEEDS_DIMENSIONS',
  ROW_ERROR: 'HELD_ROW_ERROR',
  DUPLICATE: 'HELD_DUPLICATE',
  BOM_ERROR: 'HELD_BOM_HAS_ERROR',
  BOM_NEGATIVE: 'HELD_BOM_HAS_NEGATIVE_VALUE',
  ROUTING_ERROR: 'HELD_ROUTING_HAS_ERROR',
  ROUTING_NEGATIVE: 'HELD_ROUTING_HAS_NEGATIVE_VALUE',
  MBOM_NEGATIVE: 'HELD_MBOM_HAS_NEGATIVE_VALUE',
  DRUM_NOT_IN_MASTER: 'HELD_DRUM_NOT_IN_MASTER',
  UNRESOLVED: 'HELD_UNRESOLVED_RELATION',
} as const;

export interface EntityCounts {
  rows: number;
  toInsert: number;
  toUpdate: number;
  unchanged: number;
  held: Record<string, number>;
  /** Field-level differences against the masters, by DifferenceKind (cable/drum rows only; absent when none). */
  differences?: Partial<Record<DifferenceKind, number>>;
}
export interface PlanResult {
  entities: Record<string, EntityCounts>;
  /** Per written table: rows created vs already present for this batch. */
  targets: Record<string, { toInsert: number; unchanged: number }>;
  datasets: string[];
}

export interface MasterSnapshotNow {
  databaseName: string;
  cableMasterCount: number;
  drumMasterCount: number;
  rawMaterialCount: number;
  /** sha256 over the master content the planner reads (see computeMasterContentHash). */
  contentHash?: string;
  capturedAt: string;
}

export interface PromotionCtx {
  jobId?: string;
  workerId?: string;
  chunkSize?: number;
  /** Test hook: runs after each committed chunk; throw to simulate a crash. */
  afterChunk?: (info: { stage: string; chunkIndex: number; lastRowId: string }) => void | Promise<void>;
}

interface Checkpoint {
  version: 1;
  startedAt: string;
  completed: string[];
  current: { stage: string; lastRowId?: string; lastKey?: string } | null;
  result: PlanResult;
}

function emptyResult(): PlanResult {
  return { entities: {}, targets: {}, datasets: [] };
}
function entityOf(result: PlanResult, name: string): EntityCounts {
  return (result.entities[name] ??= { rows: 0, toInsert: 0, toUpdate: 0, unchanged: 0, held: {} });
}
function targetOf(result: PlanResult, name: string) {
  return (result.targets[name] ??= { toInsert: 0, unchanged: 0 });
}

// ---------------------------------------------------------------------------------------------
// value helpers

function str(v: unknown): string | null {
  return v === null || v === undefined || v === '' ? null : String(v).trim() === '' ? null : String(v);
}
function intOf(v: unknown): number | null {
  const x = str(v);
  if (x === null) return null;
  const n = Number(x);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}
function dateOf(v: unknown): Date | null {
  const x = str(v);
  if (!x) return null;
  const d = new Date(x);
  return Number.isNaN(d.getTime()) ? null : d;
}
function boolOf(v: unknown): boolean | null {
  return v === true || v === false ? v : null;
}
function numOf(v: unknown): number | null {
  const x = str(v);
  if (x === null) return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------------------------
// planning types

interface SourceRowLite {
  id: bigint;
  sheetId: string;
  rowNumber: number;
  status: string;
  primaryKey: string | null;
  n: Record<string, unknown>;
  raw: Record<string, unknown>;
}

type WriteTable =
  | 'attr'
  | 'cablePutUp'
  | 'putUpDrum'
  | 'usage'
  | 'designBom'
  | 'designBomItem'
  | 'routing'
  | 'mbomLine';

const TARGET_LABEL: Record<WriteTable, string> = {
  attr: 'MasterSourceAttribute',
  cablePutUp: 'CablePutUp',
  putUpDrum: 'PutUpDrum',
  usage: 'MaterialDrumUsage',
  designBom: 'DesignBom',
  designBomItem: 'DesignBomItem',
  routing: 'Routing',
  mbomLine: 'ManufacturingBomLine',
};

interface PlannedWrite {
  table: WriteTable;
  /** Natural key used for the existence check (unique per table within the batch). */
  key: string;
  data: Record<string, unknown>;
  /** For designBomItem: the header key (materialNumber|variant) to resolve designBomId from. */
  headerKey?: string;
}
interface PlannedRow {
  row: SourceRowLite;
  reason: string | null;
  writes: PlannedWrite[];
  /** Field differences against the master record (cable/drum rows), tallied into EntityCounts.differences. */
  diffs?: FieldDifference[];
}

interface GroupState {
  hasHeader: boolean;
  /** Group-level hold reason, already prefixed (BOM vs ROUTING); null = promotable. */
  reason: string | null;
}

interface SheetInfo {
  sheetName: string;
  fileName: string;
}

interface CableMasterLite {
  description: string;
  diameter: number;
  weight: number;
}
type DrumMasterLite = Record<string, string | number | null>;

interface PlanEnv {
  batchId: string;
  batchNumber: string;
  mode: PromotionMode;
  sheetInfo: Map<string, SheetInfo>;
  sheetIdsByType: Map<string, string[]>;
  cables: Map<string, CableMasterLite>;
  drums: Map<string, DrumMasterLite>;
  dbomGroups: Map<string, GroupState>;
  routingGroups: Map<string, GroupState>;
  /**
   * `${table}\0${key}` of every write already planned as an INSERT earlier in THIS run, across
   * all chunks and all sheets of the batch. A dry run writes nothing, so without this a key shared
   * by two sheets (or two chunks) would count as a new insert each time in dry mode while execute
   * (whose earlier chunks are committed and visible to existingKeys) counts the later ones as
   * unchanged. Run-scoped, never chunk-local, and identical for both modes.
   */
  plannedKeys: Set<string>;
}

/**
 * Field comparison spec for the master-vs-source difference marker (Task 9 follow-up).
 * - numeric: equal within NUMERIC_TOLERANCE; `rounding` names the legacy-master precision (Task 8.5 rules):
 *   'dec1' = master stores 1 decimal, 'int' = master stores whole numbers.
 * - text: equal after trimming, collapsing whitespace and ignoring case.
 * - derivedBy: returns true when the MASTER value is one the legacy importer derives (never a business value).
 */
interface DiffFieldSpec {
  field: string;
  masterField: string;
  type: 'num' | 'text';
  rounding?: 'dec1' | 'int';
  derivedBy?: (master: Record<string, unknown>) => boolean;
}

export type DifferenceKind = 'VALUE' | 'COSMETIC' | 'ROUNDING' | 'MASTER_DERIVED' | 'MASTER_EMPTY';
export interface FieldDifference {
  field: string;
  source: unknown;
  master: unknown;
  /**
   * VALUE: real business difference (the only kind that sets hasDifferences).
   * COSMETIC: text differs only by case/whitespace.
   * ROUNDING: number equals the master after the legacy rounding rule (1 decimal / whole number).
   * MASTER_DERIVED: master value was generated by the legacy importer (generated label, MaxLoad from Capacity).
   * MASTER_EMPTY: master has no value for an optional attribute, source does (enrichment, not a conflict).
   */
  kind: DifferenceKind;
}

/** Same string the legacy importer / drum master service generates when no description is given. */
const legacyDrumLabel = (m: Record<string, unknown>): string =>
  `Wooden Drum F${m.flange} x B${m.barrel} x ${m.innerWidth} x ${m.outerWidth}`;

export const CABLE_DIFF_FIELDS: DiffFieldSpec[] = [
  { field: 'description', masterField: 'description', type: 'text' },
  { field: 'diameter', masterField: 'diameter', type: 'num', rounding: 'dec1' },
  { field: 'weight', masterField: 'weight', type: 'num', rounding: 'int' },
];
export const DRUM_DIFF_FIELDS: DiffFieldSpec[] = [
  { field: 'description', masterField: 'description', type: 'text', derivedBy: (m) => String(m.description ?? '').trim() === legacyDrumLabel(m) },
  { field: 'drumType', masterField: 'drumType', type: 'text' },
  { field: 'flange', masterField: 'flange', type: 'num' },
  { field: 'barrel', masterField: 'barrel', type: 'num' },
  { field: 'innerWidth', masterField: 'innerWidth', type: 'num' },
  { field: 'outerWidth', masterField: 'outerWidth', type: 'num' },
  { field: 'usableWidth', masterField: 'usableWidth', type: 'num' },
  { field: 'capacity', masterField: 'capacity', type: 'num' },
  // Legacy importer sets MaxLoad from Capacity when the sheet gives none ("MaxLoad set from Capacity (TO rule)").
  { field: 'maxWeight', masterField: 'maxWeight', type: 'num', derivedBy: (m) => m.maxWeight !== null && m.maxWeight !== undefined && Number(m.maxWeight) === Number(m.capacity) },
  { field: 'emptyDrumNetWeightKg', masterField: 'emptyDrumNetWeightKg', type: 'num' },
];
const NUMERIC_TOLERANCE = 0.005;
const numEq = (a: number, b: number) => Math.abs(a - b) < NUMERIC_TOLERANCE;
const normText = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();
const collapse = (v: string) => v.replace(/\s+/g, ' ').trim();

/** Compare staged (normalized) values with one master record. Source-empty fields are not compared. */
export function differences(
  n: Record<string, unknown>,
  master: Record<string, unknown>,
  fields: DiffFieldSpec[]
): FieldDifference[] {
  const out: FieldDifference[] = [];
  for (const spec of fields) {
    const sv = n[spec.field];
    if (sv === null || sv === undefined || sv === '') continue;
    const mv = master[spec.masterField] ?? null;
    if (spec.type === 'num') {
      const a = numOf(sv);
      if (a === null) continue;
      const b = mv === null || mv === '' ? null : Number(mv);
      if (b === null || !Number.isFinite(b)) {
        out.push({ field: spec.field, source: a, master: null, kind: 'MASTER_EMPTY' });
        continue;
      }
      if (numEq(a, b)) continue;
      if (spec.rounding === 'dec1' && numEq(Math.round(a * 10) / 10, b)) {
        out.push({ field: spec.field, source: a, master: b, kind: 'ROUNDING' });
      } else if (spec.rounding === 'int' && numEq(Math.round(a), b)) {
        out.push({ field: spec.field, source: a, master: b, kind: 'ROUNDING' });
      } else if (spec.derivedBy?.(master)) {
        out.push({ field: spec.field, source: a, master: b, kind: 'MASTER_DERIVED' });
      } else {
        out.push({ field: spec.field, source: a, master: b, kind: 'VALUE' });
      }
    } else {
      const a = collapse(String(sv));
      if (a === '') continue;
      const b = mv === null ? null : collapse(String(mv));
      if (b === null || b === '') {
        out.push({ field: spec.field, source: a, master: null, kind: 'MASTER_EMPTY' });
      } else if (a === String(mv).trim()) {
        continue;
      } else if (normText(a) === normText(b)) {
        out.push({ field: spec.field, source: a, master: String(mv).trim(), kind: 'COSMETIC' });
      } else if (spec.derivedBy?.(master)) {
        out.push({ field: spec.field, source: a, master: String(mv).trim(), kind: 'MASTER_DERIVED' });
      } else {
        out.push({ field: spec.field, source: a, master: String(mv).trim(), kind: 'VALUE' });
      }
    }
  }
  return out;
}

/** hasDifferences = at least one real (VALUE) difference. */
export const hasValueDifference = (diffs: FieldDifference[]): boolean => diffs.some((d) => d.kind === 'VALUE');

function simpleHold(row: SourceRowLite): string | null {
  if (row.status === 'ERROR') return HELD.ROW_ERROR;
  if (row.status === 'DUPLICATE') return HELD.DUPLICATE;
  if (row.status === 'SKIPPED') return HELD.ROW_ERROR;
  return null;
}

// ---------------------------------------------------------------------------------------------
// loading

async function loadSheetMaps(batchId: string) {
  const prisma = getPrisma()!;
  const sheets = await prisma.importSourceSheet.findMany({
    where: { batchId, action: 'IMPORT' },
    include: { file: { select: { fileName: true } } },
  });
  // D7 defense in depth: a raw-source sheet (All Materials / Customer Groups) is never read as
  // cable/drum/BOM rows, even if its action or selectedDataType was set to something promotable.
  const sheetInfo = new Map<string, SheetInfo>();
  const sheetIdsByType = new Map<string, string[]>();
  for (const s of sheets) {
    if (isRawSourceType(s.detectedDataType)) continue;
    sheetInfo.set(s.id, { sheetName: s.sheetName, fileName: s.file.fileName });
    const dt = s.selectedDataType || s.detectedDataType;
    if (!dt) continue;
    const list = sheetIdsByType.get(dt) ?? [];
    list.push(s.id);
    sheetIdsByType.set(dt, list);
  }
  return { sheetInfo, sheetIdsByType };
}

async function loadMasters() {
  const prisma = getPrisma()!;
  const [cableRows, drumRows] = await Promise.all([
    prisma.cableMaster.findMany({ select: { materialNumber: true, description: true, diameter: true, weight: true } }),
    prisma.drumMaster.findMany({
      select: {
        drumCode: true, description: true, drumType: true, flange: true, barrel: true, innerWidth: true,
        outerWidth: true, usableWidth: true, capacity: true, maxWeight: true, emptyDrumNetWeightKg: true,
      },
    }),
  ]);
  const cables = new Map<string, CableMasterLite>();
  for (const c of cableRows) {
    cables.set(c.materialNumber, { description: c.description, diameter: Number(c.diameter), weight: Number(c.weight) });
  }
  const drums = new Map<string, DrumMasterLite>();
  for (const d of drumRows) {
    drums.set(d.drumCode, {
      description: d.description, drumType: d.drumType,
      flange: d.flange === null ? null : Number(d.flange),
      barrel: d.barrel === null ? null : Number(d.barrel),
      innerWidth: d.innerWidth === null ? null : Number(d.innerWidth),
      outerWidth: d.outerWidth === null ? null : Number(d.outerWidth),
      usableWidth: d.usableWidth === null ? null : Number(d.usableWidth),
      capacity: d.capacity === null ? null : Number(d.capacity),
      maxWeight: d.maxWeight === null ? null : Number(d.maxWeight),
      emptyDrumNetWeightKg: d.emptyDrumNetWeightKg === null ? null : Number(d.emptyDrumNetWeightKg),
    });
  }
  return { cables, drums };
}

const num = (v: unknown): string => (v === null || v === undefined ? '' : String(Number(v)));

/**
 * sha256 over the master content the planner reads: CableMaster (materialNumber, description,
 * diameter, weight), DrumMaster (drumCode + every compared dimension field) and RawMaterial codes,
 * each sorted by key. Row counts alone cannot see an edited or swapped master row; this can.
 */
export async function computeMasterContentHash(): Promise<string> {
  const prisma = getPrisma()!;
  const [cables, drums, raws] = await Promise.all([
    prisma.cableMaster.findMany({ select: { materialNumber: true, description: true, diameter: true, weight: true }, orderBy: { materialNumber: 'asc' } }),
    prisma.drumMaster.findMany({
      select: {
        drumCode: true, description: true, drumType: true, flange: true, barrel: true, innerWidth: true,
        outerWidth: true, usableWidth: true, capacity: true, maxWeight: true, emptyDrumNetWeightKg: true,
      },
      orderBy: { drumCode: 'asc' },
    }),
    prisma.rawMaterial.findMany({ select: { code: true }, orderBy: { code: 'asc' } }),
  ]);
  const h = crypto.createHash('sha256');
  // Byte-order sort in JS: the DB collation must not influence the digest.
  const byKey = <T,>(rows: T[], key: (r: T) => string) => [...rows].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  for (const c of byKey(cables, (r) => r.materialNumber)) h.update(`C|${c.materialNumber}|${c.description ?? ''}|${num(c.diameter)}|${num(c.weight)}\n`);
  for (const d of byKey(drums, (r) => r.drumCode)) {
    h.update(`D|${d.drumCode}|${d.description ?? ''}|${d.drumType ?? ''}|${num(d.flange)}|${num(d.barrel)}|${num(d.innerWidth)}|${num(d.outerWidth)}|${num(d.usableWidth)}|${num(d.capacity)}|${num(d.maxWeight)}|${num(d.emptyDrumNetWeightKg)}\n`);
  }
  for (const r of byKey(raws, (x) => x.code)) h.update(`R|${r.code}\n`);
  return h.digest('hex');
}

export async function currentMasterSnapshot(): Promise<MasterSnapshotNow> {
  const prisma = getPrisma()!;
  const [db] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  const [cableMasterCount, drumMasterCount, rawMaterialCount, contentHash] = await Promise.all([
    prisma.cableMaster.count(),
    prisma.drumMaster.count(),
    prisma.rawMaterial.count(),
    computeMasterContentHash(),
  ]);
  return { databaseName: db.db, cableMasterCount, drumMasterCount, rawMaterialCount, contentHash, capturedAt: new Date().toISOString() };
}

/**
 * Refuses (CONFLICT DRY_RUN_STALE_MASTERS) unless the masters are byte-for-byte what the dry run
 * planned against. A dry run without a stored contentHash (older format) is treated as stale.
 */
export async function assertMastersMatchDryRun(dryRun: { masterSnapshot?: { contentHash?: string } } | undefined): Promise<MasterSnapshotNow> {
  const now = await currentMasterSnapshot();
  if (!dryRun?.masterSnapshot?.contentHash || dryRun.masterSnapshot.contentHash !== now.contentHash) {
    throw issue(
      'CONFLICT',
      'The cable/drum/raw-material masters changed after this batch was dry-run. Re-run the dry run, re-submit the batch and obtain a new approval.',
      { code: 'DRY_RUN_STALE_MASTERS' }
    );
  }
  return now;
}

interface GroupFlagRow {
  m: string | null;
  v: string;
  has_error: boolean;
  has_dup: boolean;
  has_neg: boolean;
}

async function loadGroupFlags(sheetIds: string[], mField: string, vField: string): Promise<Map<string, GroupFlagRow>> {
  const out = new Map<string, GroupFlagRow>();
  if (sheetIds.length === 0) return out;
  const prisma = getPrisma()!;
  const rows = await prisma.$queryRaw<GroupFlagRow[]>(Prisma.sql`
    SELECT r."normalizedJson"->>${mField} AS m,
           COALESCE(NULLIF(r."normalizedJson"->>${vField}, ''), '0') AS v,
           bool_or(r.status IN ('ERROR', 'SKIPPED')) AS has_error,
           bool_or(r.status = 'DUPLICATE') AS has_dup,
           bool_or(r."issueCount" > 0 AND EXISTS (
             SELECT 1 FROM "ValidationIssue" vi WHERE vi."rowId" = r.id AND vi.code = 'NEGATIVE_VALUE'
           )) AS has_neg
    FROM "ImportSourceRow" r
    WHERE r."sheetId" IN (${Prisma.join(sheetIds)}) AND NULLIF(r."normalizedJson"->>${mField}, '') IS NOT NULL
    GROUP BY 1, 2`);
  for (const r of rows) out.set(`${r.m}|${r.v}`, r);
  return out;
}

/** Group states for one header/item pair (P5/P6). Header presence + any blocking row anywhere in the group. */
async function loadGroups(
  headerSheets: string[],
  itemSheets: string[],
  itemVariantField: string,
  prefix: 'BOM' | 'ROUTING'
): Promise<Map<string, GroupState>> {
  const headers = await loadGroupFlags(headerSheets, 'materialNumber', 'variant');
  const items = await loadGroupFlags(itemSheets, 'materialNumber', itemVariantField);
  const keys = new Set<string>([...headers.keys(), ...items.keys()]);
  const errorCode = prefix === 'BOM' ? HELD.BOM_ERROR : HELD.ROUTING_ERROR;
  const negCode = prefix === 'BOM' ? HELD.BOM_NEGATIVE : HELD.ROUTING_NEGATIVE;
  const groups = new Map<string, GroupState>();
  for (const key of keys) {
    const h = headers.get(key);
    const i = items.get(key);
    const hasError = Boolean(h?.has_error || i?.has_error);
    const hasDup = Boolean(h?.has_dup || i?.has_dup);
    const hasNeg = Boolean(h?.has_neg || i?.has_neg);
    groups.set(key, {
      hasHeader: Boolean(h),
      reason: hasError ? errorCode : hasDup ? HELD.DUPLICATE : hasNeg ? negCode : null,
    });
  }
  return groups;
}

// ---------------------------------------------------------------------------------------------
// per-entity planners

function sourceRef(env: PlanEnv, row: SourceRowLite) {
  const info = env.sheetInfo.get(row.sheetId);
  return { file: info?.fileName ?? null, sheet: info?.sheetName ?? null, rowNumber: row.rowNumber };
}

function planCable(env: PlanEnv, row: SourceRowLite): PlannedRow {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const materialNumber = str(row.n.materialNumber);
  if (!materialNumber) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const master = env.cables.get(materialNumber);
  if (!master) return { row, reason: HELD.NEW_CABLE, writes: [] };
  const diffs = differences(row.n, master as unknown as Record<string, unknown>, CABLE_DIFF_FIELDS);
  const writes: PlannedWrite[] = [
    {
      table: 'attr',
      key: `CableMaster|${materialNumber}`,
      data: {
        entityType: 'CableMaster',
        entityKey: materialNumber,
        importBatchId: env.batchId,
        sourceRowId: row.id,
        sourceSystem: 'C2',
        attributesJson: {
          source: sourceRef(env, row),
          sourceRowId: row.id.toString(),
          raw: row.raw,
          mapped: row.n,
          hasDifferences: hasValueDifference(diffs),
          differences: diffs,
          masterUntouched: true,
        },
      },
    },
  ];
  const putUp = str(row.n.putUp);
  if (putUp) {
    writes.push({
      table: 'cablePutUp',
      key: `${materialNumber}|${putUp}`,
      data: { importBatchId: env.batchId, sourceRowId: row.id, cableMaterialNumber: materialNumber, putUpCode: putUp },
    });
  }
  return { row, reason: null, writes, diffs };
}

function planDrum(env: PlanEnv, row: SourceRowLite): PlannedRow {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const drumCode = str(row.n.drumCode);
  if (!drumCode) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const master = env.drums.get(drumCode);
  if (!master) return { row, reason: HELD.NEW_DRUM, writes: [] };
  const diffs = differences(row.n, master, DRUM_DIFF_FIELDS);
  return {
    row,
    reason: null,
    diffs,
    writes: [
      {
        table: 'attr',
        key: `DrumMaster|${drumCode}`,
        data: {
          entityType: 'DrumMaster',
          entityKey: drumCode,
          importBatchId: env.batchId,
          sourceRowId: row.id,
          sourceSystem: 'C2',
          attributesJson: {
            source: sourceRef(env, row),
            sourceRowId: row.id.toString(),
            raw: row.raw,
            mapped: row.n,
            hasDifferences: hasValueDifference(diffs),
            differences: diffs,
            masterUntouched: true,
          },
        },
      },
    ],
  };
}

function planPutUpDrum(env: PlanEnv, row: SourceRowLite): PlannedRow {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const putUpCode = str(row.n.putUpCode);
  const drumCode = str(row.n.drumCode);
  if (!putUpCode || !drumCode) return { row, reason: HELD.ROW_ERROR, writes: [] };
  if (!env.drums.has(drumCode)) return { row, reason: HELD.DRUM_NOT_IN_MASTER, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: 'putUpDrum',
        key: row.id.toString(),
        data: {
          importBatchId: env.batchId, sourceRowId: row.id, putUpCode, drumCode,
          materialCount: intOf(row.n.materialCount), drumClass: str(row.n.drumClass), drumCategory: str(row.n.drumCategory),
          flangeDiameterMm: str(row.n.flangeDiameterMm), usableWidthMm: str(row.n.usableWidthMm), maxLoadKg: str(row.n.maxLoadKg),
        },
      },
    ],
  };
}

function planUsage(env: PlanEnv, row: SourceRowLite, resolved: Map<string, boolean>): PlannedRow {
  const hold = simpleHold(row);
  if (hold) return { row, reason: hold, writes: [] };
  const materialNumber = str(row.n.materialNumber);
  const drumCode = str(row.n.drumCode);
  if (!materialNumber || !drumCode) return { row, reason: HELD.ROW_ERROR, writes: [] };
  if (resolved.get(row.id.toString()) !== true) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (!env.drums.has(drumCode)) return { row, reason: HELD.DRUM_NOT_IN_MASTER, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: 'usage',
        key: row.id.toString(),
        data: {
          importBatchId: env.batchId, sourceRowId: row.id, materialNumber, drumCode,
          designation: str(row.n.designation), lcTypeName: str(row.n.lcTypeName), drumClass: str(row.n.drumClass),
          timesUsed: intOf(row.n.timesUsed), totalQuantity: str(row.n.totalQuantity), lastUsed: dateOf(row.n.lastUsed),
        },
      },
    ],
  };
}

function groupKey(n: Record<string, unknown>, variantField: string): string | null {
  const m = str(n.materialNumber);
  if (!m) return null;
  return `${m}|${str(n[variantField]) ?? '0'}`;
}

function planBomHeader(env: PlanEnv, row: SourceRowLite): PlannedRow {
  const key = groupKey(row.n, 'variant');
  if (!key) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.dbomGroups.get(key);
  if (!state) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (state.reason) return { row, reason: state.reason, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: 'designBom',
        key,
        data: {
          importBatchId: env.batchId, sourceRowId: row.id, materialNumber: str(row.n.materialNumber), sourceAltNo: str(row.n.sourceAltNo),
          variant: str(row.n.variant) ?? '0', designation: str(row.n.designation), type: str(row.n.type),
          status: mapRecordStatus(row.n.status, row.n.blocked).status, itemCount: intOf(row.n.itemCount),
          sourceCreated: dateOf(row.n.sourceCreated), sourceChanged: dateOf(row.n.sourceChanged),
        },
      },
    ],
  };
}

function planBomItem(env: PlanEnv, row: SourceRowLite, rawCodes: Set<string>): PlannedRow {
  const key = groupKey(row.n, 'variant');
  const position = str(row.n.position);
  if (!key || !position) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.dbomGroups.get(key);
  if (!state || !state.hasHeader) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (state.reason) return { row, reason: state.reason, writes: [] };
  const componentNo = str(row.n.componentNo);
  return {
    row,
    reason: null,
    writes: [
      {
        table: 'designBomItem',
        key: row.id.toString(),
        headerKey: key,
        data: {
          importBatchId: env.batchId, sourceRowId: row.id, position, componentNo,
          componentDesignation: str(row.n.componentDesignation), componentType: str(row.n.componentType),
          layerPart: str(row.n.layerPart), elementCount: str(row.n.elementCount), drumSpoolCount: str(row.n.drumSpoolCount),
          materialType: str(row.n.materialType),
          rawMaterialCode: componentNo && rawCodes.has(componentNo) ? componentNo : null,
        },
      },
    ],
  };
}

function planRoutingHeader(env: PlanEnv, row: SourceRowLite): PlannedRow {
  const key = groupKey(row.n, 'variant');
  if (!key) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.routingGroups.get(key);
  if (!state) return { row, reason: HELD.UNRESOLVED, writes: [] };
  if (state.reason) return { row, reason: state.reason, writes: [] };
  return {
    row,
    reason: null,
    writes: [
      {
        table: 'routing',
        key,
        data: {
          importBatchId: env.batchId, sourceRowId: row.id, materialNumber: str(row.n.materialNumber), sourceAltNo: str(row.n.sourceAltNo),
          variant: str(row.n.variant) ?? '0', preferred: boolOf(row.n.preferred),
          status: mapRecordStatus(row.n.status, row.n.blocked).status, lotSize: str(row.n.lotSize),
          operationCount: intOf(row.n.operationCount), sourceCreated: dateOf(row.n.sourceCreated), sourceChanged: dateOf(row.n.sourceChanged),
        },
      },
    ],
  };
}

function planMbomLine(env: PlanEnv, row: SourceRowLite, rawCodes: Set<string>): PlannedRow {
  const key = groupKey(row.n, 'routingVariant');
  const operationNo = str(row.n.operationNo);
  const item = str(row.n.item);
  const operationType = str(row.n.operationType);
  if (!key || !operationNo || !item || !operationType) return { row, reason: HELD.ROW_ERROR, writes: [] };
  const state = env.routingGroups.get(key);
  if (!state || !state.hasHeader) return { row, reason: HELD.UNRESOLVED, writes: [] };
  // Group reasons are computed per header+line group; MBOM lines carry their own negative-value code.
  if (state.reason) return { row, reason: state.reason === HELD.ROUTING_NEGATIVE ? HELD.MBOM_NEGATIVE : state.reason, writes: [] };
  const componentNo = str(row.n.componentNo);
  return {
    row,
    reason: null,
    writes: [
      {
        table: 'mbomLine',
        key: row.id.toString(),
        data: {
          importBatchId: env.batchId, sourceRowId: row.id, materialNumber: str(row.n.materialNumber),
          routingVariant: str(row.n.routingVariant) ?? '0', operationNo, machine: str(row.n.machine), operationType, item,
          componentNo, componentDesignation: str(row.n.componentDesignation), componentType: str(row.n.componentType),
          quantity: str(row.n.quantity), quantityInclScrap: str(row.n.quantityInclScrap), scrapPercent: str(row.n.scrapPercent),
          forQuantity: str(row.n.forQuantity),
          rawMaterialCode: componentNo && rawCodes.has(componentNo) ? componentNo : null,
        },
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// writes

type Db = Prisma.TransactionClient | NonNullable<ReturnType<typeof getPrisma>>;

async function existingKeys(db: Db, table: WriteTable, batchId: string, writes: PlannedWrite[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (writes.length === 0) return out;
  const rowIds = writes.map((w) => BigInt(String(w.data.sourceRowId)));
  switch (table) {
    case 'attr': {
      const keys = writes.map((w) => String(w.data.entityKey));
      const found = await db.masterSourceAttribute.findMany({
        where: { importBatchId: batchId, entityKey: { in: keys } },
        select: { entityType: true, entityKey: true },
      });
      for (const f of found) out.add(`${f.entityType}|${f.entityKey}`);
      break;
    }
    case 'cablePutUp': {
      const found = await db.cablePutUp.findMany({
        where: { importBatchId: batchId, cableMaterialNumber: { in: writes.map((w) => String(w.data.cableMaterialNumber)) } },
        select: { cableMaterialNumber: true, putUpCode: true },
      });
      for (const f of found) out.add(`${f.cableMaterialNumber}|${f.putUpCode}`);
      break;
    }
    case 'designBom': {
      const found = await db.designBom.findMany({
        where: { importBatchId: batchId, materialNumber: { in: writes.map((w) => String(w.data.materialNumber)) } },
        select: { materialNumber: true, variant: true },
      });
      for (const f of found) out.add(`${f.materialNumber}|${f.variant}`);
      break;
    }
    case 'routing': {
      const found = await db.routing.findMany({
        where: { importBatchId: batchId, materialNumber: { in: writes.map((w) => String(w.data.materialNumber)) } },
        select: { materialNumber: true, variant: true },
      });
      for (const f of found) out.add(`${f.materialNumber}|${f.variant}`);
      break;
    }
    case 'putUpDrum': {
      const found = await db.putUpDrum.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
    case 'usage': {
      const found = await db.materialDrumUsage.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
    case 'designBomItem': {
      const found = await db.designBomItem.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
    case 'mbomLine': {
      const found = await db.manufacturingBomLine.findMany({ where: { importBatchId: batchId, sourceRowId: { in: rowIds } }, select: { sourceRowId: true } });
      for (const f of found) out.add(String(f.sourceRowId));
      break;
    }
  }
  return out;
}

async function createRows(tx: Prisma.TransactionClient, table: WriteTable, batchId: string, writes: PlannedWrite[]): Promise<void> {
  if (writes.length === 0) return;
  const data = writes.map((w) => w.data);
  switch (table) {
    case 'attr':
      await tx.masterSourceAttribute.createMany({ data: data as never, skipDuplicates: true });
      break;
    case 'cablePutUp':
      await tx.cablePutUp.createMany({ data: data as never, skipDuplicates: true });
      break;
    case 'putUpDrum':
      await tx.putUpDrum.createMany({ data: data as never, skipDuplicates: true });
      break;
    case 'usage':
      await tx.materialDrumUsage.createMany({ data: data as never, skipDuplicates: true });
      break;
    case 'designBom':
      await tx.designBom.createMany({ data: data as never, skipDuplicates: true });
      break;
    case 'routing':
      await tx.routing.createMany({ data: data as never, skipDuplicates: true });
      break;
    case 'mbomLine':
      await tx.manufacturingBomLine.createMany({ data: data as never, skipDuplicates: true });
      break;
    case 'designBomItem': {
      const materials = [...new Set(writes.map((w) => (w.headerKey as string).split('|')[0]))];
      const headers = await tx.designBom.findMany({
        where: { importBatchId: batchId, materialNumber: { in: materials } },
        select: { id: true, materialNumber: true, variant: true },
      });
      const idByKey = new Map(headers.map((h) => [`${h.materialNumber}|${h.variant}`, h.id]));
      const rows = writes.map((w) => {
        const designBomId = idByKey.get(w.headerKey as string);
        if (!designBomId) throw new Error(`DesignBom header ${w.headerKey} is not written yet for item row ${String(w.data.sourceRowId)}.`);
        return { ...w.data, designBomId };
      });
      await tx.designBomItem.createMany({ data: rows as never, skipDuplicates: true });
      break;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// chunk processing

function pageSelect(sheetIds: string[], batchId: string, afterId: bigint, take: number) {
  return getPrisma()!.importSourceRow.findMany({
    where: { batchId, sheetId: { in: sheetIds }, id: { gt: afterId } },
    select: { id: true, sheetId: true, rowNumber: true, status: true, primaryKey: true, normalizedJson: true, rawJson: true },
    orderBy: { id: 'asc' },
    take,
  });
}

async function rawMaterialCodesFor(componentNos: string[]): Promise<Set<string>> {
  if (componentNos.length === 0) return new Set();
  const found = await getPrisma()!.rawMaterial.findMany({ where: { code: { in: [...new Set(componentNos)] } }, select: { code: true } });
  return new Set(found.map((r) => r.code));
}

async function usageRelationState(batchId: string, rowIds: bigint[]): Promise<Map<string, boolean>> {
  const found = await getPrisma()!.importRelation.findMany({
    where: { batchId, relationType: 'MATERIAL_DRUM_USAGE', sourceRowId: { in: rowIds } },
    select: { sourceRowId: true, resolved: true },
  });
  const out = new Map<string, boolean>();
  for (const f of found) if (f.sourceRowId !== null) out.set(f.sourceRowId.toString(), f.resolved);
  return out;
}

async function planChunk(env: PlanEnv, stage: PromotionStage, rows: SourceRowLite[]): Promise<PlannedRow[]> {
  switch (stage) {
    case 'c2_cable':
      return rows.map((r) => planCable(env, r));
    case 'c2_drum':
      return rows.map((r) => planDrum(env, r));
    case 'c2_putup_drum':
      return rows.map((r) => planPutUpDrum(env, r));
    case 'c2_drum_usage': {
      const resolved = await usageRelationState(env.batchId, rows.map((r) => r.id));
      return rows.map((r) => planUsage(env, r, resolved));
    }
    case 'c2_dbom':
      return rows.map((r) => planBomHeader(env, r));
    case 'c2_dbom_item': {
      const raw = await rawMaterialCodesFor(rows.map((r) => str(r.n.componentNo)).filter((x): x is string => x !== null));
      return rows.map((r) => planBomItem(env, r, raw));
    }
    case 'c2_routing':
      return rows.map((r) => planRoutingHeader(env, r));
    case 'c2_mbom': {
      const raw = await rawMaterialCodesFor(rows.map((r) => str(r.n.componentNo)).filter((x): x is string => x !== null));
      return rows.map((r) => planMbomLine(env, r, raw));
    }
    default:
      return [];
  }
}

const OUTCOME = {
  dry: { insert: 'PLAN_INSERT', unchanged: 'PLAN_UNCHANGED' },
  execute: { insert: 'PROMOTED', unchanged: 'UNCHANGED' },
} as const;

async function persistCheckpoint(tx: Prisma.TransactionClient, batchId: string, cp: Checkpoint) {
  await tx.$executeRaw`UPDATE "ImportBatch"
    SET "metricsJson" = jsonb_set(COALESCE("metricsJson", '{}'::jsonb), '{promotion}', ${JSON.stringify(cp)}::jsonb)
    WHERE id = ${batchId}`;
}

/** Plans (and, in execute mode, writes) one chunk. Returns nothing; counts are accumulated on `result`. */
async function processChunk(
  env: PlanEnv,
  stage: PromotionStage,
  rows: SourceRowLite[],
  result: PlanResult,
  cp: Checkpoint | null
): Promise<void> {
  const prisma = getPrisma()!;
  const planned = await planChunk(env, stage, rows);

  // Existence per table (reads the batch's own promotion rows; this is what makes re-runs idempotent).
  const byTable = new Map<WriteTable, PlannedWrite[]>();
  for (const p of planned) for (const w of p.writes) (byTable.get(w.table) ?? byTable.set(w.table, []).get(w.table)!).push(w);
  const existing = new Map<WriteTable, Set<string>>();
  for (const [table, writes] of byTable) existing.set(table, await existingKeys(prisma, table, env.batchId, writes));

  const entity = entityOf(result, stage);
  const outcomes = new Map<string, bigint[]>(); // `${outcome}\u0000${reason}` -> row ids
  const toCreate = new Map<WriteTable, PlannedWrite[]>();
  const seenNew = env.plannedKeys; // run-scoped (see PlanEnv.plannedKeys), not chunk-local
  for (const p of planned) {
    entity.rows += 1;
    if (p.diffs && !p.reason) {
      for (const d of p.diffs) {
        entity.differences ??= {};
        entity.differences[d.kind] = (entity.differences[d.kind] ?? 0) + 1;
      }
    }
    let outcome: string;
    let reason = '';
    if (p.reason) {
      outcome = 'HELD';
      reason = p.reason;
      entity.held[p.reason] = (entity.held[p.reason] ?? 0) + 1;
    } else {
      let created = false;
      for (const w of p.writes) {
        const tgt = targetOf(result, TARGET_LABEL[w.table]);
        const dedupe = `${w.table}\u0000${w.key}`;
        if (existing.get(w.table)!.has(w.key) || seenNew.has(dedupe)) {
          tgt.unchanged += 1;
        } else {
          tgt.toInsert += 1;
          created = true;
          seenNew.add(dedupe);
          (toCreate.get(w.table) ?? toCreate.set(w.table, []).get(w.table)!).push(w);
        }
      }
      if (created) {
        outcome = env.mode === 'dry' ? OUTCOME.dry.insert : OUTCOME.execute.insert;
        entity.toInsert += 1;
      } else {
        outcome = env.mode === 'dry' ? OUTCOME.dry.unchanged : OUTCOME.execute.unchanged;
        entity.unchanged += 1;
      }
    }
    const k = `${outcome}\u0000${reason}`;
    (outcomes.get(k) ?? outcomes.set(k, []).get(k)!).push(p.row.id);
  }

  const writeOutcomes = async (db: Db) => {
    for (const [k, ids] of outcomes) {
      const [outcome, reason] = k.split('\u0000');
      await db.importSourceRow.updateMany({
        where: { id: { in: ids } },
        data: {
          promotionOutcome: outcome,
          promotionReason: reason || null,
          ...(env.mode === 'execute' && (outcome === 'PROMOTED' || outcome === 'UNCHANGED') ? { committedAt: new Date() } : {}),
        },
      });
    }
  };

  if (env.mode === 'dry') {
    await writeOutcomes(prisma);
    return;
  }
  await prisma.$transaction(
    async (tx) => {
      // Parents before children inside the chunk are not needed: headers and items are separate stages.
      for (const [table, writes] of toCreate) await createRows(tx, table, env.batchId, writes);
      await writeOutcomes(tx);
      if (cp) await persistCheckpoint(tx, env.batchId, cp);
    },
    { timeout: 120_000, maxWait: 30_000 }
  );
}

// ---------------------------------------------------------------------------------------------
// SourceMaterial (P3): derived from the promoted staged rows so dry run and execute share one path.

interface SourceMaterialPlan {
  materialNumber: string;
}

async function listSourceMaterials(batchId: string, mode: PromotionMode): Promise<SourceMaterialPlan[]> {
  const prisma = getPrisma()!;
  const outcomes = mode === 'dry' ? [OUTCOME.dry.insert, OUTCOME.dry.unchanged] : [OUTCOME.execute.insert, OUTCOME.execute.unchanged];
  const rows = await prisma.$queryRaw<{ m: string }[]>(Prisma.sql`
    SELECT m FROM (
      SELECT r."normalizedJson"->>'materialNumber' AS m
      FROM "ImportSourceRow" r JOIN "ImportSourceSheet" s ON s.id = r."sheetId"
      WHERE r."batchId" = ${batchId} AND r."promotionOutcome" IN (${Prisma.join(outcomes)})
        AND s."selectedDataType" IN ('c2_cable','c2_drum_usage','c2_dbom','c2_dbom_item','c2_routing','c2_mbom')
      UNION
      SELECT r."normalizedJson"->>'componentNo' AS m
      FROM "ImportSourceRow" r JOIN "ImportSourceSheet" s ON s.id = r."sheetId"
      WHERE r."batchId" = ${batchId} AND r."promotionOutcome" IN (${Prisma.join(outcomes)})
        AND s."selectedDataType" IN ('c2_dbom_item','c2_mbom')
        AND NOT EXISTS (SELECT 1 FROM "RawMaterial" rm WHERE rm.code = r."normalizedJson"->>'componentNo')
    ) q WHERE m IS NOT NULL AND m <> '' ORDER BY m`);
  return rows.map((r) => ({ materialNumber: r.m }));
}

async function processSourceMaterials(
  env: PlanEnv,
  result: PlanResult,
  cp: Checkpoint | null,
  startAfterKey: string | undefined,
  progress: (processed: number, total: number) => Promise<void>,
  afterChunk?: PromotionCtx['afterChunk']
): Promise<void> {
  const prisma = getPrisma()!;
  const all = await listSourceMaterials(env.batchId, env.mode);
  const todo = startAfterKey ? all.filter((m) => m.materialNumber > startAfterKey) : all;
  const entity = entityOf(result, 'source_material');
  let chunkIndex = 0;
  for (let i = 0; i < todo.length; i += SOURCE_MATERIAL_CHUNK) {
    const slice = todo.slice(i, i + SOURCE_MATERIAL_CHUNK).map((m) => m.materialNumber);
    const [existingRows, cableRows] = await Promise.all([
      prisma.sourceMaterial.findMany({ where: { materialNumber: { in: slice } } }),
      prisma.cableMaster.findMany({ where: { materialNumber: { in: slice } }, select: { materialNumber: true } }),
    ]);
    const existing = new Map(existingRows.map((e) => [e.materialNumber, e]));
    const cableSet = new Set(cableRows.map((c) => c.materialNumber));
    const inserts: Prisma.SourceMaterialCreateManyInput[] = [];
    const updates: { materialNumber: string; before: { isCableMaster: boolean; kind: string }; after: { isCableMaster: boolean; kind: string } }[] = [];
    for (const m of slice) {
      entity.rows += 1;
      const isCable = cableSet.has(m);
      const e = existing.get(m);
      if (!e) {
        inserts.push({ materialNumber: m, kind: isCable ? 'CABLE' : 'UNKNOWN', firstSeenBatchId: env.batchId, isCableMaster: isCable });
        entity.toInsert += 1;
      } else if (e.isCableMaster !== isCable) {
        updates.push({
          materialNumber: m,
          before: { isCableMaster: e.isCableMaster, kind: e.kind },
          after: { isCableMaster: isCable, kind: isCable ? 'CABLE' : e.kind === 'CABLE' ? 'UNKNOWN' : e.kind },
        });
        entity.toUpdate += 1;
      } else {
        entity.unchanged += 1;
      }
    }
    const lastKey = slice[slice.length - 1];
    if (env.mode === 'execute') {
      const nextCp = cp ? { ...cp, current: { stage: 'source_material', lastKey } } : null;
      await prisma.$transaction(
        async (tx) => {
          if (inserts.length) await tx.sourceMaterial.createMany({ data: inserts, skipDuplicates: true });
          for (const u of updates) {
            await tx.sourceMaterial.update({ where: { materialNumber: u.materialNumber }, data: u.after });
            await tx.importRecordLink.createMany({
              data: [{
                batchId: env.batchId, entityType: 'SourceMaterial', entityId: u.materialNumber, sourceKey: u.materialNumber,
                operation: 'UPDATE', beforeJson: u.before, afterSha256: crypto.createHash('sha256').update(JSON.stringify(u.after)).digest('hex'),
              }],
              skipDuplicates: true,
            });
          }
          if (nextCp) await persistCheckpoint(tx, env.batchId, nextCp);
        },
        { timeout: 120_000, maxWait: 30_000 }
      );
      if (cp) cp.current = { stage: 'source_material', lastKey };
    }
    chunkIndex += 1;
    await progress(Math.min(i + SOURCE_MATERIAL_CHUNK, todo.length), todo.length);
    if (afterChunk) await afterChunk({ stage: 'source_material', chunkIndex, lastRowId: lastKey });
  }
}

// ---------------------------------------------------------------------------------------------
// driver

async function buildEnv(batchId: string, batchNumber: string, mode: PromotionMode): Promise<PlanEnv> {
  const { sheetInfo, sheetIdsByType } = await loadSheetMaps(batchId);
  const { cables, drums } = await loadMasters();
  const ids = (t: string) => sheetIdsByType.get(t) ?? [];
  const [dbomGroups, routingGroups] = await Promise.all([
    loadGroups(ids('c2_dbom'), ids('c2_dbom_item'), 'variant', 'BOM'),
    loadGroups(ids('c2_routing'), ids('c2_mbom'), 'routingVariant', 'ROUTING'),
  ]);
  return { batchId, batchNumber, mode, sheetInfo, sheetIdsByType, cables, drums, dbomGroups, routingGroups, plannedKeys: new Set<string>() };
}

async function countStageRows(env: PlanEnv): Promise<Record<string, number>> {
  const prisma = getPrisma()!;
  const out: Record<string, number> = {};
  for (const stage of PROMOTION_STAGES) {
    if (stage === 'source_material') continue;
    const ids = env.sheetIdsByType.get(stage) ?? [];
    out[stage] = ids.length ? await prisma.importSourceRow.count({ where: { batchId: env.batchId, sheetId: { in: ids } } }) : 0;
  }
  return out;
}

/**
 * Runs the planner over every promotable stage. In 'dry' mode nothing is written to promotion
 * tables. In 'execute' mode chunks are written transactionally with a checkpoint, resuming from
 * `resumeFrom` when given.
 */
export async function runPromotion(
  batchId: string,
  mode: PromotionMode,
  ctx: PromotionCtx = {},
  resumeFrom?: Checkpoint | null
): Promise<PlanResult> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId }, select: { batchNumber: true } });
  if (!batch) throw issue('NOT_FOUND', 'Import batch not found.');

  const chunkSize = ctx.chunkSize ?? PROMOTION_CHUNK_SIZE;
  const env = await buildEnv(batchId, batch.batchNumber, mode);
  const totals = await countStageRows(env);
  const grandTotal = Object.values(totals).reduce((a, b) => a + b, 0);

  const cp: Checkpoint | null =
    mode === 'execute'
      ? resumeFrom ?? { version: 1, startedAt: new Date().toISOString(), completed: [], current: null, result: emptyResult() }
      : null;
  const result: PlanResult = cp ? cp.result : emptyResult();

  if (!resumeFrom) {
    // Fresh run: clear any outcomes from an earlier dry run or abandoned attempt.
    await prisma.importSourceRow.updateMany({ where: { batchId, promotionOutcome: { not: null } }, data: { promotionOutcome: null, promotionReason: null } });
    if (cp) await prisma.$transaction((tx) => persistCheckpoint(tx, batchId, cp));
  }

  let processed = 0;
  for (const s of PROMOTION_STAGES) if (cp?.completed.includes(s) && s !== 'source_material') processed += totals[s] ?? 0;
  const report = async (stage: string) => {
    if (ctx.jobId && ctx.workerId) {
      await updateJobProgress(ctx.jobId, ctx.workerId, {
        stage: mode === 'dry' ? 'DRY_RUN' : `PROMOTING_${stage.toUpperCase()}`,
        percent: grandTotal ? Math.min(99, Math.round((processed / grandTotal) * 100)) : 99,
        processed,
        total: grandTotal,
      });
    }
  };

  for (const stage of PROMOTION_STAGES) {
    if (cp?.completed.includes(stage)) continue;
    if (stage === 'source_material') {
      await processSourceMaterials(env, result, cp, cp?.current?.stage === stage ? cp.current.lastKey : undefined, async () => report(stage), ctx.afterChunk);
    } else {
      const sheetIds = env.sheetIdsByType.get(stage) ?? [];
      let after = cp?.current?.stage === stage && cp.current.lastRowId ? BigInt(cp.current.lastRowId) : 0n;
      let chunkIndex = 0;
      if (sheetIds.length) {
        for (;;) {
          const page = await pageSelect(sheetIds, batchId, after, chunkSize);
          if (page.length === 0) break;
          const rows: SourceRowLite[] = page.map((r) => ({
            id: r.id, sheetId: r.sheetId, rowNumber: r.rowNumber, status: r.status, primaryKey: r.primaryKey,
            n: (r.normalizedJson as Record<string, unknown>) ?? {}, raw: (r.rawJson as Record<string, unknown>) ?? {},
          }));
          after = rows[rows.length - 1].id;
          if (cp) cp.current = { stage, lastRowId: after.toString() };
          await processChunk(env, stage, rows, result, cp);
          processed += rows.length;
          chunkIndex += 1;
          await report(stage);
          if (ctx.afterChunk) await ctx.afterChunk({ stage, chunkIndex, lastRowId: after.toString() });
          if (page.length < chunkSize) break;
        }
      }
      entityOf(result, stage); // make sure every stage appears, even with zero rows
    }
    if (cp) {
      cp.completed.push(stage);
      cp.current = null;
      await prisma.$transaction((tx) => persistCheckpoint(tx, batchId, cp));
    }
  }

  result.datasets = [
    ...new Set(
      PROMOTION_STAGES.flatMap((s) => {
        const ds = DATASET_OF_STAGE[s];
        const e = result.entities[s];
        return ds && e && (e.toInsert > 0 || e.unchanged > 0) ? [ds] : [];
      })
    ),
  ];
  return result;
}

export function summarizeHeld(result: PlanResult): Record<string, number> {
  const held: Record<string, number> = {};
  for (const e of Object.values(result.entities)) for (const [k, v] of Object.entries(e.held)) held[k] = (held[k] ?? 0) + v;
  return held;
}

export function totalsOf(result: PlanResult) {
  let toInsert = 0, toUpdate = 0, unchanged = 0, held = 0;
  for (const e of Object.values(result.entities)) {
    toInsert += e.toInsert;
    toUpdate += e.toUpdate;
    unchanged += e.unchanged;
    held += Object.values(e.held).reduce((a, b) => a + b, 0);
  }
  return { toInsert, toUpdate, unchanged, held };
}

export type { Checkpoint };
