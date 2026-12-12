// Import Center (generic import framework): cross-sheet relations.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 6.
//
// Builds the structural links the spec asks to preserve (cable -> put-up -> drum; cable -> DBOM
// -> DBOM items -> components; material -> routing -> MBOM -> operations -> machines ->
// components) from whatever was staged for this batch. A relation's target is looked up in this
// batch's own staged rows first, then in the existing masters -- never invented, never silently
// assumed. COMPONENT_RAW_MATERIAL only ever resolves on an exact RawMaterial.code match (D4).

import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';

export type RelationType =
  | 'CABLE_PUTUP'
  | 'PUTUP_DRUM'
  | 'CABLE_DRUM_USAGE'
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

async function* stagedNormalizedRows(batchId: string, selectedDataType: string): AsyncIterable<Record<string, unknown>> {
  const prisma = getPrisma()!;
  let cursor: bigint | undefined;
  for (;;) {
    const rows = await prisma.importSourceRow.findMany({
      where: { batchId, status: { not: 'DUPLICATE' }, sheet: { selectedDataType } },
      select: { id: true, normalizedJson: true },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (rows.length === 0) return;
    for (const row of rows) yield (row.normalizedJson as Record<string, unknown>) ?? {};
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
  const existingCables = await prisma.cableMaster.findMany({
    where: { materialNumber: { in: [...materialNumbers] } },
    select: { materialNumber: true },
  });
  const cableSet = new Set(existingCables.map((c) => c.materialNumber));
  for (const materialNumber of materialNumbers) {
    const isCableMaster = cableSet.has(materialNumber);
    await prisma.sourceMaterial.upsert({
      where: { materialNumber },
      create: { materialNumber, kind: isCableMaster ? 'CABLE' : 'UNKNOWN', firstSeenBatchId: batchId, isCableMaster },
      update: isCableMaster ? { isCableMaster: true, kind: 'CABLE' } : {},
    });
  }
}

export async function buildRelations(batchId: string): Promise<Record<RelationType, RelationCounts>> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');

  const drafts: RelationDraft[] = [];
  const materialNumbers = new Set<string>();
  const routingKeys = new Set<string>(); // materialNumber|variant

  for await (const row of stagedNormalizedRows(batchId, 'c2_cable')) {
    const materialNumber = str(row.materialNumber);
    const putUp = str(row.putUp);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && putUp) {
      drafts.push({ relationType: 'CABLE_PUTUP', fromType: 'CABLE', fromKey: materialNumber, toType: 'PUTUP', toKey: putUp, resolved: false });
    }
  }

  const stagedPutUpCodes = new Set<string>();
  for await (const row of stagedNormalizedRows(batchId, 'c2_putup_drum')) {
    const putUpCode = str(row.putUpCode);
    const drumCode = str(row.drumCode);
    if (putUpCode) stagedPutUpCodes.add(putUpCode);
    if (putUpCode && drumCode) {
      drafts.push({ relationType: 'PUTUP_DRUM', fromType: 'PUTUP', fromKey: putUpCode, toType: 'DRUM', toKey: drumCode, resolved: false });
    }
  }
  for (const draft of drafts) {
    if (draft.relationType === 'CABLE_PUTUP') draft.resolved = stagedPutUpCodes.has(draft.toKey);
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_drum_usage')) {
    const materialNumber = str(row.materialNumber);
    const drumCode = str(row.drumCode);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && drumCode) {
      drafts.push({ relationType: 'CABLE_DRUM_USAGE', fromType: 'CABLE', fromKey: materialNumber, toType: 'DRUM', toKey: drumCode, resolved: false });
    }
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_dbom')) {
    const materialNumber = str(row.materialNumber);
    const variant = str(row.variant) ?? '0';
    if (materialNumber) {
      materialNumbers.add(materialNumber);
      drafts.push({
        relationType: 'MATERIAL_DBOM',
        fromType: 'MATERIAL',
        fromKey: materialNumber,
        toType: 'DBOM',
        toKey: `${materialNumber}|${variant}`,
        resolved: true, // the DBOM row itself is the target; always structurally resolved.
      });
    }
  }

  const componentNosSeen = new Set<string>();
  for await (const row of stagedNormalizedRows(batchId, 'c2_dbom_item')) {
    const materialNumber = str(row.materialNumber);
    const variant = str(row.variant) ?? '0';
    const position = str(row.position);
    const componentNo = str(row.componentNo);
    if (materialNumber) materialNumbers.add(materialNumber);
    if (materialNumber && position) {
      drafts.push({
        relationType: 'DBOM_ITEM_COMPONENT',
        fromType: 'DBOM_ITEM',
        fromKey: `${materialNumber}|${variant}|${position}`,
        toType: 'COMPONENT',
        toKey: componentNo ?? '',
        resolved: Boolean(componentNo),
      });
    }
    if (componentNo) componentNosSeen.add(componentNo);
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_routing')) {
    const materialNumber = str(row.materialNumber);
    const variant = str(row.variant) ?? '0';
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
      });
    }
  }

  for await (const row of stagedNormalizedRows(batchId, 'c2_mbom')) {
    const materialNumber = str(row.materialNumber);
    const routingVariant = str(row.routingVariant) ?? '0';
    const operationNo = str(row.operationNo);
    const item = str(row.item);
    const componentNo = str(row.componentNo);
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
      });
      drafts.push({
        relationType: 'MBOM_COMPONENT',
        fromType: 'MBOM_LINE',
        fromKey: mbomKey,
        toType: 'COMPONENT',
        toKey: componentNo ?? '',
        resolved: Boolean(componentNo),
      });
    }
    if (componentNo) componentNosSeen.add(componentNo);
  }

  // Same-batch-first, then masters: PUTUP_DRUM/CABLE_DRUM_USAGE resolve against drums staged in
  // this same batch before checking DrumMaster.
  const stagedDrumCodes = new Set<string>();
  for await (const row of stagedNormalizedRows(batchId, 'c2_drum')) {
    const drumCode = str(row.drumCode);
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
  const existingRawMaterials =
    componentNosSeen.size > 0
      ? await prisma.rawMaterial.findMany({ where: { code: { in: [...componentNosSeen] } }, select: { code: true } })
      : [];
  const rawMaterialCodes = new Set(existingRawMaterials.map((r) => r.code));
  for (const componentNo of componentNosSeen) {
    drafts.push({
      relationType: 'COMPONENT_RAW_MATERIAL',
      fromType: 'COMPONENT',
      fromKey: componentNo,
      toType: 'RAW_MATERIAL',
      toKey: componentNo,
      resolved: rawMaterialCodes.has(componentNo),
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
      })),
    });
  }

  await upsertSourceMaterials(batchId, materialNumbers);

  const counts: Record<RelationType, RelationCounts> = {
    CABLE_PUTUP: { total: 0, resolved: 0 },
    PUTUP_DRUM: { total: 0, resolved: 0 },
    CABLE_DRUM_USAGE: { total: 0, resolved: 0 },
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
