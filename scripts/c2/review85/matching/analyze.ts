/* Task 8.5 follow-up: read-only matching of staged C2 rows against the APP master data (energya_quotation).
 * Inputs (all exported read-only beforehand, see q.sh):
 *   data/app_CableMaster.json, app_DrumMaster.json         (APP DB, psql read-only)
 *   data/inputs/staged_Cables.json, staged_Drums.json      (DEV DB ImportSourceRow.rawJson, REVIEW batch)
 *   data/inputs/mbom_parents.json, mbom_components.json    (DEV DB distinct MBOM values)
 *   C2 xlsx files 1 and 2 (read only)
 * Run: node node_modules/tsx/dist/cli.mjs scripts/c2/review85/matching/analyze.ts
 */
import fs from 'node:fs';
import * as XLSX from 'xlsx';

const D = 'docs/import-center/task-8.5-final/data/';
const F1 = 'Energya_C2_Data_1_Cables_Drums.xlsx';
const F2 = 'Energya_C2_Data_2_DBOM_Routing.xlsx';
const F3 = 'Energya_C2_Data_3_MBOM.xlsx';
const rj = (p: string) => JSON.parse(fs.readFileSync(D + p, 'utf8'));
const wj = (p: string, v: unknown) => fs.writeFileSync(D + p, JSON.stringify(v, null, 1));
const s = (v: unknown) => (v == null ? '' : String(v).trim());
const num = (v: unknown) => {
  const t = s(v);
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const eqNum = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) < 0.005;
const normText = (v: unknown) => s(v).replace(/\s+/g, ' ').toLowerCase();
const normCode = (v: unknown) => s(v).toUpperCase().replace(/[\s\-_.]/g, '').replace(/^0+(?=.)/, '');

const appCables: any[] = rj('app_CableMaster.json');
const appDrums: any[] = rj('app_DrumMaster.json');
const stCab: Array<{ rowNumber: number; raw: Record<string, any> }> = rj('inputs/staged_Cables.json');
const stDrm: Array<{ rowNumber: number; raw: Record<string, any> }> = rj('inputs/staged_Drums.json');

const out: Record<string, any> = {}; // stats collected for findings

// ---------- read xlsx sheets
function readBook(p: string) {
  return XLSX.read(fs.readFileSync(p), { type: 'buffer' });
}
function sheetObjs(wb: XLSX.WorkBook, name: string, raw = false): Record<string, any>[] {
  // raw:true for the official-source workbooks (their numbers carry thousands-separator formats that raw:false would turn into '1,089')
  return XLSX.utils.sheet_to_json<any>(wb.Sheets[name], { defval: null, raw });
}
const wb1 = readBook('data/c2-source/' + F1);
const wb2 = readBook('data/c2-source/' + F2);
const allMat = sheetObjs(wb1, 'All Materials');
const cablesX = sheetObjs(wb1, 'Cables');
const drumsX = sheetObjs(wb1, 'Drums');
const putup = sheetObjs(wb1, 'Put-up to Drums');
const usage = sheetObjs(wb1, 'Drums Used per Cable');
const dbom = sheetObjs(wb2, 'DBOM');
const dbomItems = sheetObjs(wb2, 'DBOM Items');
const routings = sheetObjs(wb2, 'Routings');
out.sheetRowCounts = {
  'All Materials': allMat.length, Cables: cablesX.length, Drums: drumsX.length, 'Put-up to Drums': putup.length,
  'Drums Used per Cable': usage.length, DBOM: dbom.length, 'DBOM Items': dbomItems.length, Routings: routings.length,
};
// sanity: staged rows == xlsx rows
out.c2NumericWithComma = cablesX.filter((r) => /,/.test(s(r['Weight kg/km']) + s(r['Outer Diameter mm']))).length + drumsX.filter((r) => /,/.test(['Flange Diameter mm','Core Diameter mm','Total Width mm','Usable Width mm','Max Load kg'].map((k) => s(r[k])).join(''))).length;
out.stagedEqualsXlsx = {
  cables: stCab.length === cablesX.length && stCab.every((r, i) => s(r.raw['Material No.']) === s(cablesX[i]['Material No.']) && s(r.raw['C2 No.']) === s(cablesX[i]['C2 No.'])),
  drums: stDrm.length === drumsX.length && stDrm.every((r, i) => s(r.raw['Drum No.']) === s(drumsX[i]['Drum No.'])),
  cablesRowNumberIsExcelRow: stCab[0].rowNumber === 2,
};

const allMatByNo = new Map<string, any[]>();
for (const r of allMat) { const k = s(r['Material No.']); if (!allMatByNo.has(k)) allMatByNo.set(k, []); allMatByNo.get(k)!.push(r); }

// =====================================================================================
// 3. CABLE MATCHING
// =====================================================================================
const appByMat = new Map<string, any>(appCables.map((c) => [c.materialNumber, c]));
const appByNorm = new Map<string, any[]>();
for (const c of appCables) { const k = normCode(c.materialNumber); (appByNorm.get(k) ?? appByNorm.set(k, []).get(k)!).push(c); }
const appByItemNorm = new Map<string, any[]>();
for (const c of appCables) { const k = normCode(c.itemCode); (appByItemNorm.get(k) ?? appByItemNorm.set(k, []).get(k)!).push(c); }
const appByDesc = new Map<string, any[]>();
for (const c of appCables) { const k = normText(c.description); (appByDesc.get(k) ?? appByDesc.set(k, []).get(k)!).push(c); }

const matCount = new Map<string, number>();
for (const r of stCab) { const m = s(r.raw['Material No.']); if (m) matCount.set(m, (matCount.get(m) ?? 0) + 1); }
out.stagedCableDistinctMaterialNo = matCount.size;
out.stagedCableDuplicateMaterialNo = [...matCount.entries()].filter(([, n]) => n > 1).length;

const cableMatching: any[] = [];
const cableMissing: any[] = [];
const matchedAppMats = new Set<string>();
const diffFieldCounter: Record<string, number> = {};
const strict = { diameter: 0, diameterRoundingOnly: 0, weight: 0, weightRoundingOnly: 0 };
const cat: Record<string, number> = {};
const ruleCount: Record<string, number> = {};

for (const r of stCab) {
  const raw = r.raw;
  const mat = s(raw['Material No.']);
  const base = {
    sourceFile: F1, sourceSheet: 'Cables', sourceRowNumber: r.rowNumber, materialNo: mat || null,
    c2No: s(raw['C2 No.']) || null, designation: s(raw['Designation']) || null,
  };
  let category = 'NEW';
  let rule = 'NO_KEY_MATCH';
  let app: any = null;
  let differing: string[] = [];
  const notes: string[] = [];
  if (!mat) {
    rule = 'SOURCE_MATERIAL_NO_MISSING';
    notes.push('Material No. blank in C2 Cables sheet; cannot be keyed.');
    // still try designation/C2 No. candidate
  }
  if (mat && appByMat.has(mat)) {
    app = appByMat.get(mat);
    category = 'EXACT_MATCH';
    rule = 'Material No. (trim) == CableMaster.materialNumber';
    matchedAppMats.add(mat);
    const dsc = s(raw['Designation']);
    if (dsc !== s(app.description)) {
      differing.push(`description: app="${s(app.description)}" | c2Designation="${dsc}"`);
      diffFieldCounter.description = (diffFieldCounter.description ?? 0) + 1;
      if (normText(dsc) === normText(app.description)) notes.push('description differs only by case/whitespace');
    }
    {
      const cd = num(raw['Outer Diameter mm']), ad = num(app.diameter);
      if (!eqNum(cd, ad)) strict.diameter++;
      const roundOnly = cd != null && ad != null && !eqNum(cd, ad) && eqNum(Math.round(cd * 10) / 10, ad);
      if (roundOnly) { strict.diameterRoundingOnly++; notes.push('diameter differs only by 1-decimal rounding'); }
      else if (!eqNum(cd, ad)) {
        differing.push(`diameter: app=${ad} | c2OuterDiameterMm=${cd}`);
        diffFieldCounter.diameter = (diffFieldCounter.diameter ?? 0) + 1;
      }
      const cw = num(raw['Weight kg/km']), aw = num(app.weight);
      if (!eqNum(cw, aw)) strict.weight++;
      const wRound = cw != null && aw != null && !eqNum(cw, aw) && eqNum(Math.round(cw), aw);
      if (wRound) { strict.weightRoundingOnly++; notes.push('weight differs only by rounding to integer kg/km'); }
      else if (!eqNum(cw, aw)) {
        differing.push(`weight: app=${aw} | c2WeightKgKm=${cw}`);
        diffFieldCounter.weight = (diffFieldCounter.weight ?? 0) + 1;
      }
    }
    if (app.cores != null && s(app.cores) !== '' && s(raw['Cores']) !== '' && s(app.cores) !== s(raw['Cores'])) {
      // app cores values are free text (e.g. "1C"); only flagged informationally
      notes.push(`cores not compared (different vocabulary): app="${s(app.cores)}" c2="${s(raw['Cores'])}"`);
    }
    if (differing.length) category = 'EXISTING_NEEDS_UPDATE';
    if (matCount.get(mat)! > 1) notes.push(`Material No. appears ${matCount.get(mat)} times in C2 Cables sheet`);
  } else {
    // POTENTIAL
    const cands: Array<{ rule: string; app: any }> = [];
    if (mat) {
      for (const c of appByNorm.get(normCode(mat)) ?? []) cands.push({ rule: 'POTENTIAL: Material No. matches only after normalization (upper-case, strip whitespace/-/_/., strip leading zeros)', app: c });
    }
    if (!cands.length && s(raw['C2 No.'])) {
      for (const c of appByItemNorm.get(normCode(raw['C2 No.'])) ?? []) cands.push({ rule: 'POTENTIAL: C2 No. equals app itemCode (normalized)', app: c });
    }
    if (!cands.length && s(raw['Designation'])) {
      for (const c of appByDesc.get(normText(raw['Designation'])) ?? []) cands.push({ rule: 'POTENTIAL: Designation equals app description (case/whitespace-insensitive) but Material No. differs', app: c });
    }
    if (cands.length) {
      category = 'POTENTIAL_MATCH';
      rule = cands[0].rule;
      app = cands[0].app;
      if (cands.length > 1) notes.push(`${cands.length} candidate app cables: ${cands.map((c) => c.app.materialNumber).join(', ')}`);
      // field differences for potential matches (informational)
    }
  }
  cat[category] = (cat[category] ?? 0) + 1;
  ruleCount[rule] = (ruleCount[rule] ?? 0) + 1;
  cableMatching.push({
    ...base, matchCategory: category, matchRule: rule,
    appMaterialNumber: app?.materialNumber ?? null, appItemCode: app?.itemCode ?? null, appCustomerCode: app?.customerCode ?? null,
    differingFields: differing, notes: notes.join('; ') || null,
  });

  // ---- missing-codes record
  const exact = category === 'EXACT_MATCH' || category === 'EXISTING_NEEDS_UPDATE';
  let completable: string;
  let requiredInput: string;
  if (exact) {
    completable = 'yes: itemCode + customerCode already exist in the app CableMaster (copy/keep from existing master, NOT derivable from C2 columns)';
    requiredInput = 'none for codes' + (category === 'EXISTING_NEEDS_UPDATE' ? '; review differing fields: ' + differing.map((d) => d.split(':')[0]).join(',') : '');
  } else if (!mat) {
    completable = 'no';
    requiredInput = 'C2 Material No. is blank in source; Technical Office must supply Material No. (or confirm row is not a cable) and itemCode + customerCode';
  } else if (category === 'POTENTIAL_MATCH') {
    completable = 'no (candidate only): candidate app itemCode/customerCode shown in cable_matching.json; match must be confirmed by Technical Office';
    requiredInput = 'Technical Office to confirm the potential match, or supply itemCode + customerCode';
  } else {
    completable = 'no';
    requiredInput = 'Technical Office: itemCode + customerCode (not present in any C2 column; see findings section 6)';
  }
  cableMissing.push({
    sourceFile: F1, sourceSheet: 'Cables', sourceRowNumber: r.rowNumber, materialNo: mat || null, c2No: s(raw['C2 No.']) || null,
    designation: s(raw['Designation']) || null,
    raw: { Kind: raw['Kind'] ?? null, Type: raw['Type'] ?? null, Family: raw['Family'] ?? null, 'Customer Group': raw['Customer Group'] ?? null, 'Put-up': raw['Put-up'] ?? null, Status: raw['Status'] ?? null },
    matchCategory: category,
    itemCodeStatus: exact ? 'PRESENT_IN_APP_MASTER' : category === 'POTENTIAL_MATCH' ? 'CANDIDATE_ONLY' : 'MISSING',
    customerCodeStatus: exact ? 'PRESENT_IN_APP_MASTER' : category === 'POTENTIAL_MATCH' ? 'CANDIDATE_ONLY' : 'MISSING',
    completableFromSource: completable, requiredInput,
  });
}
// app cables not in C2 Cables sheet
const appOnly = appCables.filter((c) => !matchedAppMats.has(c.materialNumber));
const appOnlyInAllMat = appOnly.filter((c) => allMatByNo.has(c.materialNumber)).length;
for (const c of appOnly) {
  cableMatching.push({
    sourceFile: null, sourceSheet: null, sourceRowNumber: null, materialNo: null, c2No: null, designation: null,
    matchCategory: 'APP_ONLY_NOT_IN_C2_CABLES_SHEET', matchRule: 'app CableMaster row with no C2 Cables row',
    appMaterialNumber: c.materialNumber, appItemCode: c.itemCode, appCustomerCode: c.customerCode, differingFields: [],
    notes: `${allMatByNo.has(c.materialNumber) ? 'present' : 'NOT present'} in C2 All Materials; description=${c.description}`,
  });
}
out.cable = { strictDiffs: strict, appWeightsAreIntegers: appCables.filter((c) => Number.isInteger(Number(c.weight))).length, appDiametersOneDecimal: appCables.filter((c) => Math.abs(Number(c.diameter) * 10 - Math.round(Number(c.diameter) * 10)) < 1e-6).length, categoryCounts: cat, ruleCounts: ruleCount, diffFieldCounter, appOnlyCount: appOnly.length, appOnlyInAllMaterials: appOnlyInAllMat, appCableCount: appCables.length,
  appDistinctInC2Cables: matchedAppMats.size };

// distribution of staged cable Kind/Type/Status split by matching category
const dist = (rows: any[], key: (r: any) => string) => { const m: Record<string, number> = {}; for (const r of rows) { const k = key(r); m[k] = (m[k] ?? 0) + 1; } return m; };
out.cableKindType = dist(stCab, (r) => `${s(r.raw['Kind'])}|${s(r.raw['Type'])}`);
out.cableStatus = dist(stCab, (r) => s(r.raw['Status']));
out.cableMatLenByCategory = (() => {
  const m: Record<string, Record<string, number>> = {};
  stCab.forEach((r, i) => { const c = cableMatching[i].matchCategory; const l = String(s(r.raw['Material No.']).length); (m[c] ??= {})[l] = (m[c][l] ?? 0) + 1; });
  return m;
})();
out.cableKindTypeByCategory = (() => {
  const m: Record<string, Record<string, number>> = {};
  stCab.forEach((r, i) => { const c = cableMatching[i].matchCategory; const k = `${s(r.raw['Kind'])}|${s(r.raw['Type'])}`; (m[c] ??= {})[k] = (m[c][k] ?? 0) + 1; });
  return m;
})();
out.cableNonNumericMat = stCab.filter((r) => s(r.raw['Material No.']) && !/^\d+$/.test(s(r.raw['Material No.']))).length;
out.cableEightDigitMat = stCab.filter((r) => /^\d{8}$/.test(s(r.raw['Material No.']))).length;
out.cableMaterialNoBlankXlsx = cablesX.filter((r) => !s(r['Material No.'])).length;
out.cableMaterialNoBlank = stCab.filter((r) => !s(r.raw['Material No.'])).length;
out.cableMaterialNoBlankSample = stCab.filter((r) => !s(r.raw['Material No.'])).map((r) => ({ row: r.rowNumber, raw: r.raw }));

// =====================================================================================
// 6. itemCode / customerCode vs every C2 column (exact-match cables)
// =====================================================================================
const cols = Object.keys(cablesX[0]);
const exactApp = appCables.filter((c) => matchedAppMats.has(c.materialNumber));
const cmp: Record<string, any> = {};
for (const field of ['itemCode', 'customerCode'] as const) {
  for (const src of ['Cables', 'All Materials'] as const) {
    for (const col of cols) {
      let eq = 0, eqCI = 0, appContainedInC2 = 0, c2ContainedInApp = 0, pre = 0, n = 0;
      for (const a of exactApp) {
        const row = src === 'Cables' ? cablesX.find((x) => s(x['Material No.']) === a.materialNumber) : allMatByNo.get(a.materialNumber)?.[0];
        if (!row) continue;
        n++;
        const v = s(row[col]);
        const av = s(a[field]);
        if (!v) continue;
        if (v === av) eq++;
        if (v.toUpperCase() === av.toUpperCase()) eqCI++;
        if (av && v.toUpperCase().includes(av.toUpperCase())) appContainedInC2++;
        if (v.length >= 3 && av.toUpperCase().includes(v.toUpperCase())) c2ContainedInApp++;
        if (av.length >= 5 && v.length >= 5 && v.toUpperCase().slice(0, 5) === av.toUpperCase().slice(0, 5)) pre++;
      }
      cmp[`${field}|${src}|${col}`] = { n, equal: eq, equalCI: eqCI, appValueContainedInC2Value: appContainedInC2, c2ValueContainedInAppValue: c2ContainedInApp, samePrefix5: pre };
    }
  }
}
out.codeVsColumns = cmp;
out.materialNoEqualsItemCode = exactApp.filter((a) => a.materialNumber === a.itemCode).length;
out.exactApp = exactApp.length;
out.customerCodeDistinct = dist(exactApp, (a) => a.customerCode);
out.itemCodeDistinctCount = new Set(exactApp.map((a) => a.itemCode)).size;
out.itemCodePatternSample = exactApp.slice(0, 12).map((a) => {
  const c = cablesX.find((x) => s(x['Material No.']) === a.materialNumber);
  return { mat: a.materialNumber, itemCode: a.itemCode, customerCode: a.customerCode, c2No: c?.['C2 No.'], designation2: c?.['Designation 2'], type: c?.['Type'], family: c?.['Family'], group: c?.['Customer Group'], desc: a.description };
});
// customerCode as token in Designation 2 / Designation
{
  const tok = (txt: string, code: string) => new RegExp(`(^|[^A-Za-z0-9])${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9]|$)`, 'i').test(txt);
  let d2 = 0, d1 = 0, d2start = 0, n = 0;
  const examples: any[] = [];
  for (const a of exactApp) {
    const c = cablesX.find((x) => s(x['Material No.']) === a.materialNumber); if (!c) continue; n++;
    if (tok(s(c['Designation 2']), a.customerCode)) d2++;
    if (tok(s(c['Designation']), a.customerCode)) d1++;
    if (s(c['Designation 2']).toUpperCase().startsWith(a.customerCode.toUpperCase())) d2start++;
    if (examples.length < 8) examples.push({ cc: a.customerCode, d2: c['Designation 2'] });
  }
  out.customerCodeTokenInDesignation = { n, inDesignation2: d2, inDesignation: d1, designation2StartsWith: d2start, examples };
}
// How the app's customerCode / itemCode relate to the official source workbook (Specification Code)
{
  const wbo = readBook('data/official-source/Energya Cable Master Data.xlsx');
  const rows = sheetObjs(wbo, 'Cable List', true);
  const byMat = new Map(rows.map((r) => [s(r['Cable Material Number']), r]));
  let spec = 0, item = 0, desc = 0, wt = 0, dia = 0, n = 0;
  for (const a of appCables) {
    const r = byMat.get(a.materialNumber); if (!r) continue; n++;
    if (s(r['Specification Code']) === a.customerCode) spec++;
    if (s(r['Item Code']) === a.itemCode) item++;
    if (s(r['Cable Desc']) === s(a.description)) desc++;
    if (eqNum(num(r['Total Cable Weight']), num(a.weight))) wt++;
    if (eqNum(num(r['Cable Diameter']), num(a.diameter))) dia++;
  }
  out.officialSourceCheck = { officialCableListRows: rows.length, appRowsFoundInOfficialFile: n, specificationCodeEqualsCustomerCode: spec, itemCodeEquals: item, descEquals: desc, weightEquals: wt, diameterEquals: dia, specificationCodeDistinct: new Set(rows.map((r) => s(r['Specification Code']))).size };
  const wbd = readBook('data/official-source/Drum List.xlsx');
  const dr = sheetObjs(wbd, 'Sheet1', true);
  const dby = new Map(dr.map((r) => [s(r['Drum Code']), r]));
  let dn = 0, f = 0, b = 0, iw = 0, ow = 0, cp = 0;
  for (const d of appDrums) { const r = dby.get(d.drumCode); if (!r) continue; dn++; if (eqNum(num(r['Flange']), num(d.flange))) f++; if (eqNum(num(r['Barrel']), num(d.barrel))) b++; if (eqNum(num(r['Inner Width']), num(d.innerWidth))) iw++; if (eqNum(num(r['Outer Width']), num(d.outerWidth))) ow++; if (eqNum(num(r['Capacity']), num(d.capacity))) cp++; }
  out.officialDrumCheck = { officialRows: dr.length, appFound: dn, flange: f, barrel: b, innerWidth: iw, outerWidth: ow, capacity: cp };
}

// ---- extra INFERENCE probes on code structure (counts only; no rule is adopted)
{
  const c2By = new Map(cablesX.map((x) => [s(x['Material No.']), x]));
  out.exactC2NoNonBlank = exactApp.filter((a) => s(c2By.get(a.materialNumber)?.['C2 No.'])).length;
  out.exactCustomerGroup = dist(exactApp, (a) => s(c2By.get(a.materialNumber)?.['Customer Group']));
  out.exactFamily = dist(exactApp, (a) => s(c2By.get(a.materialNumber)?.['Family']));
  out.exactStatus = dist(exactApp, (a) => s(c2By.get(a.materialNumber)?.['Status']));
  const nrm = (x: string) => x.toUpperCase().replace(/[()]/g, '');
  let d2Start = 0, d2Contains = 0;
  const ex: any[] = [];
  for (const a of exactApp) {
    const d2 = nrm(s(c2By.get(a.materialNumber)?.['Designation 2']));
    const cc = nrm(a.customerCode);
    if (d2.startsWith(cc)) d2Start++;
    if (d2.includes(cc)) d2Contains++;
    else if (ex.length < 6) ex.push({ cc: a.customerCode, d2: c2By.get(a.materialNumber)?.['Designation 2'] });
  }
  out.customerCodeVsDesignation2Normalized = { n: exactApp.length, startsWithAfterRemovingParens: d2Start, containsAfterRemovingParens: d2Contains, nonMatchExamples: ex };
  const byCc: Record<string, Record<string, number>> = {};
  for (const a of exactApp) { const d2 = s(c2By.get(a.materialNumber)?.['Designation 2']).split(' - ')[0]; (byCc[a.customerCode] ??= {})[d2] = (byCc[a.customerCode][d2] ?? 0) + 1; }
  out.customerCodeToDesignation2Head = byCc;
  // C2 No. vs candidate app itemCode structure for POTENTIAL (designation) matches
  const seg = (x: string) => { const m = s(x).toUpperCase().match(/^(I[A-Z]O)(\d+)X(\d{3})C(\d)/); return m ? { pre: m[1], num: m[2], x: m[3], c: m[4] } : null; };
  let pn = 0, pre = 0, numPrefix = 0, xEq = 0, cEq = 0, allStructural = 0, exactEq = 0;
  for (const m of cableMatching.filter((x) => x.matchCategory === 'POTENTIAL_MATCH' && x.c2No && x.appItemCode)) {
    const a = seg(m.c2No), b = seg(m.appItemCode);
    pn++;
    if (m.c2No.toUpperCase() === String(m.appItemCode).toUpperCase()) exactEq++;
    if (!a || !b) continue;
    if (a.pre === b.pre) pre++;
    if (a.num.startsWith(b.num) || b.num.startsWith(a.num)) numPrefix++;
    if (a.x === b.x) xEq++;
    if (a.c === b.c) cEq++;
    if (a.pre === b.pre && (a.num.startsWith(b.num) || b.num.startsWith(a.num)) && a.x === b.x && a.c === b.c) allStructural++;
  }
  out.c2NoVsAppItemCodeStructure = { potentialWithC2NoAndCandidate: pn, c2NoEqualsItemCode: exactEq, samePrefix: pre, numericPrefixRelated: numPrefix, sameXSegment: xEq, sameCDigit: cEq, allFourStructural: allStructural };
  // official file weight: rounded?
  const wbo = readBook('data/official-source/Energya Cable Master Data.xlsx');
  const orows = sheetObjs(wbo, 'Cable List', true);
  const ob = new Map(orows.map((r) => [s(r['Cable Material Number']), r]));
  let rnd = 0, vsC2 = 0, vsC2Round = 0, dvsC2 = 0;
  for (const a of appCables) { const r = ob.get(a.materialNumber)!; const c = c2By.get(a.materialNumber)!; if (eqNum(Math.round(Number(r['Total Cable Weight'])), Number(a.weight))) rnd++; if (eqNum(num(r['Total Cable Weight']), num(c['Weight kg/km']))) vsC2++; if (eqNum(Math.round(Number(c['Weight kg/km'])), Number(r['Total Cable Weight']))) vsC2Round++; if (eqNum(num(r['Cable Diameter']), num(c['Outer Diameter mm']))) dvsC2++; }
  out.officialVsAppVsC2 = { appWeightEqualsRoundedOfficial: rnd, officialWeightEqualsC2Weight: vsC2, roundedC2WeightEqualsOfficial: vsC2Round, officialDiameterEqualsC2Diameter: dvsC2, n: appCables.length };
}

out.customerGroupByCategory = (() => { const m: Record<string, Record<string, number>> = {}; stCab.forEach((r, i) => { const c = cableMatching[i].matchCategory; const g = s(r.raw['Customer Group']) || '(blank)'; (m[c] ??= {})[g] = (m[c][g] ?? 0) + 1; }); return m; })();
out.cableDistinctNewMaterialNos = new Set(cableMatching.filter((x) => x.matchCategory === 'NEW' && x.materialNo).map((x) => x.materialNo)).size;
out.cableDistinctPotentialMaterialNos = new Set(cableMatching.filter((x) => x.matchCategory === 'POTENTIAL_MATCH' && x.materialNo).map((x) => x.materialNo)).size;
out.cableC2NoNonBlankNonExact = cableMatching.filter((x) => x.matchCategory !== 'EXACT_MATCH' && x.matchCategory !== 'EXISTING_NEEDS_UPDATE' && x.c2No).length;
out.appDistinctDescriptions = new Set(appCables.map((c) => normText(c.description))).size;
out.c2DuplicateDesignations = (() => { const m = new Map<string, number>(); for (const r of stCab) { const k = normText(r.raw['Designation']); if (k) m.set(k, (m.get(k) ?? 0) + 1); } return { distinct: m.size, repeated: [...m.values()].filter((n) => n > 1).length }; })();
out.newCableOtherRequiredFields = (() => {
  const c: Record<string, any> = {};
  stCab.forEach((r, i) => {
    const k = cableMatching[i].matchCategory; if (k !== 'NEW' && k !== 'POTENTIAL_MATCH') return;
    const raw = r.raw; const o = (c[k] ??= { n: 0, noDesignation: 0, noDiameterGt0: 0, noWeightGt0: 0, anyOfThree: 0, finishedValid: 0, blocked: 0 }); o.n++;
    const nd = !s(raw['Designation']), ndi = !((num(raw['Outer Diameter mm']) ?? 0) > 0), nw = !((num(raw['Weight kg/km']) ?? 0) > 0);
    if (nd) o.noDesignation++; if (ndi) o.noDiameterGt0++; if (nw) o.noWeightGt0++; if (nd || ndi || nw) o.anyOfThree++;
    if (s(raw['Kind']) === 'finished' && s(raw['Status']) === 'Valid') o.finishedValid++; if (s(raw['Blocked'])) o.blocked++;
  });
  return c;
})();
// =====================================================================================
// 4. DRUM MATCHING
// =====================================================================================
const appDrumByCode = new Map<string, any>(appDrums.map((d) => [d.drumCode, d]));
const appDrumByNorm = new Map<string, any[]>();
for (const d of appDrums) { const k = normCode(d.drumCode); (appDrumByNorm.get(k) ?? appDrumByNorm.set(k, []).get(k)!).push(d); }
const appDrumByDesc = new Map<string, any[]>();
for (const d of appDrums) { const k = normText(d.description); if (k) (appDrumByDesc.get(k) ?? appDrumByDesc.set(k, []).get(k)!).push(d); }
const drumNoCount = new Map<string, number>();
for (const r of stDrm) { const k = s(r.raw['Drum No.']); drumNoCount.set(k, (drumNoCount.get(k) ?? 0) + 1); }
out.drumDistinctNo = drumNoCount.size;
out.drumDuplicateNo = [...drumNoCount.entries()].filter(([, n]) => n > 1);

// usage + put-up info per drum
const usageByDrum = new Map<string, { rows: number; times: number; cls: Set<string> }>();
for (const u of usage) { const k = s(u['Drum / LC Type']); const e = usageByDrum.get(k) ?? { rows: 0, times: 0, cls: new Set() }; e.rows++; e.times += Number(u['Times Used'] ?? 0) || 0; e.cls.add(s(u['Class'])); usageByDrum.set(k, e); }
const putupByDrum = new Map<string, Set<string>>();
for (const p of putup) { const k = s(p['Drum No.']); (putupByDrum.get(k) ?? putupByDrum.set(k, new Set()).get(k)!).add(s(p['Put-up'])); }

const drumMatching: any[] = [];
const drumMissing: any[] = [];
const dcat: Record<string, number> = {};
const matchedDrumCodes = new Set<string>();
const dDiff: Record<string, number> = {};
const conv: Record<string, number> = { n: 0, barrel_eq_core: 0, inner_eq_usable: 0, outer_eq_total: 0, capacity_eq_maxload: 0, maxWeight_eq_maxload: 0, flange_eq_flange: 0, inner_eq_total: 0, outer_eq_usable: 0, desc_eq_designation: 0, desc_eq_extra: 0, barrel_eq_flange: 0 };
const convTable: any[] = [];
for (const r of stDrm) {
  const raw = r.raw;
  const no = s(raw['Drum No.']);
  const base = { sourceFile: F1, sourceSheet: 'Drums', sourceRowNumber: r.rowNumber, drumNo: no || null, designation: s(raw['Designation']) || null, class: s(raw['Class']) || null, category: s(raw['Category']) || null };
  let category = 'NEW', rule = 'NO_KEY_MATCH', app: any = null;
  const differing: string[] = [], notes: string[] = [];
  if (no && appDrumByCode.has(no)) {
    app = appDrumByCode.get(no); category = 'EXACT_MATCH'; rule = 'Drum No. (trim) == DrumMaster.drumCode'; matchedDrumCodes.add(no);
    if (!eqNum(num(raw['Flange Diameter mm']), num(app.flange))) { differing.push(`flange: app=${num(app.flange)} | c2FlangeDiameterMm=${num(raw['Flange Diameter mm'])}`); dDiff.flange = (dDiff.flange ?? 0) + 1; }
    if (s(raw['Designation']) !== s(app.description)) {
      // naming-convention difference only (app label is generated 'Wooden Drum F x B x W x W'); recorded but not a category driver
      dDiff.descriptionStyleOnly = (dDiff.descriptionStyleOnly ?? 0) + 1;
      notes.push(`description naming differs (not used for category): app="${s(app.description)}" | c2Designation="${s(raw['Designation'])}"`);
    }
    if (num(raw['Drum Weight kg']) != null && num(raw['Drum Weight kg'])! > 0 && app.emptyDrumNetWeightKg != null && !eqNum(num(raw['Drum Weight kg']), num(app.emptyDrumNetWeightKg))) {
      differing.push(`emptyDrumNetWeightKg: app=${num(app.emptyDrumNetWeightKg)} | c2DrumWeightKg=${num(raw['Drum Weight kg'])}`); dDiff.emptyDrumNetWeightKg = (dDiff.emptyDrumNetWeightKg ?? 0) + 1;
    }
    if (differing.length) category = 'EXISTING_NEEDS_UPDATE';
    // conventions (INFERENCE evidence only)
    conv.n++;
    const core = num(raw['Core Diameter mm']), tw = num(raw['Total Width mm']), uw = num(raw['Usable Width mm']), ml = num(raw['Max Load kg']), fl = num(raw['Flange Diameter mm']);
    if (eqNum(core, num(app.barrel))) conv.barrel_eq_core++;
    if (eqNum(uw, num(app.innerWidth))) conv.inner_eq_usable++;
    if (eqNum(tw, num(app.outerWidth))) conv.outer_eq_total++;
    if (eqNum(tw, num(app.innerWidth))) conv.inner_eq_total++;
    if (eqNum(uw, num(app.outerWidth))) conv.outer_eq_usable++;
    if (eqNum(ml, num(app.capacity))) conv.capacity_eq_maxload++;
    if (eqNum(ml, num(app.maxWeight))) conv.maxWeight_eq_maxload++;
    if (eqNum(fl, num(app.flange))) conv.flange_eq_flange++;
    if (eqNum(core, num(app.flange))) conv.barrel_eq_flange++;
    if (s(raw['Designation']) === s(app.description)) conv.desc_eq_designation++;
    if (s(raw['Extra Info']) === s(app.description)) conv.desc_eq_extra++;
    convTable.push({ drumNo: no, app: { flange: num(app.flange), barrel: num(app.barrel), innerWidth: num(app.innerWidth), outerWidth: num(app.outerWidth), capacity: num(app.capacity), maxWeight: num(app.maxWeight), description: app.description },
      c2: { flange: fl, core, totalWidth: tw, usableWidth: uw, maxLoad: ml, drumWeight: num(raw['Drum Weight kg']), designation: s(raw['Designation']), extraInfo: s(raw['Extra Info']) } });
  } else {
    const cands: Array<{ rule: string; app: any }> = [];
    for (const d of appDrumByNorm.get(normCode(no)) ?? []) cands.push({ rule: 'POTENTIAL: Drum No. matches only after normalization (upper-case, strip whitespace/-/_/., strip leading zeros)', app: d });
    if (!cands.length) for (const d of appDrumByDesc.get(normText(raw['Designation'])) ?? []) cands.push({ rule: 'POTENTIAL: Designation equals app description (case/whitespace-insensitive), Drum No. differs', app: d });
    if (cands.length) { category = 'POTENTIAL_MATCH'; rule = cands[0].rule; app = cands[0].app; if (cands.length > 1) notes.push(`${cands.length} candidates`); }
  }
  dcat[category] = (dcat[category] ?? 0) + 1;
  drumMatching.push({ ...base, matchCategory: category, matchRule: rule, appDrumCode: app?.drumCode ?? null, appDescription: app?.description ?? null, differingFields: differing, notes: notes.join('; ') || null });

  // ---- missing attributes (staged values only come from D2-safe mapped fields: flange yes; barrel/outerWidth/innerWidth/capacity no)
  const flange = num(raw['Flange Diameter mm']);
  const missing = ['barrel', 'outerWidth', 'innerWidth', 'capacity'];
  const flags: string[] = [];
  if (flange == null || flange <= 0) { missing.push('flange'); flags.push(flange == null ? 'flange blank in C2' : 'flange is 0 in C2 (API requires > 0)'); }
  const u = usageByDrum.get(no);
  drumMissing.push({
    sourceFile: F1, sourceSheet: 'Drums', sourceRowNumber: r.rowNumber, drumNo: no || null, designation: base.designation, class: base.class, category: base.category,
    matchCategory: category,
    missingFieldsInStaging: missing,
    missingFieldsAfterAppMaster: category === 'EXACT_MATCH' || category === 'EXISTING_NEEDS_UPDATE' ? missing.filter((f) => app && (app[f] == null || Number(app[f]) <= 0)) : missing,
    flags,
    rawRelatedC2Columns: { 'Flange Diameter mm': raw['Flange Diameter mm'] ?? null, 'Core Diameter mm': raw['Core Diameter mm'] ?? null, 'Total Width mm': raw['Total Width mm'] ?? null, 'Usable Width mm': raw['Usable Width mm'] ?? null, 'Max Load kg': raw['Max Load kg'] ?? null, 'Edge mm': raw['Edge mm'] ?? null, 'Drum Weight kg': raw['Drum Weight kg'] ?? null, 'Extra Info': raw['Extra Info'] ?? null },
    appExistingValues: app && (category === 'EXACT_MATCH' || category === 'EXISTING_NEEDS_UPDATE') ? { flange: num(app.flange), barrel: num(app.barrel), innerWidth: num(app.innerWidth), outerWidth: num(app.outerWidth), capacity: num(app.capacity), maxWeight: num(app.maxWeight), clearanceMm: app.clearanceMm != null ? Number(app.clearanceMm) : null, description: app.description } : null,
    usage: { drumsUsedPerCableRows: u?.rows ?? 0, totalTimesUsed: u?.times ?? 0, inPutUpToDrums: putupByDrum.has(no) },
  });
}
const appDrumsNotInC2 = appDrums.filter((d) => !matchedDrumCodes.has(d.drumCode));
for (const d of appDrumsNotInC2) {
  drumMatching.push({ sourceFile: null, sourceSheet: null, sourceRowNumber: null, drumNo: null, designation: null, class: null, category: null, matchCategory: 'APP_ONLY_NOT_IN_C2_DRUMS_SHEET', matchRule: 'app DrumMaster row with no C2 Drums row', appDrumCode: d.drumCode, appDescription: d.description, differingFields: [], notes: `INFERENCE twin check, C2 drums with identical flange/Core=barrel/Usable=inner/Total=outer/MaxLoad=capacity: [${stDrm.filter((r) => eqNum(num(r.raw['Flange Diameter mm']), num(d.flange)) && eqNum(num(r.raw['Core Diameter mm']), num(d.barrel)) && eqNum(num(r.raw['Usable Width mm']), num(d.innerWidth)) && eqNum(num(r.raw['Total Width mm']), num(d.outerWidth)) && eqNum(num(r.raw['Max Load kg']), num(d.capacity))).map((r) => s(r.raw['Drum No.'])).join(', ')}]; flange=${num(d.flange)} barrel=${num(d.barrel)} inner=${num(d.innerWidth)} outer=${num(d.outerWidth)} cap=${num(d.capacity)}; in Drums Used per Cable: ${usageByDrum.has(d.drumCode)}; in Put-up to Drums: ${putupByDrum.has(d.drumCode)}` });
}
out.cableMissingSummary = dist(cableMissing, (x) => `${x.matchCategory}|${x.itemCodeStatus}`);
out.drumMissingSummary = { byCategory: dist(drumMissing, (x) => x.matchCategory), missingStagingByCategory: dist(drumMissing, (x) => x.matchCategory + '|' + x.missingFieldsInStaging.join(',')), missingAfterApp: dist(drumMissing, (x) => x.matchCategory + '|' + x.missingFieldsAfterAppMaster.join(',')) };
out.drum = { categoryCounts: dcat, diffFieldCounter: dDiff, appDrumCount: appDrums.length, appOnly: appDrumsNotInC2.map((d) => ({ drumCode: d.drumCode, description: d.description, flange: num(d.flange), barrel: num(d.barrel), inner: num(d.innerWidth), outer: num(d.outerWidth), capacity: num(d.capacity) })),
  conventions: conv, conventionSamples: convTable.slice(0, 12), classDist: dist(stDrm, (r) => s(r.raw['Class'])), newByClass: dist(drumMatching.filter((x) => x.matchCategory === 'NEW'), (x) => x.class ?? ''),
  ewdInC2: stDrm.filter((r) => /^EWD/.test(s(r.raw['Drum No.']))).length,
  appDescEqualsExtraOrDesignationAny: appDrums.filter((d) => stDrm.some((r) => normText(r.raw['Designation']) === normText(d.description))).length,
  flangeZeroOrBlank: stDrm.filter((r) => !(num(r.raw['Flange Diameter mm']) && num(r.raw['Flange Diameter mm'])! > 0)).length,
  newWithFlangeZero: drumMissing.filter((x) => x.matchCategory === 'NEW' && x.flags.length).length,
  newUsedInUsageSheet: drumMissing.filter((x) => x.matchCategory === 'NEW' && x.usage.drumsUsedPerCableRows > 0).length,
  newInPutUp: drumMissing.filter((x) => x.matchCategory === 'NEW' && x.usage.inPutUpToDrums).length,
  newUsedOrInPutUp: drumMissing.filter((x) => x.matchCategory === 'NEW' && (x.usage.drumsUsedPerCableRows > 0 || x.usage.inPutUpToDrums)).length,
  newCapInExtraInfo: drumMissing.filter((x) => x.matchCategory === 'NEW' && /cap\.?\s*=/i.test(String(x.rawRelatedC2Columns['Extra Info'] ?? ''))).length,
  newMaxLoadPositive: drumMissing.filter((x) => x.matchCategory === 'NEW' && Number(x.rawRelatedC2Columns['Max Load kg']) > 0).length,
  newCoreDiameterPositive: drumMissing.filter((x) => x.matchCategory === 'NEW' && Number(x.rawRelatedC2Columns['Core Diameter mm']) > 0).length,
  newTotalWidthPositive: drumMissing.filter((x) => x.matchCategory === 'NEW' && Number(x.rawRelatedC2Columns['Total Width mm']) > 0).length,
  newUsableWidthPositive: drumMissing.filter((x) => x.matchCategory === 'NEW' && Number(x.rawRelatedC2Columns['Usable Width mm']) > 0).length,
};
// usage sheet Class values / drums in usage not in Drums sheet
out.usageClass = dist(usage, (r) => s(r['Class']));
{
  const drumNos = new Set(stDrm.map((r) => s(r.raw['Drum No.'])));
  const lc = new Set(usage.map((u) => s(u['Drum / LC Type'])));
  out.usageLcTypeDistinct = lc.size;
  out.usageLcTypeInDrumsSheet = [...lc].filter((x) => drumNos.has(x)).length;
  out.usageLcTypeNotInDrumsSheetSample = [...lc].filter((x) => !drumNos.has(x)).slice(0, 15);
  out.usageClassOfLcNotInDrums = dist(usage.filter((u) => !drumNos.has(s(u['Drum / LC Type']))), (u) => s(u['Class']));
}

// =====================================================================================
// 5. MATERIAL NO. ACROSS SHEETS
// =====================================================================================
const mbomParents: string[] = rj('inputs/mbom_parents.json');
const mbomComponents: string[] = rj('inputs/mbom_components.json');
const setOf = (rows: any[], col: string) => new Set(rows.map((r) => s(r[col])).filter(Boolean));
const sets: Record<string, Set<string>> = {
  'All Materials.Material No.': setOf(allMat, 'Material No.'),
  'Cables.Material No.': setOf(cablesX, 'Material No.'),
  'Drums.Drum No.': setOf(drumsX, 'Drum No.'),
  'Put-up to Drums.Drum No.': setOf(putup, 'Drum No.'),
  'Drums Used per Cable.Material No.': setOf(usage, 'Material No.'),
  'Drums Used per Cable.Drum / LC Type': setOf(usage, 'Drum / LC Type'),
  'DBOM.DBOM / Material No.': setOf(dbom, 'DBOM / Material No.'),
  'DBOM Items.DBOM / Material No.': setOf(dbomItems, 'DBOM / Material No.'),
  'DBOM Items.Component No.': setOf(dbomItems, 'Component No.'),
  'Routings.Material No.': setOf(routings, 'Material No.'),
  'MBOM.Material No. (parent)': new Set(mbomParents.filter(Boolean)),
  'MBOM.Component No.': new Set(mbomComponents.filter(Boolean)),
  'APP CableMaster.materialNumber': new Set(appCables.map((c) => c.materialNumber)),
};
const names = Object.keys(sets);
const overlap: Record<string, Record<string, number>> = {};
for (const a of names) { overlap[a] = {}; for (const b of names) { let n = 0; for (const v of sets[a]) if (sets[b].has(v)) n++; overlap[a][b] = n; } }
// kind/type of materials per sheet via All Materials
const kindOf = (v: string) => { const r = allMatByNo.get(v)?.[0]; return r ? `${s(r['Kind'])}|${s(r['Type'])}` : 'NOT_IN_ALL_MATERIALS'; };
const kindDist: Record<string, Record<string, number>> = {};
for (const n of names) { if (n.startsWith('Drums.') || n.includes('Drum No.') || n.includes('LC Type') || n.startsWith('APP')) continue; const m: Record<string, number> = {}; for (const v of sets[n]) { const k = kindOf(v); m[k] = (m[k] ?? 0) + 1; } kindDist[n] = m; }
const dupInAllMat = [...allMatByNo.entries()].filter(([, v]) => v.length > 1).length;
const inventory = [
  { file: F1, sheet: 'All Materials', column: 'Material No.', identifies: 'Any C2 material (cable/finished, semi, wire, raw/other kinds) - master list of materials', distinct: sets['All Materials.Material No.'].size, rows: allMat.length },
  { file: F1, sheet: 'All Materials', column: 'C2 No.', identifies: 'C2 alternate code for the same material (not the Eland item code)', distinct: setOf(allMat, 'C2 No.').size, rows: allMat.length },
  { file: F1, sheet: 'Cables', column: 'Material No.', identifies: 'Material of Kind/Type listed in the sheet (see kindDistribution); NOT only finished cables', distinct: sets['Cables.Material No.'].size, rows: cablesX.length },
  { file: F1, sheet: 'Cables', column: 'C2 No.', identifies: 'C2 alternate code for the material', distinct: setOf(cablesX, 'C2 No.').size, rows: cablesX.length },
  { file: F1, sheet: 'Cables', column: 'Put-up', identifies: 'Put-up (packaging) type name - links to Put-up to Drums.Put-up', distinct: setOf(cablesX, 'Put-up').size, rows: cablesX.length },
  { file: F1, sheet: 'Drums', column: 'Drum No.', identifies: 'Drum / spool / basket / coil type (drum entity)', distinct: sets['Drums.Drum No.'].size, rows: drumsX.length },
  { file: F1, sheet: 'Put-up to Drums', column: 'Put-up', identifies: 'Put-up type', distinct: setOf(putup, 'Put-up').size, rows: putup.length },
  { file: F1, sheet: 'Put-up to Drums', column: 'Drum No.', identifies: 'Drum entity (links to Drums.Drum No.)', distinct: sets['Put-up to Drums.Drum No.'].size, rows: putup.length },
  { file: F1, sheet: 'Drums Used per Cable', column: 'Material No.', identifies: 'Material (cable or other material) that was packed on the drum', distinct: sets['Drums Used per Cable.Material No.'].size, rows: usage.length },
  { file: F1, sheet: 'Drums Used per Cable', column: 'Drum / LC Type', identifies: 'Drum entity or LC (coil) type (Class DRUM/COIL/...)', distinct: sets['Drums Used per Cable.Drum / LC Type'].size, rows: usage.length },
  { file: F2, sheet: 'DBOM', column: 'DBOM / Material No.', identifies: 'Parent material (design BOM owner)', distinct: sets['DBOM.DBOM / Material No.'].size, rows: dbom.length },
  { file: F2, sheet: 'DBOM', column: 'C2 No.', identifies: 'C2 alternate code of the parent', distinct: setOf(dbom, 'C2 No.').size, rows: dbom.length },
  { file: F2, sheet: 'DBOM Items', column: 'DBOM / Material No.', identifies: 'Parent material (design BOM owner)', distinct: sets['DBOM Items.DBOM / Material No.'].size, rows: dbomItems.length },
  { file: F2, sheet: 'DBOM Items', column: 'Component No.', identifies: 'Component material (raw/semi) consumed by the parent', distinct: sets['DBOM Items.Component No.'].size, rows: dbomItems.length },
  { file: F2, sheet: 'Routings', column: 'Material No.', identifies: 'Parent material the routing produces', distinct: sets['Routings.Material No.'].size, rows: routings.length },
  { file: F2, sheet: 'Routings', column: 'C2 No.', identifies: 'C2 alternate code of the parent', distinct: setOf(routings, 'C2 No.').size, rows: routings.length },
  { file: F3, sheet: 'MBOM (Preferred Routing)', column: 'Material No.', identifies: 'Parent material produced (staged rows in dev DB, distinct values)', distinct: sets['MBOM.Material No. (parent)'].size, rows: 425746 },
  { file: F3, sheet: 'MBOM (Preferred Routing)', column: 'Component No.', identifies: 'Component material consumed in the operation', distinct: sets['MBOM.Component No.'].size, rows: 425746 },
];
// cable-key reliability: kind distribution within Cables sheet, C2 No uniqueness
out.crossSheetExtras = {
  allMaterialsDuplicateMaterialNo: dupInAllMat,
  cablesSheetKindType: out.cableKindType,
  cablesInAllMaterials: [...sets['Cables.Material No.']].filter((v) => sets['All Materials.Material No.'].has(v)).length,
  cablesWithDbom: [...sets['Cables.Material No.']].filter((v) => sets['DBOM.DBOM / Material No.'].has(v)).length,
  cablesWithRouting: [...sets['Cables.Material No.']].filter((v) => sets['Routings.Material No.'].has(v)).length,
  cablesWithMbom: [...sets['Cables.Material No.']].filter((v) => sets['MBOM.Material No. (parent)'].has(v)).length,
  cablesWithDrumUsage: [...sets['Cables.Material No.']].filter((v) => sets['Drums Used per Cable.Material No.'].has(v)).length,
  appCablesWithDbom: [...sets['APP CableMaster.materialNumber']].filter((v) => sets['DBOM.DBOM / Material No.'].has(v)).length,
  appCablesWithRouting: [...sets['APP CableMaster.materialNumber']].filter((v) => sets['Routings.Material No.'].has(v)).length,
  appCablesWithMbom: [...sets['APP CableMaster.materialNumber']].filter((v) => sets['MBOM.Material No. (parent)'].has(v)).length,
  appCablesWithDrumUsage: [...sets['APP CableMaster.materialNumber']].filter((v) => sets['Drums Used per Cable.Material No.'].has(v)).length,
  c2NoUniqueInCables: setOf(cablesX, 'C2 No.').size,
  cablesBlankC2No: cablesX.filter((r) => !s(r['C2 No.'])).length,
  drumNoOverlap: { drumsSheetVsPutup: overlap['Drums.Drum No.']['Put-up to Drums.Drum No.'], drumsSheetVsUsageLcType: overlap['Drums.Drum No.']['Drums Used per Cable.Drum / LC Type'] },
  numericVsNonNumericInAllMaterials: dist(allMat, (r) => (/^\d{8}$/.test(s(r['Material No.'])) ? '8-digit' : /^\d+$/.test(s(r['Material No.'])) ? 'numeric-other-length' : 'non-numeric')),
  cablesSheetMatNoPattern: dist(cablesX, (r) => (/^\d{8}$/.test(s(r['Material No.'])) ? '8-digit' : /^\d+$/.test(s(r['Material No.'])) ? 'numeric-other-length' : s(r['Material No.']) ? 'non-numeric' : 'blank')),
};
wj('material_no_crosssheet.json', { inventory, overlapMatrixDistinctValues: overlap, setSizes: Object.fromEntries(names.map((n) => [n, sets[n].size])), kindTypeDistributionPerSet: kindDist, extras: out.crossSheetExtras });

// =====================================================================================
// write outputs
// =====================================================================================
wj('cable_matching.json', cableMatching);
wj('drum_matching.json', drumMatching);
wj('cable_missing_codes.json', cableMissing);
wj('drum_missing_attributes.json', drumMissing);
wj('analysis_stats.json', out);
console.log(JSON.stringify({ rowCounts: out.sheetRowCounts, stagedEqualsXlsx: out.stagedEqualsXlsx, cable: out.cable, drum: out.drum.categoryCounts }, null, 1));
