// Import Center (generic import framework): cross-sheet relations.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 6.
//
// Builds the structural links the spec asks to preserve (cable -> put-up -> drum; cable -> DBOM
// -> DBOM items -> components; material -> routing -> MBOM -> operations -> machines ->
// components) from whatever was staged for this batch. A relation's target is looked up in this
// batch's own staged rows first, then in the existing masters -- never invented, never silently
// assumed. COMPONENT_RAW_MATERIAL only ever resolves on an exact RawMaterial.code match (D4).

import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';

export type RelationType =
  | 'CABLE_PUTUP'
  | 'PUTUP_DRUM'
  | 'MATERIAL_DRUM_USAGE'
  | 'MATERIAL_DBOM'
  | 'DBOM_ITEM_COMPONENT'
  | 'MATERIAL_ROUTING'
  | 'ROUTING_MBOM'
  | 'MBOM_COMPONENT'
  | 'COMPONENT_RAW_MATERIAL';

export interface RelationCounts {
  total: number;
  resolved: number;
}

const PAGE_SIZE = 5000;

interface StagedRow {
  id: bigint;
  sheetId: string;
  rowNumber: number;
  n: Record<string, unknown>;
}

async function* stagedNormalizedRows(batchId: string, selectedDataType: string): AsyncIterable<StagedRow> {
  const prisma = getPrisma()!;
  let cursor: bigint | undefined;
  for (;;) {
    const rows = await prisma.importSourceRow.findMany({
      where: { batchId, status: { not: 'DUPLICATE' }, sheet: { selectedDataType } },
      select: { id: true, sheetId: true, rowNumber: true, normalizedJson: true },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (rows.length === 0) return;
    for (const row of rows) {
      yield { id: row.id, sheetId: row.sheetId, rowNumber: row.rowNumber, n: (row.normalizedJson as Record<string, unknown>) ?? {} };
    }
    cursor = rows[rows.length - 1].id;
    if (rows.length < PAGE_SIZE) return;
  }
}

function str(v: unknown): string | null {
  return v === null || v === undefined || v === '' ? null : String(v);
}

interface RelationDraft {
  relationType: RelationType;
  fromType: string;
  fromKey: string;
  toType: string;
  toKey: string;
  resolved: boolean;
  /** The ImportSourceRow that produced this relation (R-1 provenance); for aggregated relations, the first contributing row. */
  sourceRowId: bigint;
}

/**
 * Updates the SourceMaterial identity table (D8) for every distinct material number seen across
 * this batch's DBOM/Routing/MBOM/put-up/drum-usage sheets. isCableMaster is a plain boolean flag,
 * never a foreign key, kept in sync here -- a semi-finished material such as "1000" simply never
 * has it set, and nothing about promoting DBOM/Routing/MBOM rows (Task 9) requires a CableMaster
 * row to exist first.
 */
async function upsertSourceMaterials(batchId: string, materialNumbers: Set<string>): Promise<void> {
  if (materialNumbers.size === 0) return;
  const prisma = getPrisma()!;
  const all = [...materialNumbers];
  // Chunked bulk upserts (F3): one INSERT ... SELECT FROM unnest per chunk instead of one round trip
  // per material. Merge semantics are unchanged from the former per-row upsert:
  //   - a new materialNumber is inserted with kind CABLE/UNKNOWN, isCableMaster, and firstSeenBatchId
  //     = this batch (firstSeenBatchId is only ever set on insert);
  //   - an existing row is touched only when the material is now a CableMaster (isCableMaster = true,
  //     kind = 'CABLE'); a non-cable occurrence never changes an existing row.
  // Within a chunk materialNumbers are distinct (Set), so ON CONFLICT never sees a row twice.
  const CHUNK = 5000;
  for (let i = 0; i < all.length; i += CHUNK) {
    const slice = all.slice(i, i + CHUNK);
    const existingCables = await prisma.cableMaster.findMany({
      where: { materialNumber: { in: slice } },
      select: { materialNumber: true },
    });
    const cableSet = new Set(existingCables.map((c) => c.materialNumber));
    const flags = slice.map((m) => cableSet.has(m));
    await prisma.$executeRaw`
      INSERT INTO "SourceMaterial" ("materialNumber", "kind", "firstSeenBatchId", "isCableMaster", "createdAt", "updatedAt")
      SELECT t.mn, CASE WHEN t.cable THEN 'CABLE' ELSE 'UNKNOWN' END, ${batchId}, t.cable, now(), now()
      FROM unnest(${slice}::text[], ${flags}::boolean[]) AS t(mn, cable)
      ON CONFLICT ("materialNumber") DO UPDATE
        SET "isCableMaster" = true, "kind" = 'CABLE', "updatedAt" = now()
        WHERE EXCLUDED."isCableMaster"`;
  }
}

export const COMPONENT_NOT_IN_MASTER_CODE = 'COMPONENT_NOT_IN_RAW_MATERIAL_MASTER';

/**
 * D4, per row: every c2_dbom_item / c2_mbom row whose componentNo has no exact RawMaterial.code
 * match gets one INFO ValidationIssue. Rebuild-safe (the batch's existing issues with this code are
 * deleted first) and streamed in chunks so a ~350k-row batch never sits in memory. INFO never
 * changes a row's VALID/WARNING/ERROR status, and ImportSourceRow.issueCount is left untouched.
 */
async function writeComponentNotInMasterIssues(batchId: string, rawMaterialCodes: Set<string>): Promise<void> {
  const prisma = getPrisma()!;
  await prisma.validationIssue.deleteMany({ where: { batchId, code: COMPONENT_NOT_IN_MASTER_CODE } });
  let buffer: Prisma.ValidationIssueCreateManyInput[] = [];
  const flush = async () => {
    if (buffer.length === 0) return;
    await prisma.validationIssue.createMany({ data: buffer });
    buffer = [];
  };
  for (const dataType of ['c2_dbom_item', 'c2_mbom']) {
    for await (const row of stagedNormalizedRows(batchId, dataType)) {
      const componentNo = str(row.n.componentNo);
      if (!componentNo || rawMaterialCodes.has(componentNo)) continue;
      buffer.push({
        batchId,
        sheetId: row.sheetId,
        rowId: row.id,
        rowNumber: row.rowNumber,
        severity: 'INFO',
        code: COMPONENT_NOT_IN_MASTER_CODE,
        field: 'componentNo',
        value: componentNo,
        message: `Component "${componentNo}" has no exact match in the Raw Material master (RawMaterial.code).`,
      });
      if (buffer.length >= PAGE_SIZE) await flush();
    }
  }
  await flush();
}

export async function buildRelations(batchId: string): Promise<Record<RelationType, RelationCounts>> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');

  const drafts: RelationDraft[] = [];
  const materialNumbers = new Set<string>();
  const routingKeys = new Set<string>(); // materialNumber|variant

  for await (const row of stagedNormalizedRows(batchId, 'c2_cable')) {
    const materialNumber = str(row.n.materialNumber);
    const putUp = str(row.n.putUp);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && putUp) {
      drafts.push({ relationType: 'CABLE_PUTUP', fromType: 'CABLE', fromKey: materialNumber, toType: 'PUTUP', toKey: putUp, resolved: false, sourceRowId: row.id });
    }
  }

  const stagedPutUpCodes = new Set<string>();
  for await (const row of stagedNormalizedRows(batchId, 'c2_putup_drum')) {
    const putUpCode = str(row.n.putUpCode);
    const drumCode = str(row.n.drumCode);
    if (putUpCode) stagedPutUpCodes.add(putUpCode);
    if (putUpCode && drumCode) {
      drafts.push({ relationType: 'PUTUP_DRUM', fromType: 'PUTUP', fromKey: putUpCode, toType: 'DRUM', toKey: drumCode, resolved: false, sourceRowId: row.id });
    }
  }
  for (const draft of drafts) {
    if (draft.relationType === 'CABLE_PUTUP') draft.resolved = stagedPutUpCodes.has(draft.toKey);
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_drum_usage')) {
    const materialNumber = str(row.n.materialNumber);
    const drumCode = str(row.n.drumCode);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && drumCode) {
      drafts.push({ relationType: 'MATERIAL_DRUM_USAGE', fromType: 'MATERIAL', fromKey: materialNumber, toType: 'DRUM', toKey: drumCode, resolved: false, sourceRowId: row.id });
    }
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_dbom')) {
    const materialNumber = str(row.n.materialNumber);
    const variant = str(row.n.variant) ?? '0';
    if (materialNumber) {
      materialNumbers.add(materialNumber);
      drafts.push({
        relationType: 'MATERIAL_DBOM',
        fromType: 'MATERIAL',
        fromKey: materialNumber,
        toType: 'DBOM',
        toKey: `${materialNumber}|${variant}`,
        resolved: true, // the DBOM row itself is the target; always structurally resolved.
        sourceRowId: row.id,
      });
    }
  }

  // componentNo -> first (lowest id) contributing row; COMPONENT_RAW_MATERIAL aggregates per distinct component.
  const componentFirstRow = new Map<string, bigint>();
  for await (const row of stagedNormalizedRows(batchId, 'c2_dbom_item')) {
    const materialNumber = str(row.n.materialNumber);
    const variant = str(row.n.variant) ?? '0';
    const position = str(row.n.position);
    const componentNo = str(row.n.componentNo);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && position) {
      drafts.push({
        relationType: 'DBOM_ITEM_COMPONENT',
        fromType: 'DBOM_ITEM',
        fromKey: `${materialNumber}|${variant}|${position}`,
        toType: 'COMPONENT',
        toKey: componentNo ?? '',
        resolved: Boolean(componentNo),
        sourceRowId: row.id,
      });
    }
    if (componentNo && !componentFirstRow.has(componentNo)) componentFirstRow.set(componentNo, row.id);
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_routing')) {
    const materialNumber = str(row.n.materialNumber);
    const variant = str(row.n.variant) ?? '0';
    if (materialNumber) {
      materialNumbers.add(materialNumber);
      routingKeys.add(`${materialNumber}|${variant}`);
      drafts.push({
        relationType: 'MATERIAL_ROUTING',
        fromType: 'MATERIAL',
        fromKey: materialNumber,
        toType: 'ROUTING',
        toKey: `${materialNumber}|${variant}`,
        resolved: true,
        sourceRowId: row.id,
      });
    }
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_mbom')) {
    const materialNumber = str(row.n.materialNumber);
    const routingVariant = str(row.n.routingVariant) ?? '0';
    const operationNo = str(row.n.operationNo);
    const item = str(row.n.item);
    const componentNo = str(row.n.componentNo);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && operationNo && item) {
      const mbomKey = `${materialNumber}|${routingVariant}|${operationNo}|${item}`;
      drafts.push({
        relationType: 'ROUTING_MBOM',
        fromType: 'ROUTING',
        fromKey: `${materialNumber}|${routingVariant}`,
        toType: 'MBOM_LINE',
        toKey: mbomKey,
        resolved: routingKeys.has(`${materialNumber}|${routingVariant}`),
        sourceRowId: row.id,
      });
      drafts.push({
        relationType: 'MBOM_COMPONENT',
        fromType: 'MBOM_LINE',
        fromKey: mbomKey,
        toType: 'COMPONENT',
        toKey: componentNo ?? '',
        resolved: Boolean(componentNo),
        sourceRowId: row.id,
      });
    }
    if (componentNo && !componentFirstRow.has(componentNo)) componentFirstRow.set(componentNo, row.id);
  }

  // Same-batch-first, then masters: PUTUP_DRUM/MATERIAL_DRUM_USAGE resolve against drums staged in
  // this same batch before checking DrumMaster.
  const stagedDrumCodes = new Set<string>();
  for await (const row of stagedNormalizedRows(batchId, 'c2_drum')) {
    const drumCode = str(row.n.drumCode);
    if (drumCode) stagedDrumCodes.add(drumCode);
  }
  const drumCodesNeeded = [
    ...new Set(drafts.filter((d) => d.toType === 'DRUM').map((d) => d.toKey)),
  ].filter((code) => !stagedDrumCodes.has(code));
  const existingDrums =
    drumCodesNeeded.length > 0
      ? await prisma.drumMaster.findMany({ where: { drumCode: { in: drumCodesNeeded } }, select: { drumCode: true } })
      : [];
  const masterDrumCodes = new Set(existingDrums.map((d) => d.drumCode));
  for (const draft of drafts) {
    if (draft.toType === 'DRUM') draft.resolved = stagedDrumCodes.has(draft.toKey) || masterDrumCodes.has(draft.toKey);
  }

  // COMPONENT_RAW_MATERIAL: exact RawMaterial.code match only (D4). Added as its own relation
  // entries, separate from the structural DBOM_ITEM_COMPONENT / MBOM_COMPONENT links above.
  const componentCodes = [...componentFirstRow.keys()];
  const rawMaterialCodes = new Set<string>();
  for (let i = 0; i < componentCodes.length; i += PAGE_SIZE) {
    const found = await prisma.rawMaterial.findMany({
      where: { code: { in: componentCodes.slice(i, i + PAGE_SIZE) } },
      select: { code: true },
    });
    for (const r of found) rawMaterialCodes.add(r.code);
  }
  for (const [componentNo, firstRowId] of componentFirstRow) {
    drafts.push({
      relationType: 'COMPONENT_RAW_MATERIAL',
      fromType: 'COMPONENT',
      fromKey: componentNo,
      toType: 'RAW_MATERIAL',
      toKey: componentNo,
      resolved: rawMaterialCodes.has(componentNo),
      sourceRowId: firstRowId,
    });
  }

  await prisma.importRelation.deleteMany({ where: { batchId } });
  const CHUNK = 2000;
  for (let i = 0; i < drafts.length; i += CHUNK) {
    const chunk = drafts.slice(i, i + CHUNK);
    await prisma.importRelation.createMany({
      data: chunk.map((d) => ({
        batchId,
        relationType: d.relationType,
        fromType: d.fromType,
        fromKey: d.fromKey,
        toType: d.toType,
        toKey: d.toKey,
        resolved: d.resolved,
        sourceRowId: d.sourceRowId,
      })),
    });
  }

  await writeComponentNotInMasterIssues(batchId, rawMaterialCodes);

  await upsertSourceMaterials(batchId, materialNumbers);

  const counts: Record<RelationType, RelationCounts> = {
    CABLE_PUTUP: { total: 0, resolved: 0 },
    PUTUP_DRUM: { total: 0, resolved: 0 },
    MATERIAL_DRUM_USAGE: { total: 0, resolved: 0 },
    MATERIAL_DBOM: { total: 0, resolved: 0 },
    DBOM_ITEM_COMPONENT: { total: 0, resolved: 0 },
    MATERIAL_ROUTING: { total: 0, resolved: 0 },
    ROUTING_MBOM: { total: 0, resolved: 0 },
    MBOM_COMPONENT: { total: 0, resolved: 0 },
    COMPONENT_RAW_MATERIAL: { total: 0, resolved: 0 },
  };
  for (const d of drafts) {
    counts[d.relationType].total += 1;
    if (d.resolved) counts[d.relationType].resolved += 1;
  }
  return counts;
}
