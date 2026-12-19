import type { CableBomRawMaterial } from '../types';

/** createMany rows per round trip when a BOM batch is written. */
export const BOM_IMPORT_CHUNK_SIZE = 500;

/** The CableBomLine fields an import writes. */
export type BomImportLineData = {
  cableMaterialNumber: string;
  rawMaterialCode: string;
  itemCode: string | null;
  customerCode: string | null;
  consumption: number;
  uom: string;
  bomVersion: number;
  status: 'ACTIVE' | 'INACTIVE';
  sourceBatch: string;
};

/** What an import reads back of a stored line to link it to the batch. */
export type BomImportStoredLine = {
  id: string;
  cableMaterialNumber: string;
  rawMaterialCode: string;
  itemCode: string | null;
};

/** ImportRecordLink.sourceKey of a BOM line (unique per batch: the importer keeps one line per cable and raw material). */
export function bomLineSourceKey(line: { cableMaterialNumber: string; rawMaterialCode: string; itemCode?: string | null }): string {
  return `${line.cableMaterialNumber}|${line.rawMaterialCode}|${line.itemCode || ''}`;
}

export function bomImportLineData(line: CableBomRawMaterial, batchNumber: string): BomImportLineData {
  return {
    cableMaterialNumber: line.cableMaterialNumber,
    rawMaterialCode: line.rawMaterial,
    itemCode: line.itemCode || null,
    customerCode: line.customerCode || null,
    consumption: line.weight,
    uom: line.unitKm,
    bomVersion: 1,
    status: line.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    sourceBatch: batchNumber,
  };
}

/**
 * Writes a BOM batch in chunks, then links every line this batch created to it, once.
 * Lines that already exist are skipped by the store (they keep their own batch), so they get no link.
 * Linking inside the chunk loop re-linked the first chunk's lines on the second chunk (P2002 on ImportRecordLink).
 */
export async function writeImportedBomLines<T extends BomImportStoredLine>(args: {
  boms: CableBomRawMaterial[];
  batchNumber: string;
  chunkSize?: number;
  createChunk: (rows: BomImportLineData[]) => Promise<unknown>;
  readBatchLines: (batchNumber: string) => Promise<T[]>;
  linkLine: (line: T, sourceKey: string) => Promise<void>;
}): Promise<{ created: number }> {
  const chunkSize = args.chunkSize ?? BOM_IMPORT_CHUNK_SIZE;
  for (let i = 0; i < args.boms.length; i += chunkSize) {
    const chunk = args.boms.slice(i, i + chunkSize);
    await args.createChunk(chunk.map((line) => bomImportLineData(line, args.batchNumber)));
  }
  const created = await args.readBatchLines(args.batchNumber);
  for (const line of created) {
    await args.linkLine(line, bomLineSourceKey(line));
  }
  return { created: created.length };
}
