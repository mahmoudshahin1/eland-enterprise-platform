/**
 * Builds docs/import-center/pending-decisions/Unmatched-Records.xlsx from the Task 8.5 JSON exports.
 * Read-only: reads JSON files, writes one xlsx. No database access.
 * Run: node node_modules/tsx/dist/cli.mjs scripts/c2/pending/buildUnmatchedWorkbook.ts
 */
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dataDir = path.join(root, 'docs/import-center/task-8.5-final/data');
const outFile = path.join(root, 'docs/import-center/pending-decisions/Unmatched-Records.xlsx');
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'));
const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

type Col = { header: string; width: number; get: (r: any) => string };
const wb = new ExcelJS.Workbook();
const counts: Record<string, number> = {};

function addSheet(name: string, cols: Col[], rows: any[]) {
  const ws = wb.addWorksheet(name);
  ws.columns = cols.map((c) => ({ header: c.header, width: c.width, style: { numFmt: '@' } }));
  for (const r of rows) ws.addRow(cols.map((c) => c.get(r)));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  counts[name] = rows.length;
}
const src = (f = 'sourceFile', sh = 'sourceSheet', rn = 'sourceRowNumber'): Col[] => [
  { header: 'Source File', width: 34, get: (r) => s(r[f]) },
  { header: 'Source Sheet', width: 24, get: (r) => s(r[sh]) },
  { header: 'Source Row', width: 11, get: (r) => s(r[rn]) },
];

const cables = load('cable_matching.json');
const missing = new Map<string, any>(load('cable_missing_codes.json').map((x: any) => [`${x.sourceRowNumber}`, x]));
const drums = load('drum_matching.json');
const drumAttrs = new Map<string, any>(load('drum_missing_attributes.json').map((x: any) => [`${x.sourceRowNumber}`, x]));
const usage = load('unresolved_cable_drum_usage.json');
const comps = load('unresolved_component_raw_material.json');
const neg = load('negative_values.json');

// Read Me placeholder first so it is the first sheet; filled after counts are known.
const readme = wb.addWorksheet('Read Me');

const cableBase: Col[] = [
  ...src(),
  { header: 'Material No.', width: 16, get: (r) => s(r.materialNo) },
  { header: 'C2 No.', width: 24, get: (r) => s(r.c2No) },
  { header: 'Designation', width: 60, get: (r) => s(r.designation) },
];

const newCables = cables.filter((r: any) => r.matchCategory === 'NEW');
addSheet('New Cables', [
  ...cableBase,
  { header: 'Kind', width: 10, get: (r) => s(missing.get(`${r.sourceRowNumber}`)?.raw?.Kind) },
  { header: 'Type', width: 10, get: (r) => s(missing.get(`${r.sourceRowNumber}`)?.raw?.Type) },
  { header: 'Family', width: 12, get: (r) => s(missing.get(`${r.sourceRowNumber}`)?.raw?.Family) },
  { header: 'Match Rule', width: 22, get: (r) => s(r.matchRule) },
  { header: 'itemCode (Technical Office to enter)', width: 30, get: () => '' },
  { header: 'customerCode (Technical Office to enter)', width: 30, get: () => '' },
  { header: 'Decision Ref', width: 12, get: () => 'DR-02 / DR-05' },
], newCables);

addSheet('Potential Cable Matches', [
  ...cableBase,
  { header: 'Candidate App Material No. (first)', width: 22, get: (r) => s(r.appMaterialNumber) },
  { header: 'Candidate itemCode (first, hint only)', width: 26, get: (r) => s(r.appItemCode) },
  { header: 'Candidate customerCode (first, hint only)', width: 26, get: (r) => s(r.appCustomerCode) },
  { header: 'Candidates Note', width: 50, get: (r) => s(r.notes) },
  { header: 'Confidence', width: 12, get: () => 'LOW' },
  { header: 'Decision Ref', width: 12, get: () => 'DR-02' },
], cables.filter((r: any) => r.matchCategory === 'POTENTIAL_MATCH'));

addSheet('Cables With Differences', [
  ...cableBase,
  { header: 'App Material No.', width: 16, get: (r) => s(r.appMaterialNumber) },
  { header: 'App itemCode', width: 20, get: (r) => s(r.appItemCode) },
  { header: 'App customerCode', width: 16, get: (r) => s(r.appCustomerCode) },
  { header: 'Differing Fields (app vs C2)', width: 60, get: (r) => (r.differingFields ?? []).join(' ; ') },
  { header: 'Decision Ref', width: 12, get: () => 'DR-04' },
], cables.filter((r: any) => r.matchCategory === 'EXISTING_NEEDS_UPDATE'));

const drumBase: Col[] = [
  ...src(),
  { header: 'Drum No.', width: 20, get: (r) => s(r.drumNo) },
  { header: 'Designation', width: 36, get: (r) => s(r.designation) },
  { header: 'Class', width: 14, get: (r) => s(r.class) },
  { header: 'Category', width: 14, get: (r) => s(r.category) },
];
const raw = (r: any, k: string) => s(drumAttrs.get(`${r.sourceRowNumber}`)?.rawRelatedC2Columns?.[k]);
addSheet('New Drums', [
  ...drumBase,
  { header: 'C2 Flange Diameter mm', width: 14, get: (r) => raw(r, 'Flange Diameter mm') },
  { header: 'C2 Core Diameter mm (observed = barrel)', width: 18, get: (r) => raw(r, 'Core Diameter mm') },
  { header: 'C2 Usable Width mm (observed = innerWidth)', width: 18, get: (r) => raw(r, 'Usable Width mm') },
  { header: 'C2 Total Width mm (observed = outerWidth)', width: 18, get: (r) => raw(r, 'Total Width mm') },
  { header: 'C2 Max Load kg (observed = capacity)', width: 18, get: (r) => raw(r, 'Max Load kg') },
  { header: 'Missing In App Master', width: 40, get: (r) => (drumAttrs.get(`${r.sourceRowNumber}`)?.missingFieldsAfterAppMaster ?? []).join(', ') },
  { header: 'Times Used (Drums Used per Cable)', width: 14, get: (r) => s(drumAttrs.get(`${r.sourceRowNumber}`)?.usage?.totalTimesUsed) },
  { header: 'In Put-up to Drums', width: 12, get: (r) => s(drumAttrs.get(`${r.sourceRowNumber}`)?.usage?.inPutUpToDrums) },
  { header: 'Decision Ref', width: 12, get: () => 'DR-07 / DR-08' },
], drums.filter((r: any) => r.matchCategory === 'NEW'));

addSheet('App Drum Not In C2', [
  { header: 'Source File', width: 34, get: () => 'application DrumMaster (energya_quotation)' },
  { header: 'Source Sheet', width: 24, get: () => 'DrumMaster' },
  { header: 'Source Row', width: 11, get: () => '' },
  { header: 'App Drum Code', width: 18, get: (r) => s(r.appDrumCode) },
  { header: 'App Description', width: 44, get: (r) => s(r.appDescription) },
  { header: 'Note (inference)', width: 90, get: (r) => s(r.notes) },
  { header: 'Decision Ref', width: 12, get: () => 'DR-09' },
], drums.filter((r: any) => r.matchCategory === 'APP_ONLY_NOT_IN_C2_DRUMS_SHEET'));

addSheet('Unresolved Material-Drum Usage', [
  ...src(),
  { header: 'Material No.', width: 18, get: (r) => s(r.cableMaterialNo) },
  { header: 'Original Drum Value', width: 24, get: (r) => s(r.originalDrumValue) },
  { header: 'Drum Class', width: 12, get: (r) => s(r.drumClass) },
  { header: 'Category', width: 30, get: (r) => s(r.category) },
  { header: 'Reason', width: 60, get: (r) => s(r.reason) },
  { header: 'Similar Drum Keys (not matched)', width: 36, get: (r) => (r.similarDrumKeysNotMatched ?? []).map((x: any) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ; ') },
  { header: 'Times Used', width: 11, get: (r) => s(r.rawColumns?.['Times Used']) },
  { header: 'Last Used', width: 12, get: (r) => s(r.rawColumns?.['Last Used']) },
  { header: 'Relation Type (to be renamed MATERIAL_DRUM_USAGE)', width: 24, get: () => 'MATERIAL_DRUM_USAGE' },
  { header: 'Decision Ref', width: 12, get: () => 'DR-10' },
], usage);

addSheet('Components Not In RawMaterial', [
  ...src(),
  { header: 'Component No.', width: 20, get: (r) => s(r.componentNo) },
  { header: 'Description', width: 50, get: (r) => s(r.componentDescription) },
  { header: 'Component Types', width: 18, get: (r) => (r.componentTypes ?? []).join(', ') },
  { header: 'C2 Kind (All Materials)', width: 12, get: (r) => s(r.inAllMaterials?.kind) },
  { header: 'Proposed Category (inference)', width: 22, get: (r) => s(r.inAllMaterials?.proposedCategory) },
  { header: 'Outcome', width: 38, get: (r) => s(r.outcome) },
  { header: 'DBOM Item Lines', width: 12, get: (r) => s(r.dbomItemLines) },
  { header: 'MBOM Lines', width: 12, get: (r) => s(r.mbomLines) },
  { header: 'Parent Count', width: 12, get: (r) => s(r.parentCount) },
  { header: 'Blocks BOM?', width: 12, get: () => 'No (INFO)' },
  { header: 'Decision Ref', width: 14, get: (r) => (r.outcome === 'RAW_CANDIDATE_NOT_IN_APP_RAWMATERIAL' ? 'DR-13' : 'DR-12') },
], comps.filter((r: any) => !r.inAppRawMaterial?.exact));

addSheet('Negative Values', [
  ...src(),
  { header: 'Parent Material No.', width: 18, get: (r) => s(r.parentMaterialNo) },
  { header: 'Routing Variant', width: 10, get: (r) => s(r.routingVariant) },
  { header: 'Operation No.', width: 10, get: (r) => s(r.operationNo) },
  { header: 'Operation Type', width: 18, get: (r) => s(r.operationType) },
  { header: 'Component No.', width: 18, get: (r) => s(r.componentNo) },
  { header: 'Component Type', width: 14, get: (r) => s(r.componentType) },
  { header: 'Affected Column', width: 22, get: (r) => s(r.affectedColumnOriginalHeader) },
  { header: 'Original Value', width: 14, get: (r) => s(r.originalValue) },
  { header: 'Unit', width: 30, get: (r) => s(r.unitOfMeasurement) },
  { header: 'Issue Code', width: 16, get: (r) => s(r.issueCode) },
  { header: 'Row Has Other Issues', width: 12, get: (r) => s(r.rowHasOtherIssues) },
  { header: 'Decision Ref', width: 12, get: () => 'DR-16' },
], neg);

// Read Me
readme.columns = [{ width: 36 }, { width: 110 }];
const lines: [string, string][] = [
  ['Unmatched-Records.xlsx', 'Records that are NOT promoted automatically and wait for a business decision or data. Generated by scripts/c2/pending/buildUnmatchedWorkbook.ts from the Task 8.5 JSON exports. Read-only: no database was queried or changed.'],
  ['Confidential', 'Contains business data. Excluded from git (.gitignore). Do not circulate outside the departments named in Department-Questions.md.'],
  ['Column convention', 'Source File, Source Sheet and Source Row (Excel row, header = row 1) are always the first three columns. Codes are stored as text so leading zeros and long digit strings are preserved. Headers are frozen and filtered.'],
  ['Evidence tags', 'Match results are [VERIFIED_DB] (read-only match against the application DB energya_quotation). "observed = ..." column labels and "Proposed Category" are [INFERENCE], not rules.'],
  ['Applied defaults', 'Nothing on these sheets is written to CableMaster, DrumMaster or RawMaterial. Every row is held with a reason code until the decision in the Decision Ref column is answered (see Business-Decisions.md and Decision-Classification.md).'],
  ['', ''],
  ['Sheet', 'Rows / meaning'],
];
for (const [k, v] of Object.entries(counts)) lines.push([k, `${v.toLocaleString('en-US')} rows`]);
lines.push(
  ['', ''],
  ['New Cables', 'No master match by Material No. (13,482 rows: 13,459 distinct Material Nos, 21 blank keys, 2 repeats). itemCode and customerCode must be entered by Technical Office; two blank columns are provided for that.'],
  ['Potential Cable Matches', 'Matched by Designation only. LOW confidence: one description maps to several code pairs. Candidate codes are hints, never values.'],
  ['Cables With Differences', 'Exact Material No. match with a real weight and/or diameter difference (rounding-only cases excluded). Application master stays unchanged; C2 values are stored as flagged source attributes (DR-04).'],
  ['New Drums', 'No DrumMaster row. barrel, outerWidth, innerWidth, capacity are missing; C2 columns shown are observations only. Drum "Air Coils" has all dimensions 0.'],
  ['App Drum Not In C2', 'Application drum with no C2 Drums row (possible twin of EWD2900-8).'],
  ['Unresolved Material-Drum Usage', 'Usage rows whose drum value matches no Drums-sheet key. The sheet is a material-to-drum log (not cable-only).'],
  ['Components Not In RawMaterial', '3,693 distinct BOM components minus 74 exact RawMaterial matches. Informational; does not block BOM promotion.'],
  ['Negative Values', 'NEGATIVE_VALUE warnings (DBOM Items and MBOM). BOMs containing them are held (DR-16).'],
);
lines.forEach(([a, b], i) => {
  const row = readme.addRow([a, b]);
  row.alignment = { wrapText: true, vertical: 'top' };
  if (i === 0 || a === 'Sheet') row.font = { bold: true };
});
readme.getColumn(1).font = { bold: true };
readme.views = [{ state: 'frozen', ySplit: 1 }];
readme.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 2 } };

fs.mkdirSync(path.dirname(outFile), { recursive: true });
await wb.xlsx.writeFile(outFile);

// Verify by re-opening
const check = new ExcelJS.Workbook();
await check.xlsx.readFile(outFile);
for (const ws of check.worksheets) console.log(`${ws.name}: ${Math.max(0, ws.rowCount - 1)} data rows`);
