// READ-ONLY: extracts every NEGATIVE_VALUE issue in the REVIEW-% batch with its source row context. SELECT/find only.
import { PrismaClient } from '@prisma/client';
import { writeFileSync } from 'node:fs';

const OUT = 'docs/import-center/task-8.5-final/data';
const prisma = new PrismaClient();
const raw = (o: any, k: string) => (o && k in o ? o[k] : null);
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

function tally<T>(items: T[], key: (t: T) => string) {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return m;
}
const topN = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);

async function main() {
  const [{ current_database }] = await prisma.$queryRaw<{ current_database: string }[]>`select current_database()`;
  console.log('db', current_database);
  const batches = await prisma.importBatch.findMany({ where: { batchNumber: { startsWith: 'REVIEW-' } }, select: { id: true, batchNumber: true } });
  if (batches.length !== 1) throw new Error('expected exactly one REVIEW batch');
  const batchId = batches[0].id;

  const sheets = await prisma.importSourceSheet.findMany({ where: { batchId }, select: { id: true, sheetName: true, selectedDataType: true, file: { select: { fileName: true } } } });
  const sheetById = new Map(sheets.map((s) => [s.id, s]));
  const mappings = await prisma.sourceColumnMapping.findMany({ where: { batchId }, select: { sheetId: true, sourceColumnKey: true, sourceHeader: true, targetField: true, status: true } });
  const mapBy = new Map(mappings.filter((m) => m.targetField).map((m) => [m.sheetId + '|' + m.targetField, m]));

  const issues = await prisma.validationIssue.findMany({ where: { batchId, code: 'NEGATIVE_VALUE' }, orderBy: { id: 'asc' } });
  console.log('negative issues', issues.length, 'without rowId', issues.filter((i) => i.rowId === null).length);

  const rowIds = [...new Set(issues.map((i) => i.rowId!).filter((x) => x !== null))];
  const rowMap = new Map<bigint, { rowNumber: number; rawJson: any; normalizedJson: any; status: string }>();
  const otherIssues = new Map<bigint, { code: string; severity: string; field: string | null }[]>();
  for (let i = 0; i < rowIds.length; i += 3000) {
    const ids = rowIds.slice(i, i + 3000);
    for (const r of await prisma.importSourceRow.findMany({ where: { id: { in: ids } }, select: { id: true, rowNumber: true, rawJson: true, normalizedJson: true, status: true } })) rowMap.set(r.id, r);
    for (const x of await prisma.validationIssue.findMany({ where: { rowId: { in: ids } }, select: { id: true, rowId: true, code: true, severity: true, field: true } })) {
      const l = otherIssues.get(x.rowId!) ?? []; l.push({ code: x.code, severity: x.severity, field: x.field }); otherIssues.set(x.rowId!, l);
    }
  }

  const out: any[] = [];
  for (const iss of issues) {
    const sheet = sheetById.get(iss.sheetId)!; const row = rowMap.get(iss.rowId!)!;
    const rj = row.rawJson as any; const nj = (row.normalizedJson as any) ?? {};
    const m = mapBy.get(iss.sheetId + '|' + iss.field);
    const header = m?.sourceHeader ?? null; const originalValue = header ? raw(rj, m!.sourceColumnKey) ?? raw(rj, header) : null;
    const isMbom = sheet.selectedDataType === 'c2_mbom';
    const ctx = isMbom
      ? { parentMaterialNo: raw(rj, 'Material No.'), routingVariant: raw(rj, 'Routing Variant'), operationNo: raw(rj, 'Op. No.'), operationType: raw(rj, 'Operation Type'), machine: raw(rj, 'Machine'), item: raw(rj, 'Item'), componentNo: raw(rj, 'Component No.'), componentDescription: raw(rj, 'Component Designation'), componentType: raw(rj, 'Component Type'), quantity: raw(rj, 'Quantity'), quantityInclScrap: raw(rj, 'Quantity incl. Scrap'), scrapPercent: raw(rj, 'Scrap %'), baseQuantity_forQuantity: raw(rj, 'For Quantity'), variant: raw(rj, 'Routing Variant') }
      : { parentMaterialNo: raw(rj, 'DBOM / Material No.'), routingVariant: null, operationNo: null, operationType: null, machine: null, item: raw(rj, 'Pos.'), componentNo: raw(rj, 'Component No.'), componentDescription: raw(rj, 'Component Designation'), componentType: raw(rj, 'Component Type'), layerPart: raw(rj, 'Layer / Part'), materialType: raw(rj, 'Material Type'), numberOfElements: raw(rj, 'No. of Elements'), numberOfDrumsSpools: raw(rj, 'No. of Drums/Spools'), variant: raw(rj, 'Variant') };
    const others = (otherIssues.get(iss.rowId!) ?? []).filter((x) => !(x.code === 'NEGATIVE_VALUE' && x.field === iss.field));
    out.push({
      issueId: String(iss.id), sourceFile: sheet.file.fileName, sourceSheet: sheet.sheetName, sourceRowNumber: row.rowNumber,
      ...ctx,
      affectedColumnOriginalHeader: header, affectedFieldMapped: iss.field, originalValue,
      unitOfMeasurement: 'not in source (no unit column in this sheet)',
      issueCode: iss.code, issueSeverity: iss.severity, issueMessage: iss.message, issueValue: iss.value,
      rowStatus: row.status, rowHasOtherIssues: others.length > 0, otherIssuesOnRow: others,
      rawColumns: rj,
    });
  }
  const sanityMismatch = out.filter((o) => o.originalValue === null || Number(o.originalValue) >= 0).length;

  const gb = (k: (o: any) => string) => Object.fromEntries([...tally(out, k).entries()].sort());
  const compTop = (n: number) => topN(tally(out, (o) => `${o.componentNo}`), n).map(([component, count]) => ({ component, count, description: out.find((o) => o.componentNo === component)?.componentDescription ?? null, componentTypes: [...new Set(out.filter((o) => o.componentNo === component).map((o) => o.componentType))], sheetColumns: Object.fromEntries(tally(out.filter((o) => o.componentNo === component), (o) => o.sourceSheet + ' / ' + o.affectedFieldMapped)) }));
  const parentTop = (n: number) => topN(tally(out, (o) => `${o.parentMaterialNo}`), n).map(([parent, count]) => ({ parentMaterialNo: parent, count, sheetColumns: Object.fromEntries(tally(out.filter((o) => o.parentMaterialNo === parent), (o) => o.sourceSheet + ' / ' + o.affectedFieldMapped)) }));

  // pattern stats
  const scrap = out.filter((o) => o.affectedFieldMapped === 'scrapPercent');
  const scrapVals = scrap.map((o) => Number(o.originalValue));
  const scrapPattern = {
    count: scrap.length, min: Math.min(...scrapVals), max: Math.max(...scrapVals),
    qtyPositive: scrap.filter((o) => num(o.quantity)! > 0).length, qtyNegative: scrap.filter((o) => num(o.quantity)! < 0).length,
    quantityInclScrapLessThanQuantity: scrap.filter((o) => num(o.quantityInclScrap)! < num(o.quantity)!).length,
    quantityInclScrapGreaterThanQuantity: scrap.filter((o) => num(o.quantityInclScrap)! > num(o.quantity)!).length,
    quantityInclScrapEqualQuantity: scrap.filter((o) => num(o.quantityInclScrap)! === num(o.quantity)!).length,
    // does quantityInclScrap ~= quantity*(1+scrap/100)? (formula consistency, tolerance 0.5%)
    consistentWithQtyTimes1PlusScrap: scrap.filter((o) => { const q = num(o.quantity)!, qi = num(o.quantityInclScrap)!, s = Number(o.originalValue); return Math.abs(q * (1 + s / 100) - qi) <= Math.max(0.005 * Math.abs(qi), 0.001); }).length,
    byOperationType: Object.fromEntries(topN(tally(scrap, (o) => `${o.operationType}`), 15)),
    byComponentType: Object.fromEntries(topN(tally(scrap, (o) => `${o.componentType}`), 15)),
    valueBuckets: Object.fromEntries(tally(scrap, (o) => { const v = Number(o.originalValue); return v > -1 ? '(-1,0)' : v > -5 ? '(-5,-1]' : v > -20 ? '(-20,-5]' : '<=-20'; })),
    rowsAlsoHavingOtherIssues: scrap.filter((o) => o.rowHasOtherIssues).length,
  };
  const qtyRows = out.filter((o) => o.affectedFieldMapped === 'quantity' || o.affectedFieldMapped === 'quantityInclScrap');
  const qtyRowKeys = [...new Set(qtyRows.map((o) => `${o.sourceRowNumber}`))];
  const elem = out.filter((o) => o.affectedFieldMapped === 'elementCount');
  const elemPattern = {
    count: elem.length, distinctValues: Object.fromEntries(tally(elem, (o) => String(Number(o.originalValue)))),
    byComponentType: Object.fromEntries(topN(tally(elem, (o) => `${o.componentType}`), 15)), byLayerPart: Object.fromEntries(topN(tally(elem, (o) => `${o.layerPart}`), 15)),
    byMaterialType: Object.fromEntries(topN(tally(elem, (o) => `${o.materialType}`), 15)),
    distinctParents: new Set(elem.map((o) => o.parentMaterialNo)).size, rowsAlsoHavingOtherIssues: elem.filter((o) => o.rowHasOtherIssues).length,
  };
  const qtyPattern = {
    issueCount: qtyRows.length, distinctRows: qtyRowKeys.length,
    rows: qtyRows.filter((o) => o.affectedFieldMapped === 'quantity').map((o) => ({ row: o.sourceRowNumber, parent: o.parentMaterialNo, op: o.operationNo, opType: o.operationType, component: o.componentNo, desc: o.componentDescription, compType: o.componentType, quantity: o.quantity, qtyInclScrap: o.quantityInclScrap, scrap: o.scrapPercent, forQuantity: o.baseQuantity_forQuantity, otherIssues: o.otherIssuesOnRow.map((x: any) => x.code) })),
  };
  const summary = {
    generatedFrom: { database: current_database, batchNumber: batches[0].batchNumber, batchId },
    totalNegativeValueIssues: out.length, issuesWithoutRowId: issues.filter((i) => i.rowId === null).length, sanityOriginalValueMissingOrNonNegative: sanityMismatch,
    distinctRowsAffected: new Set(out.map((o) => o.sourceSheet + '#' + o.sourceRowNumber)).size,
    bySheet: gb((o) => o.sourceSheet), bySheetAndColumn: gb((o) => `${o.sourceSheet} / ${o.affectedColumnOriginalHeader} (${o.affectedFieldMapped})`),
    byIssueType: gb((o) => `${o.issueCode} / ${o.issueSeverity}`),
    rowsWithOtherIssues: out.filter((o) => o.rowHasOtherIssues).length,
    otherIssueCodesOnAffectedRows: Object.fromEntries(tally(out.flatMap((o) => o.otherIssuesOnRow), (x: any) => `${x.code}/${x.severity}/${x.field}`)),
    topComponents50: compTop(50), topParentMaterials50: parentTop(50),
    distinctComponents: new Set(out.map((o) => o.componentNo)).size, distinctParents: new Set(out.map((o) => o.parentMaterialNo)).size,
    patterns: { scrapPercent: scrapPattern, quantityAndQuantityInclScrap: qtyPattern, dbomElementCount: elemPattern },
  };
  writeFileSync(`${OUT}/negative_values.json`, JSON.stringify(out, null, 1));
  writeFileSync(`${OUT}/negative_values_summary.json`, JSON.stringify(summary, null, 1));
  console.log(JSON.stringify({ ...summary, topComponents50: summary.topComponents50.slice(0, 8), topParentMaterials50: summary.topParentMaterials50.slice(0, 5) }, null, 1));
}
main().finally(() => prisma.$disconnect());
