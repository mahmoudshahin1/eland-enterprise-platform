/**
 * The cable import from the files C2 makes: many BOM files at once (one or more cables each), or TDS PDFs alone for cables that are already
 * in the Cable Master. Both become an ordinary import (stageCableImport), so the review, the TDS files, the approval and the cable versions
 * are the ones of the template.
 *
 * A cable that could not be read surely is left out and named with the reason; it never stops the others.
 */
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { ImportFileSecurityError } from '../../domain/importFileSecurity';
import { readUploadedWorkbook, type PlacesLeft } from '../safeWorkbook';
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { IMPORT_BOM_COLUMNS, IMPORT_CABLES_SHEET, IMPORT_CABLE_COLUMNS, canUploadCableImport, type ImportCableColumn } from '../../domain/cableLibrary/cableImport';
import { readBomGrids, type ReadBomCable, type ReadBomLine } from '../../domain/cableLibrary/bomFileReader';
import { readCableParameters } from '../../domain/cableLibrary/cableParameters';
import { matchTdsFile } from '../../domain/cableLibrary/tdsFileMatch';
import type { ImportCell } from '../../domain/cableLibrary/importCells';
import { stageCableImport, uploadCableImport, type UploadedCableImport } from './cableImportService';
import { getAdminSetting } from '../platform/settingsRegistry';
import { masterNumbersInName } from './cableImportTdsService';
import type { CableImportWorkbook } from './cableImportWorkbook';

export const BOM_FILES_MAX = 1000;
export const TDS_NAMES_MAX = 2000;
const BOM_FILE_MAX_BYTES = 8 * 1024 * 1024;

export interface NotTakenCable {
  fileName: string;
  materialNumber: string | null;
  reasons: string[];
  /** Only its weight does not add up: a person may take it as it is (`acceptWeightOf`). */
  canAccept?: boolean;
}

export interface UploadedCableFiles extends UploadedCableImport {
  /** Cables and files left out, each with its reasons. */
  notTaken: NotTakenCable[];
  /** Codes nobody had loaded: they enter the raw materials with the approval, without a price. */
  newMaterials: string[];
}

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

const rolesOf = (actor: RequestActor): string[] => [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])];
function assertMayUpload(actor: RequestActor) {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer' || !canUploadCableImport(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only Technical Office engineers and managers upload a cable import.');
}

const cellOf = (value: string | number | null | undefined): ImportCell => (value === null || value === undefined || value === '' ? { value: null, text: '' } : { value, text: String(value), ...(typeof value === 'number' ? { general: true } : {}) });
const NO_LAYOUT = { merges: [], hiddenRows: [] };

function workbookOf(cables: Array<Partial<Record<ImportCableColumn, string | number | null>>>, bom: Array<[string, string, number, string]>): CableImportWorkbook {
  return {
    cables: [IMPORT_CABLE_COLUMNS.map(cellOf), ...cables.map((row) => IMPORT_CABLE_COLUMNS.map((c) => cellOf(row[c])))],
    bom: [IMPORT_BOM_COLUMNS.map(cellOf), ...bom.map((line) => [...line, ''].map(cellOf))],
    drums: null,
    cableDrums: null,
    layout: { cables: NO_LAYOUT, bom: NO_LAYOUT, drums: NO_LAYOUT, cableDrums: NO_LAYOUT },
    otherSheets: [],
    unreadableSheets: [],
  };
}

/** What the cable needs beyond a sure BOM to become a cable. */
export function missingFigures(cable: ReadBomCable, inMaster: boolean): string[] {
  if (inMaster) return [];
  return [
    ...(cable.description ? [] : ['The file gives no description.']),
    ...(cable.diameterMm ? [] : ['The file gives no diameter.']),
  ];
}

/** The design columns the description states ("Cu / XLPE / PVC 4x16 ..."). Only for a new cable; the approver sees them. */
function designOf(description: string): Partial<Record<ImportCableColumn, string>> {
  const p = readCableParameters(description) as Record<string, unknown>;
  const said = (key: string) => (p[key] === undefined || p[key] === null ? '' : String(p[key]));
  return {
    Voltage: said('voltage'), Conductor: said('conductor'), 'Size mm2': said('sizeMm2'), Cores: said('cores'), Insulation: said('insulation'), Screen: said('screen'), Armour: said('armour'),
    Sheath: said('sheath'), Standard: said('standard'),
  };
}

const signatureOf = (c: ReadBomCable) => JSON.stringify([c.weightKgKm, c.diameterMm, c.lines.map((l) => `${l.code.toUpperCase()}|${l.quantity}|${l.uom}`).sort()]);

export interface ReadCableFile {
  /** Every file the cable was found in. */
  fileNames: string[];
  cable: ReadBomCable;
  /** It stands in several files or sheets with different figures. */
  twice: boolean;
}

/** The raw material codes the system has, by upper case, as they are stored. */
export async function storedMaterialCodes(): Promise<Map<string, string>> {
  return new Map((await db().rawMaterial.findMany({ select: { code: true } })).map((m) => [m.code.toUpperCase(), m.code]));
}

/** Reads the Excel files C2 makes: each cable once, and the files that gave none with the reason. Nothing is written. */
export async function readCableFiles(files: unknown, storedCode: ReadonlyMap<string, string>): Promise<{ cables: ReadCableFile[]; notRead: NotTakenCable[]; hash: string; count: number; template: { fileName?: unknown; contentBase64?: unknown } | null }> {
  const left: PlacesLeft = { places: 5_000_000 };
  const sent = (Array.isArray(files) ? files : []) as Array<{ fileName?: unknown; contentBase64?: unknown }>;
  if (sent.length === 0) throw issue('VALIDATION_FAILED', 'Choose the Excel files.');
  if (sent.length > BOM_FILES_MAX) throw issue('VALIDATION_FAILED', `At most ${BOM_FILES_MAX} files are uploaded at once; ${sent.length} were sent.`);
  const known = new Set(storedCode.keys());
  const limits = {
    weightTolerance: (await getAdminSetting<number>('cables.bomWeightTolerancePercent')) / 100,
    m2Shortfall: (await getAdminSetting<number>('cables.m2WeightShortfallPercent')) / 100,
  };
  const notRead: NotTakenCable[] = [];
  const read: Array<{ fileName: string; cable: ReadBomCable }> = [];
  const hash = createHash('sha256');
  for (const file of sent) {
    const fileName = String(file.fileName ?? '').trim().slice(0, 200) || 'File without a name';
    const leaveOut = (reason: string) => notRead.push({ fileName, materialNumber: null, reasons: [reason] });
    if (!/\.(xlsx|xlsm|xls)$/i.test(fileName)) { leaveOut('It is not an Excel file.'); continue; }
    const bytes = Buffer.from(String(file.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (bytes.length === 0) { leaveOut('The file is empty.'); continue; }
    if (bytes.length > BOM_FILE_MAX_BYTES) { leaveOut('It is larger than 8 MB.'); continue; }
    hash.update(bytes);
    let workbook: XLSX.WorkBook;
    try {
      // Many files in one request: the server answers others between them, and all of them together have one limit.
      await new Promise((resolve) => setImmediate(resolve));
      workbook = readUploadedWorkbook(bytes, { type: 'buffer' }, undefined, left);
    } catch (err) {
      leaveOut(err instanceof ImportFileSecurityError ? err.message : 'It could not be read as an Excel workbook.');
      continue;
    }
    if (workbook.SheetNames.some((n) => n.trim().toLowerCase() === IMPORT_CABLES_SHEET.toLowerCase())) {
      if (sent.length === 1) return { cables: [], notRead: [], hash: '', count: 1, template: file };
      leaveOut('It is the import template. Upload the template on its own.');
      continue;
    }
    const grids = workbook.SheetNames.map((n) => XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[n], { header: 1, defval: null, raw: true }));
    const result = readBomGrids(grids, known, limits);
    // The reader takes any text for a table of one column: say that the file is no workbook, not that its BOM is empty.
    const isWorkbook = bytes.subarray(0, 2).toString('latin1') === 'PK' || bytes.subarray(0, 4).toString('hex') === 'd0cf11e0';
    if (result.cables.length === 0) leaveOut(isWorkbook ? result.notes.join(' ') || 'The file is empty.' : 'It could not be read as an Excel workbook.');
    for (const cable of result.cables) read.push({ fileName, cable });
  }
  // The same cable in two files: the same content is one cable; different content is for a person.
  const byNumber = new Map<string, Array<(typeof read)[number]>>();
  for (const item of read) byNumber.set(item.cable.materialNumber, [...(byNumber.get(item.cable.materialNumber) ?? []), item]);
  const cables = [...byNumber.values()].map((items): ReadCableFile => ({
    cable: items[0].cable, fileNames: [...new Set(items.map((i) => i.fileName))], twice: new Set(items.map((i) => signatureOf(i.cable))).size > 1,
  }));
  return { cables, notRead, hash: hash.digest('hex'), count: sent.length, template: null };
}

export const TWICE_REASON = 'It is in several files or sheets with different figures.';

export interface CableToStage {
  materialNumber: string;
  description: string | null;
  lines: readonly ReadBomLine[];
  weightKgKm: number | null;
  diameterMm: number | null;
  note?: string | null;
}

/** The tables, the new materials and the notes of these cables, for stageCableImport. Codes take the spelling the system has. */
export function sourceOfCables(cables: readonly CableToStage[], storedCode: ReadonlyMap<string, string>, inMaster: ReadonlySet<string>) {
  const newMaterials = new Map<string, string>();
  const spelling = new Map(storedCode);
  const bom = cables.flatMap((cable) => cable.lines.map((l): [string, string, number, string] => {
    const key = l.code.toUpperCase();
    if (!spelling.has(key)) spelling.set(key, l.code);
    const code = spelling.get(key)!;
    if (!storedCode.has(key) && !newMaterials.get(code)) newMaterials.set(code, l.description ?? '');
    return [cable.materialNumber, code, l.quantity, l.uom];
  }));
  const rows = cables.map((c) => ({
    ...(inMaster.has(c.materialNumber) ? {} : designOf(c.description!)),
    'Material No.': c.materialNumber,
    // An existing cable keeps its own text when the file gives none.
    Designation: c.description ?? c.materialNumber,
    'Outer Diameter mm': c.diameterMm,
    'Weight kg/km': c.weightKgKm,
  }));
  return {
    workbook: workbookOf(rows, bom),
    newMaterials,
    notes: [
      ...(newMaterials.size ? [`${newMaterials.size} new material${newMaterials.size === 1 ? '' : 's'}, added without a price when approved: ${[...newMaterials.keys()].join(', ')}.`] : []),
      ...cables.filter((c) => c.note).map((c) => `${c.materialNumber}: ${c.note}`),
    ],
  };
}

/**
 * `acceptWeightOf`: the cables a person takes although their kg do not add up to the written weight. Only those are then read from the files,
 * and the approver sees both figures.
 */
export async function uploadCableFiles(body: { files?: unknown; acceptWeightOf?: unknown }, actor: RequestActor): Promise<UploadedCableFiles> {
  assertMayUpload(actor);
  const accepted = Array.isArray(body.acceptWeightOf) ? new Set(body.acceptWeightOf.map(String)) : null;
  const storedCode = await storedMaterialCodes();
  const read = await readCableFiles(body.files, storedCode);
  if (read.template) return { ...(await uploadCableImport(read.template, actor)), notTaken: [], newMaterials: [] };
  const cables = read.cables.filter((c) => !accepted || accepted.has(c.cable.materialNumber));
  const notTaken = [...read.notRead];
  const inMaster = new Set((await db().cableMaster.findMany({ where: { materialNumber: { in: cables.map((c) => c.cable.materialNumber) } }, select: { materialNumber: true } })).map((c) => c.materialNumber));
  const taken: ReadBomCable[] = [];
  for (const { cable, fileNames, twice } of cables) {
    const missing = missingFigures(cable, inMaster.has(cable.materialNumber));
    const accept = !twice && missing.length === 0 && cable.onlyWeightDiffers;
    if (accept && accepted) {
      taken.push({ ...cable, note: `${cable.reasons.join(' ')} Taken by ${actor.name || 'the uploader'} as it is.` });
      continue;
    }
    const reasons = twice ? [TWICE_REASON] : [...cable.reasons, ...missing];
    if (reasons.length) notTaken.push({ fileName: fileNames.join(', '), materialNumber: cable.materialNumber, reasons, ...(accept ? { canAccept: true } : {}) });
    else taken.push(cable);
  }
  if (taken.length === 0) {
    const why = notTaken.slice(0, 5).map((n) => `${n.materialNumber ?? n.fileName}: ${n.reasons.join(' ')}`).join(' ');
    throw issue('VALIDATION_FAILED', `No cable could be taken from the files. ${why}${notTaken.length > 5 ? ` (and ${notTaken.length - 5} more)` : ''}`, { notTaken });
  }
  const source = sourceOfCables(taken, storedCode, inMaster);
  const names = Array.isArray(body.files) ? (body.files as Array<{ fileName?: unknown }>) : [];
  const staged = await stageCableImport({ fileName: read.count === 1 ? String(names[0].fileName).trim().slice(0, 200) : `${read.count} BOM files`, fileHash: read.hash, ...source }, actor);
  return { ...staged, notTaken, newMaterials: [...source.newMaterials.keys()] };
}

/**
 * TDS PDFs without a BOM file: an import with one row for each cable of the Cable Master their names give, changing nothing on it. The PDFs
 * are then added to it as to any import. Names that give no cable are answered with the reason, and nothing is staged when none does.
 */
export async function openTdsImport(body: { fileNames?: unknown }, actor: RequestActor): Promise<UploadedCableFiles> {
  assertMayUpload(actor);
  const names = (Array.isArray(body.fileNames) ? body.fileNames : []).map((n) => String(n ?? '').trim().slice(0, 300)).filter(Boolean);
  if (names.length === 0) throw issue('VALIDATION_FAILED', 'Choose the TDS files.');
  if (names.length > TDS_NAMES_MAX) throw issue('VALIDATION_FAILED', `At most ${TDS_NAMES_MAX} TDS files are uploaded at once; ${names.length} were sent.`);
  const prisma = db();
  const notTaken: NotTakenCable[] = [];
  const cables = new Set<string>();
  for (const fileName of names) {
    const candidates = await masterNumbersInName(prisma, fileName);
    const match = matchTdsFile(fileName, candidates.map((c) => ({ id: c.materialNumber, materialNumber: c.materialNumber, c2No: c.itemCode })), candidates);
    if (match.rowId) cables.add(match.rowId);
    else notTaken.push({ fileName, materialNumber: null, reasons: [candidates.length ? match.why! : 'No number of a cable of the Cable Master is in the file name.'] });
  }
  if (cables.size === 0) throw issue('VALIDATION_FAILED', `None of these files names a cable of the Cable Master. Upload the BOM files of new cables with their TDS. ${notTaken[0].fileName}: ${notTaken[0].reasons[0]}`, { notTaken });
  const found = await prisma.cableMaster.findMany({ where: { materialNumber: { in: [...cables] } }, select: { materialNumber: true, description: true }, orderBy: { materialNumber: 'asc' } });
  const staged = await stageCableImport(
    {
      fileName: `${names.length} TDS file${names.length === 1 ? '' : 's'}`,
      fileHash: createHash('sha256').update(JSON.stringify([...names].sort())).digest('hex'),
      workbook: { ...workbookOf(found.map((c) => ({ 'Material No.': c.materialNumber, Designation: c.description })), []), bom: null },
    },
    actor
  );
  return { ...staged, notTaken, newMaterials: [] };
}
