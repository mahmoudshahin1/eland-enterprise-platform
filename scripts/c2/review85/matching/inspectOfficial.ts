import fs from 'node:fs';
import * as XLSX from 'xlsx';
for (const f of ['data/official-source/Energya Cable Master Data.xlsx','data/official-source/Drum List.xlsx','data/c2-source/Energya_C2_Data_1_Cables_Drums.xlsx']) {
  const wb = XLSX.read(fs.readFileSync(f), { type: 'buffer' });
  console.log('FILE', f);
  for (const n of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<any>(wb.Sheets[n], { header: 1, defval: null });
    console.log(' sheet', n, rows.length, JSON.stringify(rows.slice(0, 4)).slice(0, 700));
  }
}
