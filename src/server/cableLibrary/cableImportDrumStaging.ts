/**
 * R13-14.6: the "Drums" and "Cable drums" sheets of an uploaded cable import, read and checked before anything is staged. A drum row the
 * Drum Master would refuse, or a cable drum row naming a cable or a drum that is nowhere, refuses the whole upload.
 */
import { Prisma } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';
import {
  IMPORT_CABLE_DRUMS_SHEET, IMPORT_CABLE_DRUM_COLUMNS, IMPORT_DRUMS_SHEET, IMPORT_DRUM_COLUMNS, classifyImportDrums, drumRowProblem,
  readImportCableDrumRows, readImportDrumRows, type ImportCableDrumRow,
} from '../../domain/cableLibrary/importDrumSheets';
import { compareImportDrum } from '../../domain/cableLibrary/importDrumReview';
import { hiddenRowNotes, mergedCellProblems } from '../../domain/cableLibrary/importSheetLayout';
import { approvedListsOf, drumMasterOf } from './cableImportDrumState';
import { masterNumbersOf } from './cableImportLive';
import type { CableImportWorkbook } from './cableImportWorkbook';

export function readDrumSheets(workbook: CableImportWorkbook) {
  const drums = readImportDrumRows(workbook.drums ?? []);
  const lists = readImportCableDrumRows(workbook.cableDrums ?? []);
  for (const [sheet, missing] of [[IMPORT_DRUMS_SHEET, drums.missingColumns], [IMPORT_CABLE_DRUMS_SHEET, lists.missingColumns]] as const) {
    if (missing.length) throw issue('VALIDATION_FAILED', `The "${sheet}" sheet is missing the column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`, { missingColumns: missing });
  }
  return {
    /** Whether the workbook holds either drum sheet at all. */
    present: workbook.drums !== null || workbook.cableDrums !== null,
    drumRows: drums.rows,
    listRows: lists.rows,
    problems: [
      ...(workbook.drums ? mergedCellProblems(workbook.drums, workbook.layout.drums.merges, IMPORT_DRUM_COLUMNS, IMPORT_DRUMS_SHEET) : []),
      ...(workbook.cableDrums ? mergedCellProblems(workbook.cableDrums, workbook.layout.cableDrums.merges, IMPORT_CABLE_DRUM_COLUMNS, IMPORT_CABLE_DRUMS_SHEET) : []),
      ...drums.problems,
      ...lists.problems,
    ],
    notes: [
      ...drums.notes,
      ...lists.notes,
      ...(workbook.drums ? hiddenRowNotes(workbook.drums, workbook.layout.drums.hiddenRows, IMPORT_DRUMS_SHEET) : []),
      ...(workbook.cableDrums ? hiddenRowNotes(workbook.cableDrums, workbook.layout.cableDrums.hiddenRows, IMPORT_CABLE_DRUMS_SHEET) : []),
    ],
  };
}

export type ReadDrumSheets = ReturnType<typeof readDrumSheets>;

/**
 * The staged rows to create with the batch, and what stops them. `fileMaterials` are the Material No. values of the cable sheet. A list is
 * staged under the cable's own number and the drum's own code, whatever case the file writes them in.
 */
export async function stagedDrumRows(db: Prisma.TransactionClient, read: ReadDrumSheets, fileMaterials: readonly string[]) {
  const problems: string[] = [];
  if (read.drumRows.length === 0 && read.listRows.length === 0) return { drums: [], lists: [], problems };
  const master = await drumMasterOf(db);
  const classified = classifyImportDrums(read.drumRows, master.records);
  problems.push(...classified.filter((c) => c.status === 'ERROR').map(drumRowProblem));
  const drums = read.drumRows.map((row, i) => {
    const current = master.get(row.drumCode);
    return {
      sheetRow: row.sheetRow,
      drumCode: current?.drumCode ?? row.drumCode,
      params: row.values as unknown as Prisma.InputJsonValue,
      existingDrum: current !== null,
      reviewAtUpload: (classified[i].status === 'ERROR' ? [] : compareImportDrum(row.values, current).fields) as unknown as Prisma.InputJsonValue,
    } satisfies Prisma.CableImportDrumRowCreateWithoutBatchInput;
  });

  const inMaster = await masterNumbersOf(db, [...new Set(read.listRows.map((r) => r.materialNumber))]);
  const inFile = new Map(fileMaterials.map((m) => [m.toUpperCase(), m]));
  const fileDrums = new Map(drums.map((d) => [d.drumCode.toUpperCase(), d.drumCode]));
  const known: ImportCableDrumRow[] = [];
  for (const row of read.listRows) {
    const where = `Sheet "${IMPORT_CABLE_DRUMS_SHEET}", row ${row.sheetRow}`;
    const materialNumber = inMaster.get(row.materialNumber.toUpperCase()) ?? inFile.get(row.materialNumber.toUpperCase());
    const drumCode = master.get(row.drumCode)?.drumCode ?? fileDrums.get(row.drumCode.toUpperCase());
    if (!materialNumber) problems.push(`${where}: Material No. ${row.materialNumber} is not on the cable sheet or in the Cable Master.`);
    if (!drumCode) problems.push(`${where}: Drum Code ${row.drumCode} is not on the "${IMPORT_DRUMS_SHEET}" sheet or in the Drum Master.`);
    if (materialNumber && drumCode) known.push({ ...row, materialNumber, drumCode });
  }
  const before = await approvedListsOf(db, [...inMaster.values()]);
  const lists = known.map(
    (row) =>
      ({
        sheetRow: row.sheetRow,
        materialNumber: row.materialNumber,
        drumCode: row.drumCode,
        lengthM: new Prisma.Decimal(row.lengthM),
        isDefault: row.isDefault,
        listAtUpload: (before.get(row.materialNumber.toUpperCase()) ?? []) as unknown as Prisma.InputJsonValue,
      }) satisfies Prisma.CableImportCableDrumRowCreateWithoutBatchInput
  );
  return { drums, lists, problems };
}
