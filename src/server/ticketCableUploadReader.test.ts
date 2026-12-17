import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { processTicketWorkbookFile } from './ticketCableUploadService';

/**
 * ExcelJS's streaming reader fails at random on SheetJS-written .xlsx files, in discovery or later while
 * the rows are read. A single-ticket design upload must never fail for that: every read of the same file
 * stages the same rows.
 */
describe('Ticket cable upload reads a SheetJS-written .xlsx every time', () => {
  it('stages the same row on 100 reads in a row (0 failures)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ticket-reader-'));
    try {
      const file = path.join(dir, 'design.xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ['Material No.', 'C2 No.', 'Designation', 'Type', 'Status', 'Family', 'Cores', 'Outer Diameter mm', 'Weight kg/km'],
          ['10088123', 'C2-88123', 'Cu / XLPE / PVC 0.6/1 kV 4X25 mm2 IEC 60502-1', 'Cable', 'Valid', 'Power', 4, 24.6, 1420],
        ]),
        'Cables'
      );
      await fs.writeFile(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer);

      const failures: string[] = [];
      for (let i = 0; i < 100; i += 1) {
        try {
          const staged = await processTicketWorkbookFile({ path: file, kind: 'xlsx' });
          assert.equal(staged.length, 1);
          assert.equal(staged[0].rows.length, 1);
          assert.equal(staged[0].rows[0].normalized.materialNumber, '10088123');
        } catch (err) {
          failures.push(err instanceof Error ? err.message : String(err));
        }
      }
      assert.deepEqual(failures, []);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
