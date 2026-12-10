/**
 * Minimal reader for pg_dump custom-format archives ("PGDMP", format 1.x) — enough to
 * pull the COPY table data out of the OneFlow CostSheet quotation dump without pg_restore.
 *
 * READ-ONLY: only parses a Buffer. Never writes anywhere. No Prisma / Express imports.
 */
import { inflateSync } from 'node:zlib';

export interface DumpTocEntry {
  dumpId: number;
  tag: string;
  desc: string;
  copyStmt: string | null;
  namespace: string | null;
  /** Absolute file offset of the data block, or null when the entry carries no data. */
  dataOffset: number | null;
}

export interface ParsedDump {
  version: [number, number, number];
  compression: 'none' | 'gzip' | 'other';
  entries: DumpTocEntry[];
}

const MAGIC = 'PGDMP';
const K_OFFSET_POS_SET = 2;
const BLK_DATA = 1;

class Cursor {
  pos = 0;
  intSize = 4;
  offSize = 8;
  constructor(readonly buf: Buffer) {}

  byte(): number {
    if (this.pos >= this.buf.length) throw new Error('Unexpected end of dump');
    return this.buf[this.pos++];
  }

  int(): number {
    const sign = this.byte();
    let value = 0;
    for (let i = 0; i < this.intSize; i += 1) value += this.byte() * 2 ** (8 * i);
    return sign ? -value : value;
  }

  str(): string | null {
    const len = this.int();
    if (len < 0) return null;
    const out = this.buf.toString('utf8', this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  offset(): { set: boolean; value: number } {
    const flag = this.byte();
    let value = 0;
    for (let i = 0; i < this.offSize; i += 1) value += this.byte() * 2 ** (8 * i);
    return { set: flag === K_OFFSET_POS_SET, value };
  }
}

/** Parses the custom-format header and table of contents (PostgreSQL 9.x - 16, archive 1.14/1.15). */
export function parseCustomDump(buf: Buffer): ParsedDump {
  if (buf.length < 16 || buf.toString('latin1', 0, 5) !== MAGIC) {
    throw new Error('Not a pg_dump custom-format archive (missing PGDMP magic)');
  }
  const c = new Cursor(buf);
  c.pos = 5;
  const version: [number, number, number] = [c.byte(), c.byte(), c.byte()];
  const atLeast = (maj: number, min: number) => version[0] > maj || (version[0] === maj && version[1] >= min);
  if (!atLeast(1, 14)) throw new Error(`Unsupported archive version ${version.join('.')}`);
  if (version[0] === 1 && version[1] > 15) throw new Error(`Unsupported archive version ${version.join('.')} (PG17+ adds TOC fields)`);
  c.intSize = c.byte();
  c.offSize = c.byte();
  const format = c.byte();
  if (format !== 1) throw new Error(`Archive format ${format} is not custom (1)`);
  let compression: ParsedDump['compression'] = 'gzip';
  if (atLeast(1, 15)) {
    const alg = c.byte();
    compression = alg === 0 ? 'none' : alg === 1 ? 'gzip' : 'other';
  }
  for (let i = 0; i < 7; i += 1) c.int(); // create date: sec,min,hour,mday,mon,year,isdst
  c.str(); // archive db name
  c.str(); // server version
  c.str(); // pg_dump version

  const count = c.int();
  const entries: DumpTocEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const dumpId = c.int();
    c.int(); // hadDumper
    c.str(); // tableoid
    c.str(); // oid
    const tag = c.str() ?? '';
    const desc = c.str() ?? '';
    c.int(); // section
    c.str(); // defn
    c.str(); // dropStmt
    const copyStmt = c.str();
    const namespace = c.str();
    c.str(); // tablespace
    c.str(); // tableam
    c.str(); // owner
    c.str(); // withOids
    while (c.str() !== null) {
      /* dependencies */
    }
    const off = c.offset();
    entries.push({ dumpId, tag, desc, copyStmt, namespace, dataOffset: off.set ? off.value : null });
  }
  return { version, compression, entries };
}

/** Returns the raw (decompressed) COPY text of one TOC entry, or null if it has no data block. */
export function readEntryData(buf: Buffer, dump: ParsedDump, entry: DumpTocEntry): string | null {
  if (entry.dataOffset === null) return null;
  const c = new Cursor(buf);
  c.pos = entry.dataOffset;
  const blockType = c.byte();
  if (blockType !== BLK_DATA) throw new Error(`Unexpected block type ${blockType} for ${entry.tag}`);
  const dumpId = c.int();
  if (dumpId !== entry.dumpId) throw new Error(`Data block id ${dumpId} does not match TOC entry ${entry.dumpId}`);
  const chunks: Buffer[] = [];
  for (;;) {
    const len = c.int();
    if (len === 0) break;
    chunks.push(buf.subarray(c.pos, c.pos + len));
    c.pos += len;
  }
  const joined = Buffer.concat(chunks);
  if (dump.compression === 'none') return joined.toString('utf8');
  if (dump.compression !== 'gzip') throw new Error('Unsupported dump compression algorithm');
  return inflateSync(joined).toString('utf8');
}

const BACKSLASH = String.fromCharCode(92);
const COPY_NULL = `${BACKSLASH}N`;
const COPY_END = `${BACKSLASH}.`;
const COPY_ESCAPE = new RegExp(`${BACKSLASH}${BACKSLASH}(.)`, 'g');

/** Decodes pg COPY text escapes; backslash-N becomes null. */
export function decodeCopyField(raw: string): string | null {
  if (raw === COPY_NULL) return null;
  if (!raw.includes(BACKSLASH)) return raw;
  return raw.replace(COPY_ESCAPE, (_m, ch: string) => {
    switch (ch) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'v': return '\v';
      default: return ch;
    }
  });
}

export function parseCopyColumns(copyStmt: string): string[] {
  const m = /^COPY\s+\S+\s*\(([^)]*)\)\s+FROM\s+stdin/i.exec(copyStmt.trim());
  if (!m) return [];
  return m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
}

export function parseCopyRows(copyStmt: string, text: string): Array<Record<string, string | null>> {
  const columns = parseCopyColumns(copyStmt);
  const rows: Array<Record<string, string | null>> = [];
  for (const line of text.split('\n')) {
    if (line === '' || line === COPY_END) continue;
    const cells = line.split('\t');
    const row: Record<string, string | null> = {};
    columns.forEach((col, i) => {
      row[col] = cells[i] === undefined ? null : decodeCopyField(cells[i]);
    });
    rows.push(row);
  }
  return rows;
}

/** Table name from the TOC (`schema.table`) for TABLE DATA entries. */
export function listTableData(dump: ParsedDump): DumpTocEntry[] {
  return dump.entries.filter((e) => e.desc === 'TABLE DATA' && e.dataOffset !== null);
}

export function readTableRows(
  buf: Buffer,
  dump: ParsedDump,
  tableName: string
): Array<Record<string, string | null>> {
  const entry = dump.entries.find((e) => e.desc === 'TABLE DATA' && e.tag === tableName);
  if (!entry || !entry.copyStmt) return [];
  const text = readEntryData(buf, dump, entry);
  return text === null ? [] : parseCopyRows(entry.copyStmt, text);
}
