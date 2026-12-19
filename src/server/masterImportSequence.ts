/**
 * The official master import sequence behind `npm run import:masters` (scripts/importAllMasters.ts).
 * Order: Raw Materials → Cables → BOMs → Drums. Reads <rootDir>/data/source; never modifies the workbooks; invents no prices.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { commitKind, memoryImportStores, sheetToObjects, type ImportCommitResult } from '../services/importPipelineService';
import { applyCableMasterFamilyOverlay } from '../services/cableMasterFamilyOverlay';
import {
  backfillCableConstructionFromDescriptions,
  listCables,
  listDrums,
  listRawMaterials,
  masterDataReadiness,
  persistImportTransaction,
} from './masterDataRepository';
import { getPrisma } from './db';

export const MASTER_IMPORT_SOURCES = {
  rawMaterials: 'data/source/Raw Material List.xlsx',
  cableMaster: 'data/source/Energya Cable Master Data.xlsx',
  drums: 'data/source/Drum List.xlsx',
} as const;

/** A step whose rows have errors stops the sequence before anything of that step is written. */
export class MasterImportStepError extends Error {
  constructor(
    public readonly label: string,
    public readonly errorCount: number,
  ) {
    super(`${label} import has ${errorCount} row errors; nothing of this step was written and later steps did not run.`);
    this.name = 'MasterImportStepError';
  }
}

export type MasterImportSequenceResult = {
  rawMaterials: ImportCommitResult;
  cables: ImportCommitResult;
  boms: ImportCommitResult;
  drums: ImportCommitResult;
  readiness: Awaited<ReturnType<typeof masterDataReadiness>> & { drums: number };
};

function stepLine(label: string, result: ImportCommitResult) {
  const b = result.batch;
  return JSON.stringify({
    label,
    status: b.status,
    valid: b.successCount,
    errors: b.errorCount,
    warnings: b.warningCount,
    skipped: b.skippedCount,
    duplicates: result.duplicateObservations?.length ?? 0,
    sampleErrors: b.errors.slice(0, 5),
    sampleWarnings: b.warnings?.slice(0, 3),
  });
}

export async function runMasterImportSequence(
  options: { rootDir?: string; actor?: { id: string; name: string }; log?: (line: string) => void } = {},
): Promise<MasterImportSequenceResult> {
  const rootDir = options.rootDir ?? process.cwd();
  const actor = options.actor ?? { id: 'u-admin-1', name: 'master-data-import' };
  const log = options.log ?? ((line: string) => console.log(line));
  const load = (relative: string) => XLSX.read(fs.readFileSync(path.join(rootDir, relative)), { type: 'buffer' });
  const check = (label: string, result: ImportCommitResult) => {
    log(stepLine(label, result));
    if (result.batch.errorCount) throw new MasterImportStepError(label, result.batch.errorCount);
  };

  // 1. Raw Materials
  const rmWb = load(MASTER_IMPORT_SOURCES.rawMaterials);
  const rawMaterials = commitKind('raw_materials', sheetToObjects(rmWb), 'Raw Material List.xlsx', actor.name, {
    persist: false,
    stores: memoryImportStores(),
  });
  check('RAW_MATERIAL', rawMaterials);
  await persistImportTransaction({
    kind: 'raw_materials',
    batch: { ...rawMaterials.batch, status: 'COMMITTED', successCount: rawMaterials.rawMaterials?.length || 0 },
    rawMaterials: rawMaterials.rawMaterials,
    actor,
  });

  // 2. Cables
  const cableWb = load(MASTER_IMPORT_SOURCES.cableMaster);
  const cables = commitKind('cables', sheetToObjects(cableWb, 'Cable List'), 'Energya Cable Master Data.xlsx (Cable List)', actor.name, {
    persist: false,
    stores: memoryImportStores(),
  });
  check('CABLE', cables);
  await persistImportTransaction({
    kind: 'cables',
    batch: { ...cables.batch, status: 'COMMITTED', successCount: cables.cables?.length || 0 },
    cables: cables.cables,
    actor,
  });

  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is not set');
  const familyOverlay = await applyCableMasterFamilyOverlay(prisma, rootDir);
  log(JSON.stringify({ label: 'CABLE_FAMILY_OVERLAY', ...familyOverlay }));
  // Again after the overlay: the Cables Parameters rows give colour coding to their sibling cables.
  const construction = await backfillCableConstructionFromDescriptions({ actor });
  log(JSON.stringify({ label: 'CABLE_CONSTRUCTION_BACKFILL', updatedCables: construction.updatedCables, after: construction.after }));

  // 3. BOMs
  const pgCables = await listCables();
  const pgRms = await listRawMaterials();
  const boms = commitKind('boms', sheetToObjects(cableWb, 'Cable Materials'), 'Energya Cable Master Data.xlsx (Cable Materials)', actor.name, {
    persist: false,
    stores: memoryImportStores({ cables: pgCables, rawMaterials: pgRms }),
    enforceForeignKeys: true,
    sourceWorksheet: 'Cable Materials',
  });
  check('BOM', boms);
  await persistImportTransaction({
    kind: 'boms',
    batch: { ...boms.batch, status: 'COMMITTED', successCount: boms.boms?.length || 0 },
    boms: boms.boms,
    duplicateObservations: boms.duplicateObservations,
    actor,
  });

  // 4. Drums
  const drumWb = load(MASTER_IMPORT_SOURCES.drums);
  const drums = commitKind('drums', sheetToObjects(drumWb), 'Drum List.xlsx', actor.name, {
    persist: false,
    stores: memoryImportStores(),
  });
  check('DRUM', drums);
  await persistImportTransaction({
    kind: 'drums',
    batch: { ...drums.batch, status: 'COMMITTED', successCount: drums.drums?.length || 0 },
    drums: drums.drums,
    actor,
  });

  const readiness = { ...(await masterDataReadiness()), drums: (await listDrums()).length };
  log(`READINESS ${JSON.stringify(readiness, null, 2)}`);
  return { rawMaterials, cables, boms, drums, readiness };
}
