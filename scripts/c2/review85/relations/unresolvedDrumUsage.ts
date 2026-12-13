// READ-ONLY: classifies unresolved CABLE_DRUM_USAGE relations in the REVIEW-% batch. SELECT/find only.
import { PrismaClient } from '@prisma/client';
import { writeFileSync } from 'node:fs';

const OUT = 'docs/import-center/task-8.5-final/data';
const prisma = new PrismaClient();
const s = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

const NON_DRUM_WORDS = ['COIL', 'LC', 'CARTON', 'CARTOON', 'BOX', 'CARDBOARD', 'PALLET', 'SPOOL', 'REEL', 'BAG', 'ROLL', 'BUNDLE', 'CARTON', 'WOODEN', 'STEEL', 'PLASTIC'];

// Normalization rules, applied in order; first rule yielding a drum-key match is recorded.
const RULES: { name: string; fn: (v: string) => string }[] = [
  { name: 'trim', fn: (v) => v.trim() },
  { name: 'collapse_whitespace', fn: (v) => v.trim().replace(/\s+/g, ' ') },
  { name: 'case_insensitive', fn: (v) => v.trim().replace(/\s+/g, ' ').toUpperCase() },
  { name: 'strip_punctuation_and_spaces', fn: (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '') },
  { name: 'strip_leading_zeros', fn: (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+(?=.)/, '') },
  { name: 'zero_pad_numeric_part', fn: (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/([A-Z]+)0+(\d)/, '$1$2') },
];

async function main() {
  const [{ current_database }] = await prisma.$queryRaw<{ current_database: string }[]>`select current_database()`;
  console.log('db', current_database);
  const batches = await prisma.importBatch.findMany({ where: { batchNumber: { startsWith: 'REVIEW-' } }, select: { id: true, batchNumber: true } });
  if (batches.length !== 1) throw new Error('expected exactly one REVIEW batch, got ' + batches.length);
  const batchId = batches[0].id;

  const sheets = await prisma.importSourceSheet.findMany({ where: { batchId }, select: { id: true, sheetName: true, selectedDataType: true, file: { select: { fileName: true } } } });
  const sheetBy = (t: string) => sheets.find((x) => x.selectedDataType === t)!;
  const usageSheet = sheetBy('c2_drum_usage');

  // reference sets
  const drumKeys = new Set<string>();
  for (const r of await prisma.importSourceRow.findMany({ where: { batchId, status: { not: 'DUPLICATE' }, sheet: { selectedDataType: 'c2_drum' } }, select: { normalizedJson: true } }))
    { const k = s((r.normalizedJson as any)?.drumCode); if (k) drumKeys.add(k); }
  const putUpDrumKeys = new Set<string>();
  const putUpCodes = new Set<string>();
  for (const r of await prisma.importSourceRow.findMany({ where: { batchId, status: { not: 'DUPLICATE' }, sheet: { selectedDataType: 'c2_putup_drum' } }, select: { normalizedJson: true } })) {
    const j = r.normalizedJson as any; if (s(j?.drumCode)) putUpDrumKeys.add(s(j.drumCode)!); if (s(j?.putUpCode)) putUpCodes.add(s(j.putUpCode)!);
  }
  const masterKeys = new Set((await prisma.drumMaster.findMany({ select: { drumCode: true } })).map((d) => d.drumCode));
  const resolvable = new Set([...drumKeys, ...masterKeys]);

  // unresolved relations
  const unresolvedRel = await prisma.importRelation.findMany({ where: { batchId, relationType: 'CABLE_DRUM_USAGE', resolved: false }, select: { fromKey: true, toKey: true } });
  const totalRel = await prisma.importRelation.count({ where: { batchId, relationType: 'CABLE_DRUM_USAGE' } });
  const resolvedRel = await prisma.importRelation.count({ where: { batchId, relationType: 'CABLE_DRUM_USAGE', resolved: true } });
  const relNullSourceRow = await prisma.importRelation.count({ where: { batchId, relationType: 'CABLE_DRUM_USAGE', sourceRowId: null } });
  const unresolvedKeyCount = new Map<string, number>();
  for (const r of unresolvedRel) { const k = r.fromKey + '\u0000' + r.toKey; unresolvedKeyCount.set(k, (unresolvedKeyCount.get(k) ?? 0) + 1); }

  // all usage rows
  const usageRows = await prisma.importSourceRow.findMany({ where: { batchId, sheetId: usageSheet.id }, select: { id: true, rowNumber: true, rawJson: true, normalizedJson: true, status: true }, orderBy: { rowNumber: 'asc' } });

  const normIndex = new Map<string, Map<string, string>>(); // rule -> normalizedKey -> original drum key
  const ambiguous = new Map<string, Set<string>>();
  for (const rule of RULES) {
    const m = new Map<string, string>(); const amb = new Set<string>();
    for (const k of resolvable) { const nk = rule.fn(k); if (m.has(nk) && m.get(nk) !== k) amb.add(nk); m.set(nk, k); }
    normIndex.set(rule.name, m); ambiguous.set(rule.name, amb);
  }
  // prefix/suffix rule: value starts/ends with a drum key (only if key length>=3) or key starts with value (unique)
  const keysSorted = [...resolvable].filter((k) => k.length >= 3).sort((a, b) => b.length - a.length);

  const records: any[] = [];
  const noRelationRows: any[] = [];
  const consumed = new Map<string, number>();
  for (const row of usageRows) {
    const n = (row.normalizedJson as any) ?? {};
    const mat = s(n.materialNumber); const drum = s(n.drumCode);
    if (row.status === 'DUPLICATE') continue;
    if (!mat || !drum) { noRelationRows.push({ rowNumber: row.rowNumber, materialNumber: mat, drumCode: drum, status: row.status }); continue; }
    const key = mat + '\u0000' + drum;
    const left = unresolvedKeyCount.get(key) ?? 0; const used = consumed.get(key) ?? 0;
    if (used >= left) continue;
    consumed.set(key, used + 1);

    const raw = row.rawJson as Record<string, unknown>;
    const val = drum;
    const upper = val.trim().toUpperCase();
    let category = 'OTHER'; let rule: string | null = null; let cand: string | null = null; let reason = '';
    // identifier mismatch first (before packaging category), to detect genuine matches
    for (const r of RULES) {
      const nk = r.fn(val);
      const hit = normIndex.get(r.name)!.get(nk);
      if (hit && !ambiguous.get(r.name)!.has(nk) && hit !== val) { rule = r.name; cand = hit; break; }
    }
    if (!rule) {
      const nk = val.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const pre = keysSorted.find((k) => { const kk = k.toUpperCase().replace(/[^A-Z0-9]/g, ''); return kk.length >= 3 && nk !== kk && (nk.startsWith(kk) || nk.endsWith(kk)); });
      if (pre) { rule = 'prefix_suffix_contains_drum_key'; cand = pre; }
    }
    const packagingKind = /\bCOILS?\b/.test(upper) ? "COIL" : (/\bLC\b/.test(upper) ? "LC" : (/CARTON|CARTOON|SPOOL|BOX|PALLET|BAG|ROLL|BUNDLE|REEL/.test(upper) ? "OTHER_PACKAGING_WORD" : null));
    const stem = val.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/\d+$/, "");
    const similar = rule ? [] : [...resolvable].filter((k) => k.toUpperCase().replace(/[^A-Z0-9]/g, "").startsWith(val.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, Math.max(5, val.replace(/[^A-Za-z0-9]/g, "").length - 2)))).slice(0, 10);
    if (rule) { category = 'POTENTIAL_IDENTIFIER_MISMATCH'; reason = `Original value does not equal any drum key but matches "${cand}" after rule ${rule}.`; }
    else if (!val.trim()) { category = 'EMPTY'; reason = 'Blank drum reference.'; }
    else if (upper === 'COIL' || /^(AIR |OTHER |WOODEN |STEEL )?COILS?$/.test(upper) || upper.endsWith(' COILS') || upper.endsWith(' COIL')) { category = 'COIL'; reason = 'Value is a coil packaging type, not a drum code present in the Drums sheet/DrumMaster.'; }
    else if (upper === 'LC' || /^LC[\s_-]/.test(upper) || /\bLC\b/.test(upper)) { category = 'LC'; reason = 'Value contains an LC (loose coil / LC type) marker, not a drum code.'; }
    else if (/CARTON|CARTOON|BOX|PALLET|BAG|ROLL|BUNDLE|REEL|SPOOL|COIL/.test(upper) && !/^[A-Z]{1,4}\d+/.test(upper)) { category = 'OTHER_PACKAGING_WORD'; reason = 'Packaging word, not in the drum reference set.'; }
    else { category = 'OTHER'; reason = 'No normalization rule matched any drum key.'; }
    records.push({
      sourceFile: usageSheet.file.fileName, sourceSheet: usageSheet.sheetName, sourceRowNumber: row.rowNumber,
      cableMaterialNo: mat, originalDrumValue: val, lcTypeName: s(n.lcTypeName), drumClass: s(n.drumClass), relationType: 'CABLE_DRUM_USAGE',
      category, normalizationRuleMatched: rule, candidateDrumKey: cand,
      inPutUpToDrumsDrumColumn: putUpDrumKeys.has(val), inPutUpToDrumsPutUpColumn: putUpCodes.has(val),
      reason, packagingKind, similarDrumKeysNotMatched: similar, rawColumns: raw,
    });
  }
  const unmatched = [...unresolvedKeyCount.entries()].filter(([k, c]) => (consumed.get(k) ?? 0) < c);

  const byCat: Record<string, number> = {}; const byRule: Record<string, number> = {}; const freq = new Map<string, { value: string; count: number; category: string; classValues: Set<string>; lcTypeNames: Set<string> }>();
  for (const r of records) {
    byCat[r.category] = (byCat[r.category] ?? 0) + 1;
    if (r.normalizationRuleMatched) byRule[r.normalizationRuleMatched] = (byRule[r.normalizationRuleMatched] ?? 0) + 1;
    const f = freq.get(r.originalDrumValue) ?? { value: r.originalDrumValue, count: 0, category: r.category, classValues: new Set(), lcTypeNames: new Set() };
    f.count++; if (r.drumClass) f.classValues.add(r.drumClass); if (r.lcTypeName) f.lcTypeNames.add(r.lcTypeName); freq.set(r.originalDrumValue, f);
  }
  const freqArr = [...freq.values()].sort((a, b) => b.count - a.count).map((f) => ({ value: f.value, count: f.count, category: f.category, classValues: [...f.classValues], lcTypeNames: [...f.lcTypeNames], inPutUpToDrumsDrumColumn: putUpDrumKeys.has(f.value), inPutUpToDrumsPutUpColumn: putUpCodes.has(f.value) }));
  const distinctCables = new Set(records.map((r) => r.cableMaterialNo)).size;
  // classes in the usage sheet overall (resolved vs unresolved)
  const classCross: Record<string, { resolved: number; unresolved: number }> = {};
  for (const row of usageRows) {
    const n = (row.normalizedJson as any) ?? {}; const d = s(n.drumCode); if (!d) continue;
    const c = s(n.drumClass) ?? '(none)'; classCross[c] ??= { resolved: 0, unresolved: 0 };
    classCross[c][resolvable.has(d) ? 'resolved' : 'unresolved']++;
  }

  const summary = {
    generatedFrom: { database: current_database, batchNumber: batches[0].batchNumber, batchId },
    relationCounts: { total: totalRel, resolved: resolvedRel, unresolved: unresolvedRel.length, relationsWithSourceRowId: totalRel - relNullSourceRow },
    unresolvedRecordsJoinedToSourceRows: records.length, unresolvedRelationsNotJoined: unmatched.length,
    usageSheetStagedRows: usageRows.length, usageRowsWithoutRelation_missingMaterialOrDrum: noRelationRows,
    referenceSets: { drumsSheetDistinctDrumCodes: drumKeys.size, putUpToDrumsDistinctDrumCodes: putUpDrumKeys.size, putUpToDrumsDistinctPutUpCodes: putUpCodes.size, drumMasterRows: masterKeys.size, putUpDrumKeysNotInDrumsSheet: [...putUpDrumKeys].filter((k) => !drumKeys.has(k)) },
    countsPerCategory: byCat, countsPerNormalizationRule: byRule, distinctCablesAffected: distinctCables, distinctDrumValues: freqArr.length,
    classColumnVsResolution: classCross,
    valueFrequencyTable: freqArr,
  };
  writeFileSync(`${OUT}/unresolved_cable_drum_usage.json`, JSON.stringify(records, null, 1));
  writeFileSync(`${OUT}/unresolved_cable_drum_usage_summary.json`, JSON.stringify(summary, null, 1));
  console.log(JSON.stringify({ ...summary, valueFrequencyTable: freqArr.slice(0, 40), usageRowsWithoutRelation_missingMaterialOrDrum: noRelationRows.length }, null, 1));
}
main().finally(() => prisma.$disconnect());
