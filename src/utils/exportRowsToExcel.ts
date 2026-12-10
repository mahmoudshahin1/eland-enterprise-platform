export type ExcelColumn<T> = { header: string; value: (row: T) => string | number | null | undefined; width?: number };

/** Builds the sheet as an array of arrays: header row first, then one row per item. */
export function buildExcelSheetData<T>(rows: T[], columns: ExcelColumn<T>[]): Array<Array<string | number>> {
  return [
    columns.map((column) => column.header),
    ...rows.map((row) => columns.map((column) => {
      const value = column.value(row);
      return value == null ? '' : value;
    })),
  ];
}

/** Writes the rows to an English .xlsx file in the browser (xlsx is loaded on demand). */
export async function exportRowsToExcel<T>(fileBaseName: string, sheetName: string, rows: T[], columns: ExcelColumn<T>[]) {
  const XLSX = await import('xlsx');
  const sheet = XLSX.utils.aoa_to_sheet(buildExcelSheetData(rows, columns));
  sheet['!cols'] = columns.map((column) => ({ wch: column.width ?? Math.max(12, column.header.length + 2) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31));
  XLSX.writeFile(book, `${fileBaseName}-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
