import ExcelJS from 'exceljs';
import path from 'path';
(async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(process.cwd(), 'docs/import-center/task-8.5-final/Task-8.5-Review-Workbook.xlsx'));
  wb.eachSheet((ws) => {
    console.log(ws.name.padEnd(34), 'rows(excl header):', ws.rowCount - 1, 'cols:', ws.columnCount, 'frozen:', JSON.stringify((ws.views?.[0] as { ySplit?: number } | undefined)?.ySplit), 'filter:', ws.autoFilter ? 'yes' : 'no');
  });
  const ws = wb.getWorksheet('1 CableMaster Matching')!;
  const hdr = (ws.getRow(1).values as any[]).slice(1);
  const mi = hdr.indexOf('Material No.') + 1;
  let lead0 = 0, alpha = 0, numTyped = 0, sample: string[] = [];
  ws.eachRow((r, n) => { if (n === 1) return; const c = r.getCell(mi); if (typeof c.value === 'number') numTyped++; const s = String(c.value ?? ''); if (s.startsWith('0')) lead0++; if (/[A-Za-z]/.test(s)) { alpha++; if (sample.length < 3) sample.push(s); } });
  console.log('Cable Material No: numeric-typed cells', numTyped, 'leading-zero', lead0, 'with letters', alpha, sample);
  const ud = wb.getWorksheet('5 Unresolved Cable-Drum Usage')!;
  const h2 = (ud.getRow(1).values as any[]).slice(1);
  const di = h2.indexOf('Original Drum Value (verbatim)') + 1;
  console.log('double-space value preserved:', JSON.stringify(ud.getRow(2).getCell(di).value), 'type', typeof ud.getRow(2).getCell(di).value);
  const dr = wb.getWorksheet('9 Negative MBOM Values')!;
  const h3 = (dr.getRow(1).values as any[]).slice(1);
  const vi = h3.indexOf('Original Value (NEGATIVE)') + 1;
  const c = dr.getRow(2).getCell(vi);
  console.log('negative cell', JSON.stringify(c.value), typeof c.value, 'fill', JSON.stringify(c.fill));
  const sr = wb.getWorksheet('7 Suspected RawMaterials')!;
  const h4 = (sr.getRow(1).values as any[]).slice(1);
  console.log('suspected headers sample', h4.slice(0, 8));
})();
(async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(process.cwd(), 'docs/import-center/task-8.5-final/Task-8.5-Review-Workbook.xlsx'));
  const ud = wb.getWorksheet('5 Unresolved Cable-Drum Usage')!;
  let two = 0, lead0 = 0;
  ud.eachRow((r, n) => { if (n === 1) return; r.eachCell((c) => { const s = String(c.value ?? ''); if (s === 'Air  Coils') two++; if (/^0\d/.test(s)) lead0++; }); });
  console.log('cells equal "Air  Coils" (2 spaces) in usage sheet:', two, '(each row appears in 2 columns) ; cells with leading zero:', lead0);
})();
