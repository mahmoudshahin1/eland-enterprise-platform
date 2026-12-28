/**
 * RFQ intake agent — pure domain logic (no I/O).
 *
 * Reads a customer's cable request text (a BOQ row, a spec line, a typed description) with the library's one parser and compares
 * it with the cable library through the one matcher (R13-9: `proposeCableCandidates`, up to three candidates with separate scores).
 * Every line ends in one of four outcomes:
 *   EXISTS      a released cable matches every parameter the customer stated
 *   CLOSE       the core (conductor, cores, size, voltage) matches but a secondary parameter differs
 *   NEW_DESIGN  no released cable matches the core: the Technical Office must design one
 *   NEEDS_INFO  the request lacks a core parameter: ask the customer
 *
 * Rules the agent never breaks:
 *   - It never invents a quantity: a missing quantity is a question for the customer.
 *   - It never adds a line by itself: it only proposes; a person confirms.
 *   - It does not touch costing or pricing.
 */

import { acceptableAsExactMaterialNumber, proposeCableCandidates, type CableCandidateView } from './cableLibrary/cableCandidates';
import type { LibraryCable } from './cableLibrary/cableRematch';
import { readCableParameters, type CableParams } from './cableLibrary/cableParameters';

export type IntakeOutcome = 'EXISTS' | 'CLOSE' | 'NEW_DESIGN' | 'NEEDS_INFO';

export const CORE_PARAMS = ['conductor', 'cores', 'sizeMm2', 'voltage'] as const;
export const SECONDARY_PARAMS = ['insulation', 'screen', 'armour', 'sheath', 'screenMm2', 'standard', 'colour'] as const;
type ParamKey = (typeof CORE_PARAMS)[number] | (typeof SECONDARY_PARAMS)[number];

export const PARAM_LABEL: Record<ParamKey, string> = {
  conductor: 'conductor',
  cores: 'cores',
  sizeMm2: 'size',
  voltage: 'voltage',
  insulation: 'insulation',
  screen: 'screen',
  armour: 'armour',
  sheath: 'sheath',
  screenMm2: 'screen size',
  standard: 'standard',
  colour: 'colour',
};

export interface IntakeLineInput {
  lineNo: number;
  text: string;
  /** A Material No. column of the file, when it has one. */
  materialNumber?: string | null;
  quantity?: number | null;
  uom?: string | null;
  source?: string;
}

export interface IntakeProposal {
  lineNo: number;
  text: string;
  source?: string;
  parsed: CableParams;
  quantity: number | null;
  uom: string | null;
  outcome: IntakeOutcome;
  /** 0–100, how sure the agent is of its outcome. */
  confidence: number;
  reason: string;
  /** The material number the file names for this line (its Material No. column), if any. */
  materialNumber: string | null;
  /** Up to three candidates, best first, each with its own scores. None is chosen: the person chooses. */
  candidates: CableCandidateView[];
  questions: string[];
}

const UOM_ALIASES: Record<string, string> = { KM: 'KM', KMS: 'KM', M: 'M', MTR: 'M', MTRS: 'M', METER: 'M', METERS: 'M', METRE: 'M', METRES: 'M', LM: 'M' };

export function normaliseUom(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return UOM_ALIASES[String(raw).trim().toUpperCase().replace(/\./g, '')] || null;
}

/** Where a line picked in the cable catalog on New Quotation (not read by the agent) came from (its `source`). */
export const CATALOG_LINE_SOURCE = 'Picked from the catalog';

/** The note kept on a committed intake line saying where it came from: the file it was read from, or the catalog. */
export function intakeLineSourceNote(source: string | null | undefined): string | null {
  const s = String(source || '').trim();
  if (!s) return null;
  return s === CATALOG_LINE_SOURCE ? 'From the cable catalog' : `From ${s}`;
}

/**
 * The metres a quantity asks for, when its unit is one we know: kilometres times 1000, metres as they are. A quantity with no unit
 * (or one we do not know) is null: the length is never guessed, the person types it.
 */
export function lengthMetersOf(quantity: number, uom: string | null | undefined): number | null {
  const unit = normaliseUom(uom);
  if (!unit || !(quantity > 0)) return null;
  return unit === 'M' ? quantity : quantity * 1000;
}

/** The metres a confirmed intake line asks for (its unit is confirmed on that screen): kilometres times 1000, metres as they are. */
export function intakeLineLengthMeters(quantity: number, uom: string | null | undefined): number {
  return String(uom || 'KM').toUpperCase() === 'M' ? quantity : quantity * 1000;
}

export function proposeLine(input: IntakeLineInput, library: readonly LibraryCable[]): IntakeProposal {
  const parsed = readCableParameters(input.text);
  const quantity = typeof input.quantity === 'number' && Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : null;
  const uom = normaliseUom(input.uom);
  const questions: string[] = [];
  if (quantity === null) questions.push(`Line ${input.lineNo}: the quantity is missing. Please confirm the length required.`);
  else if (!uom) questions.push(`Line ${input.lineNo}: please confirm the unit (km or m) for quantity ${quantity}.`);

  const proposal = proposeCableCandidates({ text: input.text, materialNumber: input.materialNumber }, library);
  const candidates = proposal.candidates;
  const base = { lineNo: input.lineNo, text: input.text, source: input.source, parsed, quantity, uom, materialNumber: input.materialNumber?.trim() || null, candidates, questions };
  const top = candidates[0];

  // The file names a cable of the library and nothing it states about the core differs: that cable (shown as 100%).
  if (top && acceptableAsExactMaterialNumber(top)) {
    return { ...base, outcome: 'EXISTS', confidence: 100, reason: `The file names material number ${top.materialNumber}.` };
  }
  const missingCore = CORE_PARAMS.filter((k) => parsed[k] === undefined);
  if (missingCore.includes('cores') || missingCore.includes('sizeMm2') || missingCore.includes('conductor')) {
    const names = missingCore.map((k) => PARAM_LABEL[k]).join(', ');
    questions.push(`Line ${input.lineNo}: please confirm the ${names}.`);
    return { ...base, outcome: 'NEEDS_INFO', confidence: 0, reason: `Not enough detail to match: ${names} missing.` };
  }
  if (!parsed.voltage) questions.push(`Line ${input.lineNo}: please confirm the rated voltage (Uo/U).`);

  if (top && top.coreMatch && parsed.voltage && top.differences.length === 0) {
    return { ...base, outcome: 'EXISTS', confidence: Math.max(80, top.parameterScore), reason: `Matches all ${top.matched.length} stated parameters.` };
  }
  if (top && top.coreMatch && parsed.voltage) {
    const diff = top.differences.map((d) => `${d.label} ${d.requested} vs ${d.candidate}`).join('; ');
    return { ...base, outcome: 'CLOSE', confidence: top.parameterScore, reason: `Core matches; differs in ${diff}.` };
  }
  if (!parsed.voltage) {
    return { ...base, outcome: 'NEEDS_INFO', confidence: top ? top.parameterScore : 0, reason: 'Voltage not stated, so the cable cannot be confirmed.' };
  }
  const nearest = top && top.parameterScore > 0 ? ` Nearest released cable: ${top.materialNumber ?? top.reference ?? top.id} (${top.description}).` : '';
  return { ...base, outcome: 'NEW_DESIGN', confidence: top ? Math.round(100 - top.parameterScore / 2) : 90, reason: `No released cable matches conductor, cores, size and voltage.${nearest}` };
}

export function proposeLines(lines: IntakeLineInput[], library: readonly LibraryCable[]) {
  const proposals = lines.map((l) => proposeLine(l, library));
  const count = (o: IntakeOutcome) => proposals.filter((p) => p.outcome === o).length;
  return {
    proposals,
    summary: {
      total: proposals.length,
      exists: count('EXISTS'),
      close: count('CLOSE'),
      newDesign: count('NEW_DESIGN'),
      needsInfo: count('NEEDS_INFO'),
      missingQuantity: proposals.filter((p) => p.quantity === null).length,
      /** Lines whose file names a material number of the library: the one button "Accept all exact material-number matches" takes these. */
      exactMaterialNumber: proposals.filter((p) => p.candidates[0] && acceptableAsExactMaterialNumber(p.candidates[0])).length,
    },
    questions: proposals.flatMap((p) => p.questions),
  };
}

/* ------------------------------------------------------------------ */
/* Reading rows out of a BOQ table (already parsed into a 2-D array).   */
/* ------------------------------------------------------------------ */

/** Headers that name the description column; "item" and "material" are only the fallback (an Item column is a row number, usually beside Description). */
const DESC_HEADERS = /^(description|cable|cable description|item description|specification|size\s*&?\s*type)$/i;
const WEAK_DESC_HEADERS = /^(material|item)$/i;
const QTY_HEADERS = /^(qty|quantity|qnty|length|total length|req\.?\s*qty|required quantity)$/i;
const MATERIAL_NO_HEADERS = /^((cable\s*)?material\s*(no\.?|number|code)|mat\.?\s*(no\.?|number)|item\s*code|code)$/i;
const UOM_HEADERS = /^(unit|uom|u\.?o\.?m\.?|units)$/i;

export interface BoqExtraction {
  lines: IntakeLineInput[];
  headerRow: number | null;
  warnings: string[];
}

/** The later tables of the app's own inquiry export: the cable lines end where one of them starts. */
const AFTER_CABLE_LINES = /^(drum schedule|commercial totals)$/i;
/** Only a figure, with or without a length or weight unit: a quantity or a total, not a cable. Eight digits and more can be a material number. */
const isBareFigure = (v: string) => /^[\d.,\s]+(m|km|mtr|kg)?$/i.test(v) && !/^\d{8,}$/.test(v);

/** Find the header row and pull description / quantity / unit columns from a sheet. */
export function extractBoqLines(rows: unknown[][], sourceName: string): BoqExtraction {
  const warnings: string[] = [];
  const cell = (v: unknown) => (v == null ? '' : String(v).trim());
  let headerRow: number | null = null;
  let descCol = -1;
  let qtyCol = -1;
  let uomCol = -1;
  let materialCol = -1;
  for (let r = 0; r < Math.min(rows.length, 30); r += 1) {
    const cells = (rows[r] || []).map(cell);
    const strong = cells.findIndex((c) => DESC_HEADERS.test(c));
    const d = strong >= 0 ? strong : cells.findIndex((c) => WEAK_DESC_HEADERS.test(c));
    if (d >= 0) {
      headerRow = r;
      descCol = d;
      qtyCol = cells.findIndex((c) => QTY_HEADERS.test(c));
      uomCol = cells.findIndex((c) => UOM_HEADERS.test(c));
      materialCol = cells.findIndex((c) => MATERIAL_NO_HEADERS.test(c));
      break;
    }
  }
  if (headerRow === null) {
    warnings.push('No header row with a description column was found; each non-empty row was read as a description.');
  }
  const lines: IntakeLineInput[] = [];
  const start = headerRow === null ? 0 : headerRow + 1;
  for (let r = start; r < rows.length; r += 1) {
    const cells = (rows[r] || []).map(cell);
    const filled = cells.filter(Boolean);
    if (headerRow !== null && filled.length === 1 && AFTER_CABLE_LINES.test(filled[0])) break;
    const described = descCol >= 0 ? cells[descCol] : cells.filter(Boolean).sort((a, b) => b.length - a.length)[0] || '';
    const materialNumber = materialCol >= 0 ? cells[materialCol] || null : null;
    // A row with only a material number is an item too (its description is the number); section titles and blank rows are skipped.
    if ((!described || !/\d/.test(described)) && !materialNumber) continue;
    if (!materialNumber && isBareFigure(described)) continue;
    const text = described || String(materialNumber);
    const qtyRaw = qtyCol >= 0 ? cells[qtyCol] : '';
    const qty = qtyRaw ? Number(qtyRaw.replace(/,/g, '')) : NaN;
    let uom = uomCol >= 0 ? cells[uomCol] : '';
    if (!uom && qtyRaw) {
      const m = qtyRaw.match(/[a-z]+/i);
      if (m) uom = m[0];
    }
    lines.push({
      lineNo: lines.length + 1,
      text,
      materialNumber,
      quantity: Number.isFinite(qty) && qty > 0 ? qty : null,
      uom: uom || null,
      source: `${sourceName} · row ${r + 1}`,
    });
  }
  if (lines.length === 0) warnings.push('No cable lines were found in this file.');
  return { lines, headerRow, warnings };
}

/** Plain pasted text: one cable per line, optional trailing "qty unit". */
const num = (s: string): number => Number(s.replace(',', '.'));

export function extractTextLines(text: string, sourceName = 'Pasted text'): BoqExtraction {
  const lines: IntakeLineInput[] = [];
  for (const [i, rawLine] of String(text || '').split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || !/\d/.test(line)) continue;
    const q = line.match(/[-–,;]\s*(\d+(?:[.,]\d+)?)\s*(km|kms|m|mtr|mtrs|meters?|metres?)\s*$/i);
    lines.push({
      lineNo: lines.length + 1,
      text: q ? line.slice(0, q.index).trim() : line,
      quantity: q ? num(q[1]) : null,
      uom: q ? q[2] : null,
      source: `${sourceName} · line ${i + 1}`,
    });
  }
  return { lines, headerRow: null, warnings: lines.length ? [] : ['No cable lines were found in the text.'] };
}
