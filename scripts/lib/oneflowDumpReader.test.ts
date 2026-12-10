import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import {
  decodeCopyField,
  parseCopyRows,
  parseCustomDump,
  readEntryData,
  readTableRows,
} from './oneflowDumpReader';
import { collectDrumPlanPrices, deriveEngineDefaults } from './oneflowCostSheetSource';

const BS = String.fromCharCode(92);

function int(n: number): Buffer {
  const b = Buffer.alloc(5);
  b[0] = n < 0 ? 1 : 0;
  b.writeUInt32LE(Math.abs(n), 1);
  return b;
}

function str(s: string | null): Buffer {
  if (s === null) return int(-1);
  const body = Buffer.from(s, 'utf8');
  return Buffer.concat([int(body.length), body]);
}

function offset(pos: number): Buffer {
  const b = Buffer.alloc(9);
  b[0] = 2; // offset position set
  b.writeBigUInt64LE(BigInt(pos), 1);
  return b;
}

interface FakeTable {
  tag: string;
  copyStmt: string;
  text: string;
}

/** Builds a tiny pg_dump custom-format 1.15 archive: gzip data split over two chunks to exercise chunk reassembly. */
function buildDump(tables: FakeTable[], compression: 0 | 1 = 1): Buffer {
  const header = (): Buffer =>
    Buffer.concat([
      Buffer.from('PGDMP', 'latin1'),
      Buffer.from([1, 15, 0, 4, 8, 1, compression]),
      ...[1, 2, 3, 4, 5, 6, 0].map(int),
      str('fakedb'),
      str('16.16'),
      str('16.16'),
    ]);
  const toc = (offsets: number[]): Buffer =>
    Buffer.concat([
      int(tables.length + 1),
      // a schema-only entry without data
      ...[
        int(1), int(0), str('0'), str('0'), str('SCHEMA'), str('SCHEMA'), int(1), str('CREATE SCHEMA x;'), str(null), str(null), str(null), str(null), str(null), str('owner'), str('false'), str(null),
        Buffer.from([3]), Buffer.alloc(8),
      ],
      ...tables.flatMap((t, i) => [
        int(10 + i), int(1), str('0'), str('0'), str(t.tag), str('TABLE DATA'), int(3), str(null), str(null), str(t.copyStmt), str('public'), str(null), str(null), str('owner'), str('false'), str(null),
        offset(offsets[i]),
      ]),
    ]);
  const blocks = (): Buffer[] =>
    tables.map((t, i) => {
      const raw = Buffer.from(t.text, 'utf8');
      const payload = compression === 1 ? deflateSync(raw) : raw;
      const half = Math.max(1, Math.floor(payload.length / 2));
      const chunks = payload.length > 1 ? [payload.subarray(0, half), payload.subarray(half)] : [payload];
      return Buffer.concat([
        Buffer.from([1]),
        int(10 + i),
        ...chunks.flatMap((c) => [int(c.length), c]),
        int(0),
      ]);
    });

  const base = header().length + toc(tables.map(() => 0)).length;
  const bodies = blocks();
  const offsets: number[] = [];
  let cursor = base;
  for (const b of bodies) {
    offsets.push(cursor);
    cursor += b.length;
  }
  return Buffer.concat([header(), toc(offsets), ...bodies]);
}

const COPY_APP_DOC = 'COPY public.app_doc (name, data, updated_at) FROM stdin;';

test('parseCustomDump reads version, compression and TOC entries', () => {
  const buf = buildDump([{ tag: 'app_doc', copyStmt: COPY_APP_DOC, text: 'master\t{"a":1}\t2026\n' }]);
  const dump = parseCustomDump(buf);
  assert.deepEqual(dump.version, [1, 15, 0]);
  assert.equal(dump.compression, 'gzip');
  assert.deepEqual(
    dump.entries.map((e) => [e.tag, e.desc, e.dataOffset === null]),
    [
      ['SCHEMA', 'SCHEMA', true],
      ['app_doc', 'TABLE DATA', false],
    ]
  );
});

test('readTableRows reassembles multi-chunk zlib data and parses COPY rows', () => {
  const text = `master\t{"data":{"mats":[1,2,3]}}\t2026-11-23\nrates\t${BS}N\t2026-11-24\n${BS}.\n`;
  const long = 'x'.repeat(5000);
  const buf = buildDump([
    { tag: 'app_doc', copyStmt: COPY_APP_DOC, text },
    { tag: 'app_meta', copyStmt: 'COPY public.app_meta (key, value) FROM stdin;', text: `k\t${long}\n` },
  ]);
  const dump = parseCustomDump(buf);
  const rows = readTableRows(buf, dump, 'app_doc');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'master');
  assert.deepEqual(JSON.parse(rows[0].data as string), { data: { mats: [1, 2, 3] } });
  assert.equal(rows[1].data, null);
  assert.equal(readTableRows(buf, dump, 'app_meta')[0].value, long);
  assert.deepEqual(readTableRows(buf, dump, 'missing_table'), []);
});

test('uncompressed archives are read as-is', () => {
  const buf = buildDump([{ tag: 'app_doc', copyStmt: COPY_APP_DOC, text: 'a\tb\tc\n' }], 0);
  const dump = parseCustomDump(buf);
  assert.equal(dump.compression, 'none');
  const entry = dump.entries.find((e) => e.tag === 'app_doc')!;
  assert.equal(readEntryData(buf, dump, entry), 'a\tb\tc\n');
});

test('invalid archives are rejected', () => {
  assert.throws(() => parseCustomDump(Buffer.from('NOTADUMPNOTADUMPNOTADUMP')), /PGDMP/);
  const buf = buildDump([{ tag: 'app_doc', copyStmt: COPY_APP_DOC, text: 'a\tb\tc\n' }]);
  buf[6] = 99; // minor version beyond what the reader understands
  assert.throws(() => parseCustomDump(buf), /Unsupported archive version/);
});

test('COPY escapes are decoded', () => {
  assert.equal(decodeCopyField(`${BS}N`), null);
  assert.equal(decodeCopyField(`a${BS}tb${BS}nc`), 'a\tb\nc');
  assert.equal(decodeCopyField(`x${BS}${BS}y`), `x${BS}y`);
  assert.equal(decodeCopyField('plain'), 'plain');
  const rows = parseCopyRows('COPY public.t (a, b) FROM stdin;', `1\t2\n3\n${BS}.\n`);
  assert.deepEqual(rows, [{ a: '1', b: '2' }, { a: '3', b: null }]);
});

test('collectDrumPlanPrices finds nested drum plan rows and ignores unpriced ones', () => {
  const found = collectDrumPlanPrices([
    { cs: { drums: [{ size: '1800X1000X900', price: 13555.6 }, { size: '1400X700X900' }] } },
    { quotes: [{ cs: { drums: [{ size: '800X400X600', price: 100 }] } }] },
  ]);
  assert.deepEqual(found, [
    { size: '1800X1000X900', price: 13555.6 },
    { size: '800X400X600', price: 100 },
  ]);
});

test('deriveEngineDefaults keeps only values every work sheet agrees on', () => {
  const { defaults } = deriveEngineDefaults([
    { moh: 0, fin: 0, ga: 0, margin: 0.1, mode: 'margin_on_price', ship: { ins: 0.003 } },
    { moh: 0, fin: 0, ga: 0, margin: 0.2, mode: 'margin_on_price', ship: { ins: 0.003 } },
  ]);
  assert.equal(defaults?.moh, 0);
  assert.equal(defaults?.margin, undefined);
  assert.equal(defaults?.ins, 0.003);
  assert.equal(deriveEngineDefaults([]).defaults, null);
});
