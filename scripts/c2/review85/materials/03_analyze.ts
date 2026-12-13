// Builds the 3 JSON deliverables + stats (stats.json) from the workbook (file 1) and the cached DB reads.
// READ-ONLY. All classifications are INFERENCE pending Technical Office confirmation.
import fs from 'node:fs';
import XLSX from 'xlsx';
import { loadAll, signalsFor } from './signals';
import { OUT_DIR, FILE1, cacheFile, norm, wj } from './lib';

const J = (n: string) => JSON.parse(fs.readFileSync(cacheFile(n), 'utf8'));
const L = loadAll();
const firstDbom = new Map<string, any>(J('components_first_dbom.json').map((x: any) => [x.component_no, x]));
const firstMbom = new Map<string, any>(J('components_first_mbom.json').map((x: any) => [x.component_no, x]));
const relations: { fromKey: string; resolved: boolean }[] = J('relations.json');

type Cat = 'RAW_MATERIAL' | 'SEMI_FINISHED' | 'FINISHED_CABLE' | 'PACKAGING_OR_DRUM' | 'OTHER' | 'UNCLEAR';
const SIGS = ['inCablesSheet', 'inDrumsSheet', 'inDrumsUsedPerCable', 'dbomHeader', 'dbomItemsParent', 'routingParent', 'mbomParent', 'producedInHouse', 'usedAsComponent', 'inAppRawMaterialExact', 'inAppCableMaster'] as const;

function classify(r: any, s: ReturnType<typeof signalsFor>): { cat: Cat; conf: 'high' | 'medium' | 'low'; why: string } {
  const kind = r.Kind, type = r.Type;
  if (!s.hasMaterialNo) return { cat: 'UNCLEAR', conf: 'low', why: 'No Material No. in source (identified only by C2 No.); no cross-sheet evidence can be computed (BOM/Routing sheets key on Material No.).' };
  if (type === 'Drum' || s.inDrumsSheet)
    return { cat: 'PACKAGING_OR_DRUM', conf: s.inDrumsSheet ? 'high' : 'medium', why: `Type=Drum${s.inDrumsSheet ? '; Material No. is a Drum No. in the Drums sheet' : '; but Material No. not found as Drum No. in Drums sheet'}. C2 Kind='${kind}' (raw) is a stock-category label, the object is a drum/spool.` };
  if (kind === 'provision')
    return { cat: 'OTHER', conf: 'medium', why: "C2 Kind='provision'; never a component, never produced, in no other sheet (designations look like dies/tooling - name hint only)." };
  if (kind === 'raw') {
    if (s.producedInHouse) return { cat: 'UNCLEAR', conf: 'low', why: "C2 Kind='raw' but the material is produced in-house (DBOM/Routing/MBOM parent): conflicting evidence." };
    if (String(r['Material No.']) === String(r.Designation)) return { cat: 'UNCLEAR', conf: 'low', why: "C2 Kind='raw' but Material No. equals its designation (pseudo-item such as 'Rewinding' = a service/operation, not a stocked material)." };
    if (s.usedAsComponent) return { cat: 'RAW_MATERIAL', conf: 'high', why: "C2 Kind='raw'; consumed as a component in DBOM/MBOM; never produced in-house (no DBOM/Routing/MBOM parent) => purchased." };
    return { cat: 'RAW_MATERIAL', conf: 'medium', why: "C2 Kind='raw'; never produced in-house; but not used as a component in any staged DBOM/MBOM row (unused)." };
  }
  if (kind === 'semi') {
    if (s.producedInHouse) return { cat: 'SEMI_FINISHED', conf: s.usedAsComponent ? 'high' : 'medium', why: `C2 Kind='semi'; produced in-house (DBOM/Routing/MBOM parent)${s.usedAsComponent ? '; consumed as a component of other materials' : '; not consumed as a component in staged BOMs'}${s.inCablesSheet ? '; also listed in the Cables sheet (semi cable)' : ''}.` };
    return { cat: 'UNCLEAR', conf: 'low', why: "C2 Kind='semi' but no DBOM/Routing/MBOM parent evidence: cannot confirm it is produced in-house." };
  }
  if (kind === 'finished') {
    if (type === 'Cable') {
      if (s.inCablesSheet && s.producedInHouse) return { cat: 'FINISHED_CABLE', conf: 'high', why: "C2 Kind='finished', Type=Cable, in Cables sheet, produced in-house, never consumed as a component." };
      return { cat: 'UNCLEAR', conf: 'low', why: `C2 Kind='finished' Type=Cable but ${[s.inCablesSheet ? '' : 'not in Cables sheet', s.producedInHouse ? '' : 'no DBOM/Routing/MBOM parent evidence (never produced in staged BOM data)'].filter(Boolean).join(' and ')}.` };
    }
    if (s.usedAsComponent) return { cat: 'UNCLEAR', conf: 'low', why: `C2 Kind='finished' (Type=${type}) but also consumed as a component in other BOMs (${s.usedAsComponentCount} lines): conflicting evidence.` };
    if (s.producedInHouse) return { cat: 'FINISHED_CABLE', conf: 'medium', why: `C2 Kind='finished', Type=${type} (sold wire/core/conductor product, e.g. building wire, overhead conductor), produced in-house, never consumed as a component; NOT in Cables sheet.` };
    return { cat: 'UNCLEAR', conf: 'low', why: `C2 Kind='finished' Type=${type} without production evidence.` };
  }
  return { cat: 'UNCLEAR', conf: 'low', why: `Unknown Kind '${kind}'.` };
}

// ---------- match helpers (APP / DEV RawMaterial vs All Materials) ----------
const amByMN = new Map<string, number[]>(), amByC2 = new Map<string, number[]>(), amByNormMN = new Map<string, number[]>(), amByNormC2 = new Map<string, number[]>();
const push = (m: Map<string, number[]>, k: string, i: number) => { (m.get(k) ?? m.set(k, []).get(k)!).push(i); };
L.am.forEach((r, i) => { if (r['Material No.'] != null) { push(amByMN, String(r['Material No.']), i); push(amByNormMN, norm(r['Material No.']), i); } if (r['C2 No.']) { push(amByC2, String(r['C2 No.']), i); push(amByNormC2, norm(r['C2 No.']), i); } });
const appCodes = new Set<string>(L.app.map((x: any) => x.code)); const devCodes = new Set<string>(L.dev.map((x: any) => x.code));
const appNorm = new Map<string, string[]>(); L.app.forEach((x: any) => { const k = norm(x.code); (appNorm.get(k) ?? appNorm.set(k, []).get(k)!).push(x.code); });
function appMatch(code: string | null, c2: string | null): { match: 'exact' | 'normalized' | 'no'; appCode: string | null; via: string | null } {
  if (code && appCodes.has(code)) return { match: 'exact', appCode: code, via: 'Material No. exact' };
  if (c2 && appCodes.has(c2)) return { match: 'exact', appCode: c2, via: 'C2 No. exact' };
  for (const [v, via] of [[code, 'Material No. normalized'], [c2, 'C2 No. normalized']] as const) { if (v) { const h = appNorm.get(norm(v)); if (h) return { match: 'normalized', appCode: h.join('|'), via }; } }
  return { match: 'no', appCode: null, via: null };
}

// ---------- classify All Materials ----------
const rows = L.am.map((r, i) => {
  const s = signalsFor(r, L); const c = classify(r, s);
  const mn = r['Material No.'] == null ? null : String(r['Material No.']);
  return { r, i, row: i + 2, s, ...c, dupKey: mn != null && (amByMN.get(mn)?.length ?? 0) > 1, app: appMatch(mn, r['C2 No.'] ?? null) };
});
const count = (a: any[], f: (x: any) => string) => { const m: Record<string, number> = {}; a.forEach((x) => { const k = f(x); m[k] = (m[k] || 0) + 1; }); return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1])); };

// ---------- all_materials_types.json ----------
const types = [...new Set(L.am.map((r) => String(r.Type)))].map((type) => {
  const rs = rows.filter((x) => String(x.r.Type) === type);
  const evidence: Record<string, number> = { rows: rs.length, rowsWithoutMaterialNo: rs.filter((x) => !x.s.hasMaterialNo).length };
  for (const k of SIGS) evidence[k] = rs.filter((x) => (x.s as any)[k]).length;
  evidence.neverProducedAndNeverUsedAsComponent = rs.filter((x) => !x.s.producedInHouse && !x.s.usedAsComponent).length;
  evidence.usedAsComponentLines = rs.reduce((a, x) => a + x.s.usedAsComponentCount, 0);
  const catBreak = count(rs, (x) => x.cat);
  const [topCat, topN] = Object.entries(catBreak)[0];
  const share = topN / rs.length;
  const byKind = Object.keys(count(rs, (x) => x.r.Kind)).map((kind) => {
    const k = rs.filter((x) => x.r.Kind === kind);
    const ev: Record<string, number> = { rows: k.length };
    for (const sg of SIGS) ev[sg] = k.filter((x) => (x.s as any)[sg]).length;
    return { kind, count: k.length, evidence: ev, categoryBreakdown: count(k, (x) => x.cat), confidenceBreakdown: count(k, (x) => x.conf) };
  });
  const split = Object.keys(catBreak).filter((c) => catBreak[c] / rs.length >= 0.02).length > 1;
  const ex: Record<string, any[]> = {};
  for (const c of Object.keys(catBreak)) ex[c] = rs.filter((x) => x.cat === c).slice(0, 5).map((x) => ({ row: x.row, materialNo: x.r['Material No.'], c2No: x.r['C2 No.'], designation: x.r.Designation, kind: x.r.Kind, status: x.r.Status, usedAsComponentLines: x.s.usedAsComponentCount, producedInHouse: x.s.producedInHouse }));
  const confidence = share >= 0.95 && !split ? 'high' : share >= 0.8 ? 'medium' : 'low';
  const rationale = split
    ? `Type alone is NOT decisive: rows split across ${Object.entries(catBreak).map(([c, n]) => `${c}=${n}`).join(', ')}. The split follows C2's own Kind column and the in-house production evidence (see byKind). proposedCategory is the majority category only.`
    : `All/almost all rows classify as ${topCat} (${topN}/${rs.length}) using Kind + production/usage evidence.`;
  return {
    type, count: rs.length,
    statusBreakdown: count(rs, (x) => String(x.r.Status)), blockedBreakdown: count(rs, (x) => String(x.r.Blocked)), kindBreakdown: count(rs, (x) => String(x.r.Kind)), familyBreakdown: count(rs, (x) => String(x.r.Family)),
    evidenceSignalCounts: evidence, proposedCategory: topCat as Cat, categoryBreakdown: catBreak, splitByKind: split, confidence, rationale, byKind, examples: ex,
    status: 'INFERENCE_PENDING_TECHNICAL_OFFICE',
  };
}).sort((a, b) => b.count - a.count);
const kindTable = count(L.am, (r) => `${r.Kind}|${r.Type}`);
wj(`${OUT_DIR}/all_materials_types.json`, {
  generatedFrom: { sourceFile: FILE1, sourceSheet: 'All Materials', headerRow: 1, columns: Object.keys(L.am[0]), dataRows: L.am.length, note: 'Evidence from staged DBOM/Routing/MBOM rows (REVIEW batch in dev DB, non-DUPLICATE rows), Cables/Drums sheets, and the C2 Kind column. All classifications are INFERENCE pending Technical Office confirmation.' },
  distributions: { kind: count(L.am, (r) => String(r.Kind)), type: count(L.am, (r) => String(r.Type)), status: count(L.am, (r) => String(r.Status)), blocked: count(L.am, (r) => String(r.Blocked)), family: count(L.am, (r) => String(r.Family)), kindByType: kindTable, proposedCategory: count(rows, (x) => x.cat), proposedCategoryByConfidence: count(rows, (x) => `${x.cat}|${x.conf}`) },
  rules: ['no Material No. -> UNCLEAR', "Type=Drum or Material No. in Drums sheet -> PACKAGING_OR_DRUM", "Kind=provision -> OTHER", "Kind=raw: produced in-house or Material No.==Designation -> UNCLEAR else RAW_MATERIAL (high if used as component, medium if unused)", "Kind=semi: produced in-house -> SEMI_FINISHED else UNCLEAR", "Kind=finished Type=Cable: in Cables sheet & produced -> FINISHED_CABLE else UNCLEAR; Kind=finished other Type: used as component -> UNCLEAR, produced & unused -> FINISHED_CABLE (medium)"],
  types,
}); 

// ---------- suspected_raw_materials.json ----------
const suspected = rows.filter((x) => x.cat === 'RAW_MATERIAL' || x.cat === 'UNCLEAR').map((x) => ({
  sourceFile: FILE1, sourceSheet: 'All Materials', sourceRowNumber: x.row,
  original: x.r,
  proposedCategory: x.cat, confidence: x.conf, status: 'INFERENCE_PENDING_TECHNICAL_OFFICE',
  evidence: { rationale: x.why, ...x.s, duplicateMaterialNoInSheet: x.dupKey, dbomItemLines: L.compMap.get(String(x.r['Material No.']))?.dbom_item_lines ?? 0, mbomLines: L.compMap.get(String(x.r['Material No.']))?.mbom_lines ?? 0 },
  inAppRawMaterial: x.app, usedAsComponentCount: x.s.usedAsComponentCount,
}));
wj(`${OUT_DIR}/suspected_raw_materials.json`, suspected);

// ---------- unresolved_component_raw_material.json ----------
const rowOfMN = (mn: string) => (amByMN.get(mn) ?? []).map((i) => rows[i]);
const cablesApp = new Set(L.cableApp);
const unresolved = relations.filter((x) => !x.resolved).map((rel) => {
  const cn = rel.fromKey; const comp = L.compMap.get(cn); const fd = firstDbom.get(cn); const fm = firstMbom.get(cn);
  const src = fd ?? fm; const srcFile = fd ? 'Energya_C2_Data_2_DBOM_Routing.xlsx' : 'Energya_C2_Data_3_MBOM.xlsx';
  const amRows = rowOfMN(cn); const am0 = amRows[0];
  const c2Rows = (amByC2.get(cn) ?? []).map((i) => rows[i]);
  const app = appMatch(cn, null); const inAppExact = appCodes.has(cn);
  const pih = am0 ? am0.s.producedInHouse : (L.dbom.has(cn) || L.dbomitem.has(cn) || L.routing.has(cn) || L.mbom.has(cn));
  const isCable = L.cableSet.has(cn) || cablesApp.has(cn);
  const cat: Cat | 'NOT_IN_ALL_MATERIALS' = am0 ? am0.cat : 'NOT_IN_ALL_MATERIALS';
  let outcome: string, reason: string;
  const base = 'Looked up exactly against dev-DB RawMaterial.code (3 seed rows only), not the application DB; ';
  if (!am0) { outcome = 'NOT_IN_ALL_MATERIALS'; reason = base + 'code is absent from All Materials.'; }
  else if (cat === 'RAW_MATERIAL' && inAppExact) { outcome = 'RAW_RESOLVABLE_AGAINST_APP_EXACT'; reason = base + 'All Materials Kind=raw, never produced in-house, and the exact code exists in APP RawMaterial (would resolve there).'; }
  else if (cat === 'RAW_MATERIAL') { outcome = 'RAW_CANDIDATE_NOT_IN_APP_RAWMATERIAL'; reason = base + `All Materials Kind=raw (Type=${am0.r.Type}), never produced in-house => purchased-material candidate, but no APP RawMaterial row with this code${app.match === 'normalized' ? ' (normalized match only: ' + app.appCode + ')' : ''}.`; }
  else if (cat === 'SEMI_FINISHED' && am0.r.Type === 'Cable') { outcome = 'SEMI_FINISHED_CABLE_TYPE_COMPONENT'; reason = base + 'Type=Cable Kind=semi: an in-house produced cable used as a component; not a raw material (D8: never FK to CableMaster either).'; }
  else if (cat === 'SEMI_FINISHED') { outcome = 'SEMI_FINISHED_PRODUCED_IN_HOUSE'; reason = base + `All Materials Kind=semi (Type=${am0.r.Type}), has its own DBOM/Routing/MBOM => produced in-house, so a raw-material match is not expected (D8).`; }
  else if (cat === 'PACKAGING_OR_DRUM') { outcome = 'PACKAGING_OR_DRUM'; reason = base + 'Type=Drum (Drums sheet) used as a BOM component (packaging/spool), not a RawMaterial row.'; }
  else if (cat === 'FINISHED_CABLE') { outcome = 'FINISHED_PRODUCT_AS_COMPONENT'; reason = base + 'classified finished yet used as component.'; }
  else { outcome = 'UNCLEAR'; reason = base + am0.why; }
  return {
    sourceFile: srcFile, sourceSheet: src?.sheet ?? null, sourceRowNumber: src?.row_number ?? null,
    firstMbomOccurrence: fm ? { sourceFile: 'Energya_C2_Data_3_MBOM.xlsx', sourceSheet: fm.sheet, sourceRowNumber: fm.row_number, parentMaterial: fm.parent, routingVariant: fm.routing_variant, operationNo: fm.operation_no } : null,
    firstDbomItemOccurrence: fd ? { sourceFile: 'Energya_C2_Data_2_DBOM_Routing.xlsx', sourceSheet: fd.sheet, sourceRowNumber: fd.row_number, parentMaterial: fd.parent, variant: fd.variant, position: fd.position } : null,
    parentMaterial: src?.parent ?? null, parentCount: comp?.parent_count ?? 0, parentSample: comp?.parent_sample ?? [],
    componentNo: cn, componentDescription: src?.designation ?? comp?.designations?.[0] ?? null, componentDescriptionAllMaterials: am0?.r.Designation ?? null,
    quantity: fm ? { quantity: fm.quantity, quantityInclScrap: fm.qty_incl_scrap, forQuantity: fm.for_quantity, unit: null, unitNote: 'No unit column in the C2 MBOM sheet; unit not available from source', source: 'first MBOM row' } : (fd ? { elementCount: fd.element_count, unit: null, unitNote: 'DBOM Items have only No. of Elements; no unit', source: 'first DBOM Items row' } : null),
    dbomItemLines: comp?.dbom_item_lines ?? 0, mbomLines: comp?.mbom_lines ?? 0, componentTypes: comp?.component_types ?? [],
    inAllMaterials: { found: !!am0, byMaterialNo: amRows.map((x) => ({ row: x.row, kind: x.r.Kind, type: x.r.Type, status: x.r.Status, blocked: x.r.Blocked })), duplicateMaterialNo: amRows.length > 1, c2NoMatchRows: c2Rows.map((x) => x.row), type: am0?.r.Type ?? null, kind: am0?.r.Kind ?? null, proposedCategory: cat, confidence: am0?.conf ?? null },
    inAppRawMaterial: { exact: inAppExact, normalized: app.match === 'normalized', appCode: app.appCode },
    inDevRawMaterial: devCodes.has(cn),
    producedInHouse: pih, producedIn: { dbomHeader: L.dbom.has(cn), dbomItems: L.dbomitem.has(cn), routing: L.routing.has(cn), mbom: L.mbom.has(cn) },
    isCable, isCableMasterInApp: cablesApp.has(cn),
    outcome, reason,
  };
});
wj(`${OUT_DIR}/unresolved_component_raw_material.json`, unresolved);

// ---------- stats for the findings doc ----------
const offWb = XLSX.read(fs.readFileSync('data/official-source/Raw Material List.xlsx'), { type: 'buffer' });
const off = XLSX.utils.sheet_to_json<any>(offWb.Sheets[offWb.SheetNames[0]], { defval: null });
const offCodes = new Set<string>(off.map((r) => String(r['Raw Material Code'])));
const rawRows = rows.filter((x) => x.cat === 'RAW_MATERIAL');
const nonEmpty = (f: string, a = rawRows) => a.filter((x) => x.r[f] != null && x.r[f] !== '').length;
const appByAm: Record<string, any> = {};
const exactMN = L.app.filter((a: any) => amByMN.has(a.code)), exactC2 = L.app.filter((a: any) => amByC2.has(a.code));
const normOnly = L.app.filter((a: any) => !amByMN.has(a.code) && !amByC2.has(a.code) && (amByNormMN.has(norm(a.code)) || amByNormC2.has(norm(a.code))));
const descMatch = exactMN.filter((a: any) => String(L.am[amByMN.get(a.code)![0]].Designation).trim() === String(a.description).trim()).length;
const descMismatch = exactMN.filter((a: any) => String(L.am[amByMN.get(a.code)![0]].Designation).trim() !== String(a.description).trim()).map((a: any) => [a.code, a.description, L.am[amByMN.get(a.code)![0]].Designation]);
const normCollisions = [...amByNormMN.entries()].filter(([, v]) => v.length > 1 && new Set(v.map((i) => String(L.am[i]['Material No.']))).size > 1).length;
const outcome = count(unresolved, (x) => x.outcome);
const outcomeLines: Record<string, { dbom: number; mbom: number }> = {};
unresolved.forEach((x) => { const o = (outcomeLines[x.outcome] ??= { dbom: 0, mbom: 0 }); o.dbom += x.dbomItemLines; o.mbom += x.mbomLines; });
const stats = {
  amRows: L.am.length, amDistinctMaterialNo: amByMN.size, amNullMaterialNo: L.am.filter((r) => r['Material No.'] == null).length, amDupMaterialNoKeys: [...amByMN.values()].filter((v) => v.length > 1).length, amDupC2NoKeys: [...amByC2.values()].filter((v) => v.length > 1).length,
  amNormalizedCollisionsAcrossDifferentMaterialNo: normCollisions,
  categories: count(rows, (x) => x.cat), categoriesByConfidence: count(rows, (x) => `${x.cat}|${x.conf}`),
  suspectedFileRows: suspected.length, rawRows: rawRows.length, rawRowsByType: count(rawRows, (x) => x.r.Type), rawUsedAsComponent: rawRows.filter((x) => x.s.usedAsComponent).length, rawNeverUsed: rawRows.filter((x) => !x.s.usedAsComponent).length,
  unclearRowsByReason: count(rows.filter((x) => x.cat === 'UNCLEAR'), (x) => `${x.r.Kind}|${x.r.Type}|${x.why.slice(0, 80)}`),
  rawFieldCoverage: { rows: rawRows.length, designation: nonEmpty('Designation'), designation2: nonEmpty('Designation 2'), family: nonEmpty('Family'), weightKgKm: nonEmpty('Weight kg/km'), outerDiameter: nonEmpty('Outer Diameter mm'), c2No: nonEmpty('C2 No.'), status: nonEmpty('Status'), blockedYes: rawRows.filter((x) => x.r.Blocked === 'Yes').length, statusBreakdown: count(rawRows, (x) => x.r.Status) , familyBreakdown: count(rawRows, (x) => String(x.r.Family)) },
  app: { rows: L.app.length, exactByMaterialNo: exactMN.length, exactByC2No: exactC2.length, normalizedOnly: normOnly.length, notInAllMaterials: L.app.filter((a: any) => !amByMN.has(a.code)).map((a: any) => a.code), amCategoryOfExactMatches: count(exactMN.map((a: any) => rows[amByMN.get(a.code)![0]]), (x) => `${x.cat}|${x.r.Type}`), descriptionEqualOnExact: descMatch, descriptionDiffOnExact: descMismatch.length, descDiffSamples: descMismatch.slice(0, 10), inOfficialRawMaterialList: L.app.filter((a: any) => offCodes.has(a.code)).length, officialListRows: off.length, officialListInAllMaterials: [...offCodes].filter((c) => amByMN.has(c)).length, uomBreakdown: count(L.app, (x) => x.uom), sourceBatch: count(L.app, (x) => String(x.sourceBatch)) },
  dev: { rows: L.dev.length, codes: [...devCodes], exactByMaterialNo: [...devCodes].filter((c) => amByMN.has(c)).length, exactByC2No: [...devCodes].filter((c) => amByC2.has(c)).length, normalized: [...devCodes].filter((c) => amByNormMN.has(norm(c)) || amByNormC2.has(norm(c))).length },
  components: { distinct: L.comps.length, relationsTotal: relations.length, relationsResolved: relations.filter((x) => x.resolved).length, inAllMaterialsByMaterialNo: unresolved.filter((x) => x.inAllMaterials.found).length, alsoByC2No: unresolved.filter((x) => x.inAllMaterials.c2NoMatchRows.length > 0).length, inAppExact: unresolved.filter((x) => x.inAppRawMaterial.exact).length, inAppNormalizedOnly: unresolved.filter((x) => x.inAppRawMaterial.normalized).length, inDevExact: unresolved.filter((x) => x.inDevRawMaterial).length, producedInHouse: unresolved.filter((x) => x.producedInHouse).length, isCable: unresolved.filter((x) => x.isCable).length, outcome, outcomeLines, byKindType: count(unresolved, (x) => `${x.inAllMaterials.kind}|${x.inAllMaterials.type}`), duplicateMaterialNoComponents: unresolved.filter((x) => x.inAllMaterials.duplicateMaterialNo).map((x) => x.componentNo), totalDbomItemLines: unresolved.reduce((a, x) => a + x.dbomItemLines, 0), totalMbomLines: unresolved.reduce((a, x) => a + x.mbomLines, 0) },
  appBomLinesNote: 'see findings (APP CableBomLine/GovernedBomLine distinct raw codes queried separately)',
};
wj(cacheFile('stats.json'), stats); wj(`${OUT_DIR}/materials_stats.json`, stats);
console.log(JSON.stringify(stats, null, 1));
