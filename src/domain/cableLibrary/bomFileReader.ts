/**
 * Reads the BOM files C2 makes, whatever their layout (pure). One or many cables per sheet, columns in any order, English or Arabic
 * labels, with or without a header row.
 *
 * It looks for what a value IS, never where it stands: a cable number is 8 digits; a material line holds a material code, a quantity above
 * zero and a unit. The kg lines are added up and compared with the cable weight written in the file. It never guesses: whatever cannot be
 * read one way is CHECK, with the reason in words, for a person.
 */

export type BomGrid = ReadonlyArray<readonly unknown[]>;
export type BomUnit = 'kg' | 'm2' | 'pcs';

export interface ReadBomLine {
  /** As the file spells it. */
  code: string;
  description: string | null;
  quantity: number;
  uom: BomUnit;
  /** The code is not one the system knows yet. */
  isNew: boolean;
}

export interface ReadBomCable {
  materialNumber: string;
  description: string | null;
  lines: ReadBomLine[];
  weightKgKm: number | null;
  diameterMm: number | null;
  /** The kg lines added up. */
  sumKg: number;
  status: 'READ' | 'CHECK';
  /** Why a person has to look (CHECK). */
  reasons: string[];
  /** The one thing to check is that the kg do not add up to the written weight; the materials themselves were read one way only. */
  onlyWeightDiffers: boolean;
  /** Read, but worth knowing. */
  note: string | null;
}

export interface ReadBomResult {
  cables: ReadBomCable[];
  /** Why a sheet gave no cable. */
  notes: string[];
}

export interface BomReadLimits {
  /** The added-up kg may differ this much from the written weight (a fraction). */
  weightTolerance: number;
  /** With m2 lines, whose weight is not in the file, the kg may fall this far under the written weight. */
  m2Shortfall: number;
}
export const DEFAULT_BOM_READ_LIMITS: BomReadLimits = { weightTolerance: 0.03, m2Shortfall: 0.3 };

const UNITS: Readonly<Record<string, BomUnit>> = {
  kg: 'kg', kgs: 'kg', 'kg/km': 'kg', 'كجم': 'kg', 'كجم/كم': 'kg', 'كيلو': 'kg', pc: 'pcs', pcs: 'pcs', 'pcs/km': 'pcs', m2: 'm2', 'm²': 'm2', 'm2/km': 'm2', 'm²/km': 'm2',
};
const WEIGHT_LABEL = /weight|وزن/i;
const DIAMETER_LABEL = /diameter|\bo\.?\s?d\b|قطر/i;
const DESCRIPTION_LABEL = /desc|designation|cable type|وصف/i;
const NOT_A_QUANTITY = /price|scrap|cost|\bpos\b|pos\.|سعر|هالك|مسلسل/i;
const A_QUANTITY = /qty|quantity|consumption|weight|كمية|وزن/i;
const A_COLUMN_HEADER = /qty|quantity|consumption|\buom\b|\bunit\b|كمية|وحدة/i;
const MAX_HEADER_TEXT = 40;

const text = (v: unknown): string => String(v ?? '').replace(/[\u200e\u200f\u00a0]/g, ' ').trim();

/** A number, or a text that can be read as a number one way only ("2150.5", "1,234.50"). "1,234" is not: it may be 1.234. */
function numberOf(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = text(v);
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  return /^\d{1,3}(,\d{3})+\.\d+$/.test(t) ? Number(t.replace(/,/g, '')) : null;
}

const unitOf = (v: unknown): BomUnit | null => UNITS[text(v).toLowerCase().replace(/\s+/g, '')] ?? null;

/** The unit a header names: "Qty (kg/km)". */
function unitInHeader(v: unknown): BomUnit | null {
  const t = text(v).toLowerCase();
  if (numberOf(v) !== null || t.length > MAX_HEADER_TEXT) return null;
  const m = /(kg|كجم|pcs|m2|m²)(\s*\/\s*(km|كم))?(?![a-z0-9])/.exec(t);
  return m ? UNITS[m[1]] : null;
}

const isCableNumber = (v: unknown): boolean => /^\d{8}$/.test(text(v));
const cableNumberIn = (v: unknown): string | null => /(?<!\d)\d{8}(?!\d)/.exec(text(v))?.[0] ?? null;

/** A code cell may carry its description: "AR01 - Aluminium rod", "AR01 (rod)". */
function codeAndRest(v: unknown): { head: string; rest: string } {
  const t = text(v);
  const m = /\s+[-–:|]\s+|\s{2,}|\s*\(/.exec(t);
  return m ? { head: t.slice(0, m.index).trim(), rest: t.slice(m.index).replace(/^[\s\-–:|(]+|\)$/g, '').trim() } : { head: t, rest: '' };
}

function knownCode(v: unknown, known: ReadonlySet<string>): string | null {
  const t = text(v);
  if (!t || t.length > 90) return null;
  if (known.has(t.toUpperCase())) return t;
  const { head } = codeAndRest(v);
  return known.has(head.toUpperCase()) ? head : null;
}

/** Looks like a material code nobody loaded yet: letters first, a digit, no spaces. */
function codeShaped(v: unknown): string | null {
  if (text(v).length > 90) return null;
  const { head } = codeAndRest(v);
  return /^(?=.*\d)[A-Z]{1,5}[A-Z0-9.*-]{1,9}$/i.test(head) && !unitOf(head) ? head : null;
}

interface CodeAt { r: number; c: number; code: string; isNew: boolean }

/** The material lines of a sheet: the known codes, and unknown ones that stand in the same column with a quantity and a unit. */
function materialRows(g: BomGrid, known: ReadonlySet<string>): CodeAt[] {
  const found: CodeAt[] = [];
  const perColumn = new Map<number, number>();
  g.forEach((row, r) => {
    const c = row.findIndex((v) => knownCode(v, known) !== null);
    if (c < 0) return;
    found.push({ r, c, code: knownCode(row[c], known)!, isNew: false });
    perColumn.set(c, (perColumn.get(c) ?? 0) + 1);
  });
  const anyKnown = found.length > 0;
  if (!anyKnown) {
    for (const row of g) row.forEach((v, c) => {
      if (codeShaped(v) && row.some((x) => unitOf(x))) perColumn.set(c, (perColumn.get(c) ?? 0) + 1);
    });
  }
  const best = [...perColumn].sort((a, b) => b[1] - a[1])[0];
  if (!best || (!anyKnown && best[1] < 3)) return found;
  const taken = new Set(found.map((x) => x.r));
  const first = Math.min(...taken);
  const last = Math.max(...taken);
  const unitInAnyHeader = g.some((row) => row.some((v) => unitInHeader(v) && !unitOf(v)));
  g.forEach((row, r) => {
    if (taken.has(r)) return;
    const code = codeShaped(row[best[0]]);
    const hasQuantity = row.some((v, k) => k !== best[0] && (numberOf(v) ?? 0) > 0 && !isCableNumber(v));
    const hasUnit = row.some((v) => unitOf(v)) || (unitInAnyHeader && r >= first - 3 && r <= last + 3);
    if (code && hasQuantity && hasUnit) found.push({ r, c: best[0], code, isNew: true });
  });
  return found.sort((a, b) => a.r - b.r);
}

/** 10, 20, 30: a constant step is row numbering. */
function isRowNumbering(values: readonly number[]): boolean {
  if (values.length < 3) return false;
  const step = values[1] - values[0];
  return step > 0 && values.every((n, i) => i === 0 || Math.abs(n - values[i - 1] - step) < 1e-9);
}

const reasonNoQuantity = 'The quantity column could not be told.';
const reasonNoUnit = 'A material has no unit.';
const reasonNoWeight = 'The file gives no cable weight, so the quantities could not be checked.';
const reasonTwoColumns = 'Two columns could both be the quantity.';

function readSheet(g: BomGrid, known: ReadonlySet<string>, limits: BomReadLimits): ReadBomResult {
  const codes = materialRows(g, known);
  if (codes.length === 0) return { cables: [], notes: ['No materials were found.'] };
  const codeRows = new Set(codes.map((x) => x.r));
  const numbers = g.flatMap((row, r) => row.flatMap((v, c) => {
    const no = codes.some((k) => k.r === r && k.c === c) ? null : cableNumberIn(v);
    return no ? [{ r, no }] : [];
  }));
  const cables = [...new Set(numbers.map((n) => n.no))];
  if (cables.length === 0) return { cables: [], notes: ['No cable number (8 digits) was found.'] };

  // Which cable a row belongs to: the number on the row, else the last number above it (or, where numbers follow their lines, the next below).
  const onRow = new Map(numbers.filter((n) => codeRows.has(n.r)).map((n) => [n.r, n.no]));
  const heads = numbers.filter((n) => !onRow.has(n.r));
  const headsBelow = heads.length > 0 && heads.every((h) => h.r > codes[0].r);
  const ownerOf = (r: number): string => {
    const direct = onRow.get(r);
    if (direct) return direct;
    const head = headsBelow ? heads.find((h) => h.r > r) ?? heads[heads.length - 1] : [...heads].reverse().find((h) => h.r <= r) ?? heads[0];
    return head?.no ?? cables[0];
  };

  const freeRows = g.map((row, r) => ({ row, r })).filter(({ r }) => !codeRows.has(r));
  /** Figures beside, inside or under a label. */
  const labelled = (label: RegExp): Array<{ r: number; n: number }> => freeRows.flatMap(({ row, r }) => row.flatMap((v, c) => {
    if (numberOf(v) !== null || !label.test(text(v))) return [];
    const beside = row.slice(c + 1).map(numberOf).find((n) => n !== null && n > 0);
    const inside = /[:=]\s*(\d+(?:\.\d+)?)/.exec(text(v));
    const under = g[r + 1] && !codeRows.has(r + 1) ? numberOf(g[r + 1][c]) : null;
    const n = beside ?? (inside ? Number(inside[1]) : under);
    return n && n > 0 ? [{ r, n }] : [];
  }));
  const weights = labelled(WEIGHT_LABEL);
  const diameters = labelled(DIAMETER_LABEL);
  // The header of a table is not a label of one cable: "Raw Material Description | Consumption".
  const isTableHeader = (row: readonly unknown[]) => row.every((v) => numberOf(v) === null) && row.some((v) => A_COLUMN_HEADER.test(text(v)));
  const descriptions = freeRows.filter(({ row }) => !isTableHeader(row)).flatMap(({ row, r }) => row.flatMap((v, c) => {
    if (!DESCRIPTION_LABEL.test(text(v)) || text(v).length > 60) return [];
    const beside = row.slice(c + 1).map(text).find((t) => t.length > 5 && !isCableNumber(t));
    const inside = /:\s*(.{6,})$/.exec(text(v));
    return beside || inside ? [{ r, t: beside ?? inside![1].trim() }] : [];
  }));

  const headerUnit = (k: number): BomUnit | null => {
    for (const { row } of freeRows) if (unitInHeader(row[k])) return unitInHeader(row[k]);
    return null;
  };
  /** -1: the header says it is not the quantity; 1: it says it is; 0: it does not say. */
  const headerSays = (k: number): number => {
    for (const { row, r } of freeRows) {
      const h = text(row[k]);
      if (!h || h.length > MAX_HEADER_TEXT || numberOf(row[k]) !== null) continue;
      if (NOT_A_QUANTITY.test(h)) return -1;
      if (A_QUANTITY.test(h) && r < codes[0].r && row.filter((v) => text(v)).length > 2) return 1;
    }
    return 0;
  };

  /** The lines of each cable, first to last. The figures of a cable stand in the gap over its lines or in the gap under them. */
  const blocks = cables.flatMap((no) => {
    const rows = codes.filter((l) => ownerOf(l.r) === no).map((l) => l.r);
    return rows.length ? [{ no, first: Math.min(...rows), last: Math.max(...rows) }] : [];
  }).sort((a, b) => a.first - b.first);
  const mixed = blocks.some((b, i) => i > 0 && b.first <= blocks[i - 1].last);
  /** One way for the whole sheet: a label that stands over the first cable's lines stands over every cable's. */
  const standsAbove = (list: ReadonlyArray<{ r: number }>) => list.some((x) => x.r < blocks[0].first);
  const inBlockOf = (no: string, r: number, above: boolean): boolean => {
    const i = blocks.findIndex((b) => b.no === no);
    if (mixed || i < 0) return false;
    return above ? r < blocks[i].first && r > (blocks[i - 1]?.last ?? -1) : r > blocks[i].last && r < (blocks[i + 1]?.first ?? Infinity);
  };

  const out = cables.flatMap((no): ReadBomCable[] => {
    const mine = codes.filter((l) => ownerOf(l.r) === no);
    if (mine.length === 0) return [];
    const own = <T extends { r: number }>(list: readonly T[]): T[] => (cables.length === 1 ? [...list] : list.filter((x) => inBlockOf(no, x.r, standsAbove(list))));
    const written = own(weights).map((w) => w.n);
    const cells = mine.map((l) => g[l.r].map((v, k) => ({ k, n: numberOf(v) })).filter((x): x is { k: number; n: number } => x.n !== null && x.k !== l.c && !isCableNumber(g[l.r][x.k])));
    const columns = [...new Set(cells.flatMap((row) => row.map((x) => x.k)))].filter((k) => cells.every((row) => row.some((x) => x.k === k && x.n > 0)));
    const options = columns
      .map((k) => ({ k, values: cells.map((row) => row.find((x) => x.k === k)!.n), says: headerSays(k) }))
      .filter((o) => !isRowNumbering(o.values))
      .map((o) => {
        const units = mine.map((l) => g[l.r].map(unitOf).find(Boolean) ?? headerUnit(o.k));
        const sum = o.values.reduce((n, q, i) => (units[i] === 'kg' ? n + q : n), 0);
        const weight = written.length ? written.reduce((a, b) => (Math.abs(sum / b - 1) < Math.abs(sum / a - 1) ? b : a)) : null;
        return { ...o, units, sum, weight, off: weight === null ? Infinity : Math.abs(sum / weight - 1) };
      });
    const usable = options.some((o) => o.says >= 0) ? options.filter((o) => o.says >= 0) : [];
    usable.sort((a, b) => b.says - a.says || a.off - b.off);
    const best = usable[0];

    const reasons: string[] = [];
    let note: string | null = null;
    let weightDiffers = false;
    if (!best) reasons.push(reasonNoQuantity);
    else {
      if (best.units.some((u) => !u)) reasons.push(reasonNoUnit);
      if (best.weight === null) reasons.push(reasonNoWeight);
      else if (best.off > limits.weightTolerance) {
        const short = best.sum / best.weight - 1;
        const sums = `The kg materials add up to ${round(best.sum)}, the file says ${round(best.weight)}.`;
        if (best.units.includes('m2') && short < 0 && short > -limits.m2Shortfall && (best.says === 1 || usable.length === 1)) note = `${sums} Some materials are in m2, which the weight does not show.`;
        else {
          reasons.push(sums);
          // Without the weight to confirm it, the column is sure only when its header names it, or there is no other.
          weightDiffers = best.says === 1 || usable.length === 1;
        }
      }
      if (usable[1] && usable[1].off <= limits.weightTolerance && best.says !== 1) reasons.push(reasonTwoColumns);
    }

    const lines = new Map<string, ReadBomLine>();
    mine.forEach((l, i) => {
      const uom = best?.units[i];
      if (!best || !uom) return;
      const row = g[l.r];
      const beside = row.filter((v, k) => k !== l.c && numberOf(v) === null && !unitOf(v) && !cableNumberIn(v)).map(text).sort((a, b) => b.length - a.length)[0];
      const description = codeAndRest(row[l.c]).rest || beside || null;
      const key = `${l.code.toUpperCase()}|${uom}`;
      const held = lines.get(key);
      // The same material several times in one cable is added up (the layers of one BOM).
      lines.set(key, { code: held?.code ?? l.code, uom, isNew: l.isNew, description: held?.description ?? description, quantity: Number(((held?.quantity ?? 0) + best.values[i]).toFixed(6)) });
    });
    return [{
      materialNumber: no,
      description: own(descriptions)[0]?.t ?? null,
      lines: [...lines.values()],
      weightKgKm: best?.weight ?? written[0] ?? null,
      diameterMm: own(diameters)[0]?.n ?? null,
      sumKg: round(best?.sum ?? 0),
      status: reasons.length ? 'CHECK' : 'READ',
      reasons,
      onlyWeightDiffers: weightDiffers && reasons.length === 1,
      note,
    }];
  });
  return { cables: out, notes: [] };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Every cable of these sheets. `knownCodes` in upper case. */
export function readBomGrids(grids: readonly BomGrid[], knownCodes: ReadonlySet<string>, limits: BomReadLimits = DEFAULT_BOM_READ_LIMITS): ReadBomResult {
  const read = grids.filter((g) => g.some((row) => row.some((v) => text(v)))).map((g) => readSheet(g, knownCodes, limits));
  const cables = read.flatMap((r) => r.cables);
  return { cables, notes: cables.length ? [] : [...new Set(read.flatMap((r) => r.notes))] };
}
