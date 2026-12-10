import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import { buildDrumScheduleDocument } from '../domain/drumScheduleDocument';
import { renderDrumSchedulePdf } from './drumSchedulePdfRenderer';

/**
 * Inflates each content stream and turns PDFKit's text operators back into plain text.
 * PDFKit writes standard-font text as hex glyph codes inside TJ arrays, e.g. [<4452> 20 <554d>] TJ,
 * with numeric kerning between them. Hex pairs are ASCII bytes for the standard fonts used here.
 */
function pdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const out: string[] = [];
  let pos = 0;
  for (;;) {
    const s = raw.indexOf('stream', pos);
    if (s < 0) break;
    let start = s + 6;
    if (raw[start] === '\r') start++;
    if (raw[start] === '\n') start++;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    pos = end + 9;
    let content: string;
    try {
      content = inflateSync(pdf.subarray(start, end)).toString('latin1');
    } catch {
      continue;
    }
    const ops = /\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj/g;
    let m: RegExpExecArray | null;
    let line = '';
    while ((m = ops.exec(content))) {
      if (m[1] !== undefined) {
        for (const part of m[1].matchAll(/<([0-9a-fA-F]+)>|\(((?:\\.|[^\\)])*)\)/g)) {
          line += part[1] !== undefined ? Buffer.from(part[1], 'hex').toString('latin1') : part[2];
        }
      } else if (m[2] !== undefined) {
        line += Buffer.from(m[2], 'hex').toString('latin1');
      } else {
        line += m[3];
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

const baseInput = {
  quotationNumber: 'QUO26-00004',
  versionNo: 1,
  customerName: 'ELAND Cables',
  generatedAt: '2026-11-24T08:00:00.000Z',
};

describe('standalone drum schedule PDF', () => {
  it('renders the heading, per-cable table, cable totals and grand total', async () => {
    const document = buildDrumScheduleDocument([
      {
        lineNumber: 1,
        materialNumber: '10009487',
        cableDescription: 'Cu / XLPE 0.6/1 kV 1X35 mm2',
        drumSchedule: { cableTolerancePercent: 5, rows: [{ drumCode: 'WR-220', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 5 }] },
      },
      { lineNumber: 2, materialNumber: null, cableDescription: 'Cable without schedule', drumSchedule: null },
    ]);
    const pdf = await renderDrumSchedulePdf({ ...baseInput, document });
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    const text = pdfText(pdf);
    assert.ok(text.includes('DRUM SCHEDULE'), 'heading');
    assert.ok(text.includes('QUO26-00004 REV.1'), 'quotation reference');
    assert.ok(text.includes('WR-220'), 'drum type row');
    assert.ok(text.includes('Cable total: 1000 m on 2 drum(s)'), 'cable total');
    assert.ok(text.includes('Drum schedule not yet defined for this cable.'), 'unscheduled cable flagged');
    assert.ok(text.includes('All cables: 1000 m on 2 drum(s)'), 'grand total');
  });

  it('merges the drum specification into each drum row, derives the type from the code and flags missing codes', async () => {
    const document = buildDrumScheduleDocument([
      {
        lineNumber: 1,
        materialNumber: '10009487',
        cableDescription: 'Cable A',
        drumSchedule: {
          cableTolerancePercent: 5,
          rows: [
            { drumCode: 'WR-220', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 5 },
            { drumCode: 'GHOST-9', noOfDrums: 1, cuttingLengthM: 100, drumTolerancePercent: 5 },
          ],
        },
      },
    ]);
    const drumSpecs = [
      {
        id: 'd1', drumCode: 'WR-220', drumType: 'Wood', flange: 1400, barrel: 800, innerWidth: 500, outerWidth: 720,
        capacity: 2200, maxWeight: 1800, emptyDrumNetWeightKg: 95, dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE',
        capacityUom: 'CONFIGURATION_REQUIRED', status: 'ACTIVE', createdAt: '', updatedAt: '',
      },
    ] as any;
    const pdf = await renderDrumSchedulePdf({ ...baseInput, document, drumSpecs });
    const text = pdfText(pdf);
    assert.ok(!text.includes('DRUM SPECIFICATIONS'), 'no separate specification table');
    assert.ok(text.includes('1,800'), 'max load from master in the drum row');
    assert.ok(text.includes('Wooden'), 'type derived from the WR code');
    assert.ok(text.includes('EMPTY WT (KG)'), 'empty weight column kept when the master has it');
    assert.ok(text.includes('not in drum master'), 'missing drum flagged');
  });

  it('drops the empty weight column when the drum master does not record it', async () => {
    const document = buildDrumScheduleDocument([
      {
        lineNumber: 1,
        materialNumber: '10009487',
        cableDescription: 'Cable A',
        drumSchedule: { cableTolerancePercent: 5, rows: [{ drumCode: 'EWD-160', noOfDrums: 1, cuttingLengthM: 500, drumTolerancePercent: 5 }] },
      },
    ]);
    const drumSpecs = [
      {
        id: 'd2', drumCode: 'EWD-160', drumType: null, flange: 1600, barrel: 900, innerWidth: 800, outerWidth: 1000,
        capacity: 3000, maxWeight: 2500, emptyDrumNetWeightKg: null, dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE',
        capacityUom: 'CONFIGURATION_REQUIRED', status: 'ACTIVE', createdAt: '', updatedAt: '',
      },
    ] as any;
    const text = pdfText(await renderDrumSchedulePdf({ ...baseInput, document, drumSpecs }));
    assert.ok(!text.includes('EMPTY WT'), 'empty weight column dropped');
    assert.ok(text.includes('Wooden'), 'EWD is wooden');
  });

  it('renders a valid PDF with a clear message when the quotation has no cables', async () => {
    const pdf = await renderDrumSchedulePdf({ ...baseInput, document: buildDrumScheduleDocument([]) });
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    assert.ok(pdfText(pdf).includes('No cables on this quotation.'));
  });
});
