/**
 * Task 8.5 review workbook builder. Read-only: reads the JSON exports in
 * docs/import-center/task-8.5-final/data and the final review markdown, writes one xlsx.
 * Run: node node_modules/tsx/dist/cli.mjs scripts/c2/review85/buildWorkbook.ts
 */
import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';

const ROOT = process.cwd();
const DIR = path.join(ROOT, 'docs', 'import-center', 'task-8.5-final');
const DATA = path.join(DIR, 'data');
const OUT = path.join(DIR, 'Task-8.5-Review-Workbook.xlsx');
const load = (f: string): any => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

type Col = { header: string; get: (r: any) => any; width?: number; text?: boolean; highlight?: boolean };

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
const WARN_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };

const toText = (v: any): string => {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x))).join('; ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

const wb = new ExcelJS.Workbook();
wb.creator = 'Task 8.5 review';
wb.created = new Date();
const counts: Record<string, number> = {};

function styleHeader(ws: ExcelJS.Worksheet, row: number, ncols: number) {
  const r = ws.getRow(row);
  for (let c = 1; c <= ncols; c++) {
    const cell = r.getCell(c);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = HEADER_FILL;
    cell.alignment = { vertical: 'middle', wrapText: true };
  }
}

function addTableSheet(name: string, cols: Col[], records: any[], opts: { widthSample?: number } = {}) {
  const ws = wb.addWorksheet(name);
  ws.addRow(cols.map((c) => c.header));
  styleHeader(ws, 1, cols.length);
  const widths = cols.map((c) => Math.min(60, Math.max(10, c.width ?? c.header.length + 2)));
  const sample = opts.widthSample ?? 300;
  records.forEach((rec, i) => {
    const vals = cols.map((c) => {
      const v = c.get(rec);
      return typeof v === 'number' && !c.text ? v : toText(v);
    });
    const row = ws.addRow(vals);
    cols.forEach((c, ci) => {
      const cell = row.getCell(ci + 1);
      if (typeof vals[ci] === 'string') cell.numFmt = '@';
      if (c.highlight) cell.fill = WARN_FILL;
      if (i < sample && c.width === undefined) widths[ci] = Math.min(60, Math.max(widths[ci], String(vals[ci]).length + 2));
    });
  });
  cols.forEach((_, i) => (ws.getColumn(i + 1).width = widths[i]));
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  counts[name] = records.length;
  return ws;
}

/** Union of keys in first-seen order, optionally with a preferred order first. */
function unionKeys(records: any[], get: (r: any) => any, preferred: string[] = []): string[] {
  const seen = new Set<string>(preferred);
  const out = [...preferred];
  for (const r of records) {
    const o = get(r);
    if (!o) continue;
    for (const k of Object.keys(o)) if (!seen.has(k)) { seen.add(k); out.push(k); }
  }
  return out;
}
const srcCols = (keys: string[], get: (r: any) => any, prefix = 'Src: '): Col[] =>
  keys.map((k) => ({ header: prefix + k, get: (r) => (get(r) ?? {})[k], text: true }));

const trace = (f = 'sourceFile', s = 'sourceSheet', n = 'sourceRowNumber'): Col[] => [
  { header: 'Source File', get: (r) => r[f], width: 34 },
  { header: 'Source Sheet', get: (r) => r[s], width: 22 },
  { header: 'Source Row', get: (r) => r[n] },
];

function parseMdTable(md: string, headingStart: string): string[][] {
  const lines = md.split(/\r?\n/);
  const i = lines.findIndex((l) => l.startsWith(headingStart));
  if (i < 0) throw new Error('heading not found: ' + headingStart);
  const rows: string[][] = [];
  let started = false;
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j];
    if (l.startsWith('|')) {
      started = true;
      const cells = l.split('|').slice(1, -1).map((c) => c.trim());
      if (cells.every((c) => /^-+$/.test(c))) continue;
      rows.push(cells);
    } else if (started) break;
  }
  return rows;
}

async function main() {
  const generated = new Date().toISOString().slice(0, 10);

  // ---------- 0 Read Me ----------
  const rm = wb.addWorksheet('Read Me');
  const readme: (string | null)[][] = [
    ['Task 8.5 Review Workbook: Eland C2 Import Center'],
    [],
    ['Purpose', 'Record-level evidence behind Task-8.5-Final-Review.md. Read-only analysis: nothing was written to any database, no source file was changed, nothing was promoted. Task 9 has NOT started.'],
    ['Generated', generated],
    ['Contains business data', 'Keep local. This file and the data folder are excluded from git.'],
    [],
    ['Evidence tag', 'Meaning'],
    ['[VERIFIED_DB]', 'Result of a read-only query on a database'],
    ['[VERIFIED_SOURCE]', 'Read directly from an xlsx or repository file'],
    ['[INFERENCE]', 'Our reading of the evidence; not a fact'],
    ['[PENDING_BUSINESS]', 'Needs a business decision from a department'],
    ['[UNVERIFIED]', 'Not checked or could not be checked'],
    [],
    ['Source databases', 'Role'],
    ['energya_quotation (container energya-quotation-db)', 'APP DB: matching target. CableMaster 432, DrumMaster 103, RawMaterial 80'],
    ['energya_dev (container eland-enterprise-platform-db)', 'DEV DB: staged review batch REVIEW-1797109604177 and test fixtures'],
    ['Source files', 'Energya_C2_Data_1_Cables_Drums.xlsx, Energya_C2_Data_2_DBOM_Routing.xlsx, Energya_C2_Data_3_MBOM.xlsx'],
    [],
    ['Sheet', 'Content'],
    ['1 CableMaster Matching', 'Every staged Cables row (14,531) with match category against the 432 application cables. POTENTIAL_MATCH is low confidence'],
    ['2 DrumMaster Matching', 'Every staged Drums row (1,639) plus 1 application drum absent from C2 (1,640 records)'],
    ['3 Missing Cable Codes', 'Per staged cable: status of itemCode and customerCode and who must supply them'],
    ['4 Missing Drum Attributes', 'Per staged drum: which required fields are missing and the related-but-not-equivalent C2 columns'],
    ['5 Unresolved Cable-Drum Usage', '5,768 usage rows whose drum value did not resolve. Sheet is a material-to-drum log (see Technical Findings R-4). Nothing assigned'],
    ['6 All Materials Types', 'All Materials by Type and Kind with proposed category (INFERENCE)'],
    ['7 Suspected RawMaterials', '1,368 All Materials rows: 1,098 raw candidates and 270 unclear. Proposal only, nothing created'],
    ['8 Unresolved Component-RawMat', '3,693 BOM component codes with outcome against the application RawMaterial'],
    ['9 Negative MBOM Values', '7,092 NEGATIVE_VALUE records; value cell highlighted; group by Sheet / Column / Issue'],
    ['10 Department Review Summary', 'Counts per department and the sheet to open'],
    ['11 Material No Cross-Sheet', 'Where Material No. appears, with distinct counts and overlap matrix'],
    ['12 Technical Findings', 'R-1 to R-7'],
    ['13 Decision Register', 'Same register as section 10 of the main report. No business decision is marked approved'],
    [],
    ['Conventions', 'Source Row = Excel row number (header = row 1). Original values are kept as text so codes keep leading zeros and letters. "Src: " columns are the original source columns, one column per header.'],
  ];
  readme.forEach((r) => rm.addRow(r));
  rm.getRow(1).font = { bold: true, size: 14 };
  [7, 14, 19].forEach((n) => styleHeader(rm, n, 2));
  rm.getColumn(1).width = 50;
  rm.getColumn(2).width = 120;
  rm.eachRow((row) => row.eachCell((c) => (c.alignment = { wrapText: true, vertical: 'top' })));
  counts['Read Me'] = readme.length;

  // ---------- 1 CableMaster Matching ----------
  const cable = load('cable_matching.json');
  addTableSheet('CableMaster Matching', [
    ...trace(),
    { header: 'Material No.', get: (r) => r.materialNo, width: 16 },
    { header: 'C2 No.', get: (r) => r.c2No, width: 24 },
    { header: 'Designation', get: (r) => r.designation, width: 60 },
    { header: 'Match Category', get: (r) => r.matchCategory, width: 24 },
    { header: 'Confidence', get: (r) => (r.matchCategory === 'POTENTIAL_MATCH' ? 'LOW (Designation only)' : r.matchCategory === 'NEW' ? 'n/a' : 'key match'), width: 22 },
    { header: 'Match Rule', get: (r) => r.matchRule, width: 50 },
    { header: 'App materialNumber', get: (r) => r.appMaterialNumber, width: 18 },
    { header: 'App itemCode', get: (r) => r.appItemCode, width: 22 },
    { header: 'App customerCode', get: (r) => r.appCustomerCode, width: 18 },
    { header: 'Differing Fields (beyond rounding)', get: (r) => r.differingFields, width: 60 },
    { header: 'Notes', get: (r) => r.notes, width: 60 },
  ], cable);

  // ---------- 2 DrumMaster Matching ----------
  const drum = load('drum_matching.json');
  addTableSheet('DrumMaster Matching', [
    ...trace(),
    { header: 'Drum No.', get: (r) => r.drumNo, width: 16 },
    { header: 'Designation', get: (r) => r.designation, width: 50 },
    { header: 'Class', get: (r) => r.class, width: 16 },
    { header: 'Category', get: (r) => r.category, width: 14 },
    { header: 'Match Category', get: (r) => r.matchCategory, width: 30 },
    { header: 'Match Rule', get: (r) => r.matchRule, width: 40 },
    { header: 'App drumCode', get: (r) => r.appDrumCode, width: 14 },
    { header: 'App description', get: (r) => r.appDescription, width: 40 },
    { header: 'Differing Fields', get: (r) => r.differingFields, width: 40 },
    { header: 'Notes', get: (r) => r.notes, width: 60 },
  ], drum);

  // ---------- 3 Missing Cable Codes ----------
  const mc = load('cable_missing_codes.json');
  addTableSheet('Missing Cable Codes', [
    ...trace(),
    { header: 'Material No.', get: (r) => r.materialNo, width: 16 },
    { header: 'C2 No.', get: (r) => r.c2No, width: 24 },
    { header: 'Designation', get: (r) => r.designation, width: 60 },
    { header: 'Match Category', get: (r) => r.matchCategory, width: 24 },
    { header: 'itemCode Status', get: (r) => r.itemCodeStatus, width: 18 },
    { header: 'customerCode Status', get: (r) => r.customerCodeStatus, width: 20 },
    { header: 'Completable From Source', get: (r) => r.completableFromSource, width: 22 },
    { header: 'Required Input', get: (r) => r.requiredInput, width: 70 },
    ...srcCols(unionKeys(mc, (r) => r.raw), (r) => r.raw),
  ], mc);

  // ---------- 4 Missing Drum Attributes ----------
  const dm = load('drum_missing_attributes.json');
  addTableSheet('Missing Drum Attributes', [
    ...trace(),
    { header: 'Drum No.', get: (r) => r.drumNo, width: 16 },
    { header: 'Designation', get: (r) => r.designation, width: 50 },
    { header: 'Class', get: (r) => r.class, width: 16 },
    { header: 'Category', get: (r) => r.category, width: 14 },
    { header: 'Match Category', get: (r) => r.matchCategory, width: 14 },
    { header: 'Missing In Staging', get: (r) => r.missingFieldsInStaging, width: 40 },
    { header: 'Missing After App Master', get: (r) => r.missingFieldsAfterAppMaster, width: 40 },
    { header: 'Flags', get: (r) => r.flags, width: 40 },
    ...srcCols(unionKeys(dm, (r) => r.rawRelatedC2Columns), (r) => r.rawRelatedC2Columns),
    ...srcCols(unionKeys(dm, (r) => r.appExistingValues), (r) => r.appExistingValues, 'App: '),
    { header: 'Usage: Drums Used per Cable rows', get: (r) => r.usage?.drumsUsedPerCableRows },
    { header: 'Usage: Total Times Used', get: (r) => r.usage?.totalTimesUsed },
    { header: 'Usage: In Put-up to Drums', get: (r) => r.usage?.inPutUpToDrums },
  ], dm);

  // ---------- 5 Unresolved Cable-Drum Usage ----------
  const ud = load('unresolved_cable_drum_usage.json');
  const usageKeys = ['Material No.', 'Designation', 'Drum / LC Type', 'LC Type Name', 'Class', 'Times Used', 'Total Quantity', 'Last Used'];
  addTableSheet('Unresolved Cable-Drum Usage', [
    ...trace(),
    { header: 'Material No.', get: (r) => r.cableMaterialNo, width: 16, text: true },
    { header: 'Original Drum Value (verbatim)', get: (r) => r.originalDrumValue, width: 26, text: true },
    { header: 'LC Type Name', get: (r) => r.lcTypeName, width: 22 },
    { header: 'Class', get: (r) => r.drumClass, width: 10 },
    { header: 'Relation Type', get: (r) => r.relationType, width: 20 },
    { header: 'Category', get: (r) => r.category, width: 30 },
    { header: 'Packaging Kind', get: (r) => r.packagingKind, width: 14 },
    { header: 'Normalization Rule Matched', get: (r) => r.normalizationRuleMatched, width: 28 },
    { header: 'Candidate Drum Key (not assigned)', get: (r) => r.candidateDrumKey, width: 26 },
    { header: 'Similar Keys Not Matched', get: (r) => r.similarDrumKeysNotMatched, width: 36 },
    { header: 'In Put-up (Drum col)', get: (r) => r.inPutUpToDrumsDrumColumn },
    { header: 'In Put-up (Put-up col)', get: (r) => r.inPutUpToDrumsPutUpColumn },
    { header: 'Reason', get: (r) => r.reason, width: 50 },
    ...srcCols(unionKeys(ud, (r) => r.rawColumns, usageKeys), (r) => r.rawColumns),
  ], ud);

  // ---------- 6 All Materials Types ----------
  const at = load('all_materials_types.json');
  const typeKindRows: any[] = [];
  for (const t of at.types) {
    for (const k of t.byKind ?? [{ kind: '(all)', count: t.count, evidence: t.evidenceSignalCounts }]) typeKindRows.push({ t, k });
  }
  const evKeys = unionKeys(typeKindRows, (x) => x.k.evidence);
  addTableSheet('All Materials Types', [
    { header: 'Type', get: (x) => x.t.type, width: 24 },
    { header: 'Type Rows', get: (x) => x.t.count },
    { header: 'Kind', get: (x) => x.k.kind, width: 12 },
    { header: 'Kind Rows', get: (x) => x.k.count },
    { header: 'Proposed Category for Type (majority, INFERENCE)', get: (x) => x.t.proposedCategory, width: 26 },
    { header: 'Type Confidence', get: (x) => x.t.confidence, width: 14 },
    { header: 'Type Decisive Alone?', get: (x) => (x.t.splitByKind ? 'No: split by Kind' : 'Yes'), width: 18 },
    { header: 'Category Breakdown for this Kind', get: (x) => x.k.categoryBreakdown, width: 40 },
    { header: 'Confidence Breakdown for this Kind', get: (x) => x.k.confidenceBreakdown, width: 30 },
    { header: 'Family Breakdown (Type)', get: (x) => x.t.familyBreakdown, width: 40 },
    { header: 'Status Breakdown (Type)', get: (x) => x.t.statusBreakdown, width: 30 },
    { header: 'Rationale (Type)', get: (x) => x.t.rationale, width: 70 },
    ...evKeys.map((k) => ({ header: 'Evidence: ' + k, get: (x: any) => x.k.evidence?.[k] })),
  ], typeKindRows);

  // ---------- 7 Suspected RawMaterials ----------
  const sr = load('suspected_raw_materials.json');
  const amKeys = unionKeys(sr, (r) => r.original, ['Material No.', 'C2 No.', 'Designation', 'Designation 2', 'Kind', 'Type', 'Status', 'Blocked', 'Customer Group', 'Put-up', 'Family', 'Cores', 'Outer Diameter mm', 'Weight kg/km', 'Created', 'Changed']);
  const srEv = unionKeys(sr, (r) => r.evidence);
  addTableSheet('Suspected RawMaterials', [
    ...trace(),
    ...srcCols(amKeys, (r) => r.original),
    { header: 'Proposed Category (INFERENCE)', get: (r) => r.proposedCategory, width: 22 },
    { header: 'Confidence', get: (r) => r.confidence, width: 12 },
    { header: 'Status', get: (r) => r.status, width: 34 },
    { header: 'In App RawMaterial', get: (r) => r.inAppRawMaterial?.match, width: 14 },
    { header: 'App RawMaterial Code', get: (r) => r.inAppRawMaterial?.appCode, width: 16 },
    { header: 'Match Via', get: (r) => r.inAppRawMaterial?.via, width: 14 },
    { header: 'Used As Component (lines)', get: (r) => r.usedAsComponentCount },
    ...srEv.map((k) => ({ header: 'Evidence: ' + k, get: (r: any) => r.evidence?.[k], width: k === 'rationale' ? 70 : undefined })),
  ], sr);

  // ---------- 8 Unresolved Component-RawMat ----------
  const uc = load('unresolved_component_raw_material.json');
  addTableSheet('Unresolved Component-RawMat', [
    ...trace(),
    { header: 'Component No.', get: (r) => r.componentNo, width: 18, text: true },
    { header: 'Component Description', get: (r) => r.componentDescription, width: 50 },
    { header: 'Description (All Materials)', get: (r) => r.componentDescriptionAllMaterials, width: 50 },
    { header: 'Outcome', get: (r) => r.outcome, width: 40 },
    { header: 'Reason', get: (r) => r.reason, width: 70 },
    { header: 'In App RawMaterial (exact)', get: (r) => r.inAppRawMaterial?.exact },
    { header: 'App RawMaterial Code', get: (r) => r.inAppRawMaterial?.appCode, width: 16 },
    { header: 'In DEV RawMaterial', get: (r) => r.inDevRawMaterial },
    { header: 'All Materials: Found', get: (r) => r.inAllMaterials?.found },
    { header: 'All Materials: Kind', get: (r) => r.inAllMaterials?.kind },
    { header: 'All Materials: Type', get: (r) => r.inAllMaterials?.type },
    { header: 'All Materials: Proposed Category', get: (r) => r.inAllMaterials?.proposedCategory, width: 22 },
    { header: 'All Materials: Confidence', get: (r) => r.inAllMaterials?.confidence },
    { header: 'All Materials: Duplicate Material No.', get: (r) => r.inAllMaterials?.duplicateMaterialNo },
    { header: 'All Materials: Row(s)', get: (r) => (r.inAllMaterials?.byMaterialNo ?? []).map((x: any) => x.row) },
    { header: 'Produced In-House', get: (r) => r.producedInHouse },
    { header: 'Is Cable', get: (r) => r.isCable },
    { header: 'Is CableMaster In App', get: (r) => r.isCableMasterInApp },
    { header: 'Component Types', get: (r) => r.componentTypes },
    { header: 'DBOM Item Lines', get: (r) => r.dbomItemLines },
    { header: 'MBOM Lines', get: (r) => r.mbomLines },
    { header: 'Parent Count', get: (r) => r.parentCount },
    { header: 'Parent Sample', get: (r) => r.parentSample, width: 40 },
    { header: 'Qty (first MBOM row)', get: (r) => r.quantity?.quantity, text: true },
    { header: 'Qty incl. Scrap (first MBOM row)', get: (r) => r.quantity?.quantityInclScrap, text: true },
    { header: 'For Quantity', get: (r) => r.quantity?.forQuantity, text: true },
    { header: 'Unit', get: (r) => r.quantity?.unit ?? r.quantity?.unitNote, width: 40 },
    { header: 'First MBOM: File', get: (r) => r.firstMbomOccurrence?.sourceFile, width: 28 },
    { header: 'First MBOM: Sheet', get: (r) => r.firstMbomOccurrence?.sourceSheet, width: 24 },
    { header: 'First MBOM: Row', get: (r) => r.firstMbomOccurrence?.sourceRowNumber },
    { header: 'First MBOM: Parent', get: (r) => r.firstMbomOccurrence?.parentMaterial, text: true },
    { header: 'First MBOM: Routing Variant', get: (r) => r.firstMbomOccurrence?.routingVariant, text: true },
    { header: 'First MBOM: Operation', get: (r) => r.firstMbomOccurrence?.operationNo, text: true },
  ], uc);

  // ---------- 9 Negative MBOM Values ----------
  const nv = load('negative_values.json');
  const nvKeys = unionKeys(nv, (r) => r.rawColumns);
  addTableSheet('Negative MBOM Values', [
    ...trace(),
    { header: 'Sheet / Column / Issue', get: (r) => `${r.sourceSheet} / ${r.affectedColumnOriginalHeader} / ${r.issueCode}`, width: 60 },
    { header: 'Affected Column (original header)', get: (r) => r.affectedColumnOriginalHeader, width: 24 },
    { header: 'Issue Code', get: (r) => r.issueCode, width: 16 },
    { header: 'Original Value (NEGATIVE)', get: (r) => r.originalValue, width: 18, text: true, highlight: true },
    { header: 'Unit', get: (r) => r.unitOfMeasurement, width: 30 },
    { header: 'Parent Material No.', get: (r) => r.parentMaterialNo, width: 16 },
    { header: 'Routing Variant', get: (r) => r.routingVariant, width: 10 },
    { header: 'Operation No.', get: (r) => r.operationNo, width: 10 },
    { header: 'Operation Type', get: (r) => r.operationType, width: 22 },
    { header: 'Machine', get: (r) => r.machine, width: 14 },
    { header: 'Item', get: (r) => r.item, width: 8 },
    { header: 'Component No.', get: (r) => r.componentNo, width: 14 },
    { header: 'Component Description', get: (r) => r.componentDescription, width: 40 },
    { header: 'Component Type', get: (r) => r.componentType, width: 14 },
    { header: 'Layer / Part', get: (r) => r.layerPart, width: 12 },
    { header: 'Material Type', get: (r) => r.materialType, width: 12 },
    { header: 'Variant', get: (r) => r.variant, width: 8 },
    { header: 'Severity', get: (r) => r.issueSeverity, width: 10 },
    { header: 'Message', get: (r) => r.issueMessage, width: 50 },
    { header: 'Row Status', get: (r) => r.rowStatus, width: 12 },
    { header: 'Row Has Other Issues', get: (r) => r.rowHasOtherIssues },
    { header: 'Other Issues On Row', get: (r) => r.otherIssuesOnRow, width: 30 },
    { header: 'Issue Id', get: (r) => r.issueId, text: true },
    ...srcCols(nvKeys, (r) => r.rawColumns),
  ], nv);

  // ---------- 10 Department Review Summary ----------
  const ns = load('negative_values_summary.json');
  const us = load('unresolved_cable_drum_usage_summary.json');
  const dept: any[] = [
    ['Technical Office', 'CableMaster: exact match with rounding tolerance', 309, '1 CableMaster Matching', 'Confirm tolerance; no action on codes (already in app)'],
    ['Technical Office', 'CableMaster: existing, weight/diameter differ beyond rounding', 123, '1 CableMaster Matching', 'Decide whether C2 or existing master wins'],
    ['Technical Office', 'CableMaster: potential match by Designation (LOW confidence)', 617, '1 CableMaster Matching', 'Confirm or reject candidate; codes are not invented'],
    ['Technical Office', 'CableMaster: new rows (incl. 21 without Material No., 2 repeats)', 13482, '3 Missing Cable Codes', 'Enter itemCode and customerCode'],
    ['Technical Office', 'Cables needing itemCode and customerCode from Technical Office', 14099, '3 Missing Cable Codes', 'Enter or supply completion sheet'],
    ['Technical Office', 'Semi-finished cables in Cables sheet', 317, '1 CableMaster Matching', 'Include or exclude from CableMaster'],
    ['Technical Office', 'Application cables not in C2', 0, '1 CableMaster Matching', 'None'],
    ['Drum Data', 'Drums exact match with app master', 102, '2 DrumMaster Matching', 'None'],
    ['Drum Data', 'New drums needing barrel, innerWidth, outerWidth, capacity', 1537, '4 Missing Drum Attributes', 'Supply values or confirm rule'],
    ['Drum Data', 'New drums in use (Drums Used per Cable or Put-up to Drums)', 1530, '4 Missing Drum Attributes', 'Prioritise'],
    ['Drum Data', 'App drum absent from C2 (EWD2900-9)', 1, '2 DrumMaster Matching', 'Confirm twin of EWD2900-8'],
    ['Production', 'Unresolved usage records', 5768, '5 Unresolved Cable-Drum Usage', 'Decide per value'],
    ['Production', '  of which "Air  Coils" two spaces vs "Air Coils"', 5203, '5 Unresolved Cable-Drum Usage', 'Same packaging?'],
    ['Production', '  of which length-specific coils and other packaging words', 397, '5 Unresolved Cable-Drum Usage', 'Distinct packaging types?'],
    ['Production', '  of which other codes (PSD3000, LWD..., PWD09, ...)', 165, '5 Unresolved Cable-Drum Usage', 'Map to drum or declare absent'],
    ['Production', 'Distinct materials affected', us.distinctCablesAffected?.count ?? us.distinctCablesAffected ?? 5391, '5 Unresolved Cable-Drum Usage', ''],
    ['Costing', 'Negative values total', ns.totalNegativeValueIssues ?? 7092, '9 Negative MBOM Values', 'Review patterns'],
    ['Costing', '  DBOM Items: No. of Elements', 396, '9 Negative MBOM Values', 'Confirm meaning'],
    ['Costing', '  MBOM: Scrap %', 6680, '9 Negative MBOM Values', 'Confirm yield-factor intent'],
    ['Costing', '  MBOM: Quantity', 8, '9 Negative MBOM Values', 'Confirm co-product handling'],
    ['Costing', '  MBOM: Quantity incl. Scrap', 8, '9 Negative MBOM Values', 'Confirm co-product handling'],
    ['Raw Materials', 'All Materials raw candidates (1,098) used in BOMs', 647, '7 Suspected RawMaterials', 'Confirm Kind as authority'],
    ['Raw Materials', 'All Materials raw candidates never used in a staged BOM', 451, '7 Suspected RawMaterials', 'Keep, ignore or inactive'],
    ['Raw Materials', 'Unclear rows', 270, '7 Suspected RawMaterials', 'Classify'],
    ['Raw Materials', 'BOM components resolvable exactly against app RawMaterial', 74, '8 Unresolved Component-RawMat', 'None'],
    ['Raw Materials', 'Raw components used in BOMs with no app RawMaterial', 573, '8 Unresolved Component-RawMat', 'Inclusion, UoM, price source'],
    ['Raw Materials', 'Semi-finished components (must not become RawMaterial)', 3008, '8 Unresolved Component-RawMat', 'Information'],
    ['Raw Materials', 'Packaging or drum components', 18, '8 Unresolved Component-RawMat', 'Decide handling'],
    ['Raw Materials', 'Unclear components', 20, '8 Unresolved Component-RawMat', 'Classify'],
    ['Raw Materials', 'Test-fixture RawMaterial rows in app DB', 6, '12 Technical Findings (R-6)', 'Decide removal'],
  ];
  const dws = addTableSheet('Department Review Summary', [
    { header: 'Department', get: (r) => r[0], width: 18 },
    { header: 'Topic', get: (r) => r[1], width: 70 },
    { header: 'Count', get: (r) => r[2] },
    { header: 'Sheet To Open', get: (r) => r[3], width: 34 },
    { header: 'Action', get: (r) => r[4], width: 50 },
  ], dept);
  dws.getColumn(3).numFmt = '#,##0';

  // ---------- 11 Material No Cross-Sheet ----------
  const cs = load('material_no_crosssheet.json');
  const csws = addTableSheet('Material No Cross-Sheet', [
    { header: 'File', get: (r) => r.file, width: 34 },
    { header: 'Sheet', get: (r) => r.sheet, width: 24 },
    { header: 'Column', get: (r) => r.column, width: 24 },
    { header: 'Distinct Values', get: (r) => r.distinct },
    { header: 'Rows', get: (r) => r.rows },
    { header: 'Identifies', get: (r) => r.identifies, width: 90 },
  ], cs.inventory);
  // overlap matrix below the inventory
  let rowPtr = csws.rowCount + 2;
  csws.getCell(rowPtr, 1).value = 'Overlap matrix: distinct values in common (row set intersect column set)';
  csws.getCell(rowPtr, 1).font = { bold: true };
  rowPtr++;
  const mKeys = Object.keys(cs.overlapMatrixDistinctValues);
  const hdr = csws.getRow(rowPtr);
  hdr.getCell(1).value = 'Set \\ Set';
  mKeys.forEach((k, i) => (hdr.getCell(i + 2).value = k));
  hdr.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = HEADER_FILL; c.alignment = { wrapText: true }; });
  for (const rk of mKeys) {
    rowPtr++;
    const row = csws.getRow(rowPtr);
    row.getCell(1).value = rk;
    row.getCell(1).font = { bold: true };
    mKeys.forEach((k, i) => (row.getCell(i + 2).value = cs.overlapMatrixDistinctValues[rk]?.[k] ?? null));
  }
  rowPtr += 2;
  csws.getCell(rowPtr, 1).value = 'Extras (JSON values from the analysis)';
  csws.getCell(rowPtr, 1).font = { bold: true };
  for (const [k, v] of Object.entries(cs.extras ?? {})) {
    rowPtr++;
    csws.getCell(rowPtr, 1).value = k;
    csws.getCell(rowPtr, 2).value = toText(v);
  }
  // inventory row count remains the record count; keep matrix outside autofilter range

  // ---------- 12 Technical Findings / 13 Decision Register (parsed from the report) ----------
  const md = fs.readFileSync(path.join(DIR, 'Task-8.5-Final-Review.md'), 'utf8');
  const tf = parseMdTable(md, '### 5.1');
  const tfHead = tf[0];
  const tws = addTableSheet('Technical Findings', tfHead.map((h, i) => ({ header: h, get: (r: string[]) => r[i], width: i === 0 ? 8 : i === 4 ? 16 : 70 })), tf.slice(1));
  tws.eachRow((row, n) => n > 1 && row.eachCell((c) => (c.alignment = { wrapText: true, vertical: 'top' })));
  const dr = parseMdTable(md, '## 10.');
  const drHead = dr[0];
  const dws2 = addTableSheet('Decision Register', drHead.map((h, i) => ({ header: h, get: (r: string[]) => r[i], width: i === 0 ? 50 : i === 5 ? 16 : 38 })), dr.slice(1));
  dws2.eachRow((row, n) => n > 1 && row.eachCell((c) => (c.alignment = { wrapText: true, vertical: 'top' })));

  // sheet names must be as specified (with numeric prefixes)
  const order = [
    ['Read Me', '0 Read Me'],
    ['CableMaster Matching', '1 CableMaster Matching'],
    ['DrumMaster Matching', '2 DrumMaster Matching'],
    ['Missing Cable Codes', '3 Missing Cable Codes'],
    ['Missing Drum Attributes', '4 Missing Drum Attributes'],
    ['Unresolved Cable-Drum Usage', '5 Unresolved Cable-Drum Usage'],
    ['All Materials Types', '6 All Materials Types'],
    ['Suspected RawMaterials', '7 Suspected RawMaterials'],
    ['Unresolved Component-RawMat', '8 Unresolved Component-RawMat'],
    ['Negative MBOM Values', '9 Negative MBOM Values'],
    ['Department Review Summary', '10 Department Review Summary'],
    ['Material No Cross-Sheet', '11 Material No Cross-Sheet'],
    ['Technical Findings', '12 Technical Findings'],
    ['Decision Register', '13 Decision Register'],
  ];
  for (const [a, b] of order) wb.getWorksheet(a)!.name = b.slice(0, 31);

  await wb.xlsx.writeFile(OUT);
  console.log('written', OUT);
  console.log(JSON.stringify(counts, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
