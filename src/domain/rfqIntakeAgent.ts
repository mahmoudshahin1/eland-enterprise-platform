/**
 * RFQ intake agent — pure domain logic (no I/O).
 *
 * Reads a customer's cable request text (a BOQ row, a spec line, a typed description),
 * turns it into structured cable parameters, and compares it with released Cable Master rows.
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

export type IntakeConductor = 'CU' | 'AL';
export type IntakeOutcome = 'EXISTS' | 'CLOSE' | 'NEW_DESIGN' | 'NEEDS_INFO';

export interface ParsedCableRequest {
  conductor?: IntakeConductor;
  cores?: number;
  sizeMm2?: number;
  /** Concentric screen / earth conductor CSA, e.g. 1X70/16 → 16. */
  screenMm2?: number;
  insulation?: string;
  screen?: string;
  armour?: string;
  sheath?: string;
  /** Normalised "Uo/U kV", e.g. "0.6/1", "6.35/11", "127/220". */
  voltage?: string;
  standard?: string;
  colour?: string;
}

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

export const INSULATIONS: Array<[RegExp, string]> = [
  [/\bXLPE\b|\b2X\b/i, 'XLPE'],
  [/\bEPR\b/i, 'EPR'],
  [/\bPVC\b/i, 'PVC'],
];
export const ARMOURS: Array<[RegExp, string]> = [
  [/\bSWA\b/i, 'SWA'],
  [/\bAWA\b/i, 'AWA'],
  [/\bSTA\b/i, 'STA'],
  [/\bDSTA\b/i, 'DSTA'],
  [/\bUNARMOU?RED\b/i, 'NONE'],
];
export const SCREENS: Array<[RegExp, string]> = [
  [/\bCTS\b|COPPER TAPE/i, 'CTS'],
  [/\bCWS\b|COPPER WIRE SCREEN/i, 'CWS'],
];
export const SHEATHS: Array<[RegExp, string]> = [
  [/\bLSHF\b|\bLSZH\b|\bLS0H\b/i, 'LSHF'],
  [/\bHDPE\b/i, 'HDPE'],
  [/\bMDPE\b/i, 'MDPE'],
  [/\bPVC\b/i, 'PVC'],
];
const COLOURS = ['BLACK', 'RED', 'BLUE', 'GREY', 'GRAY', 'ORANGE', 'YELLOW', 'GREEN', 'WHITE', 'BROWN'];

function num(s: string): number {
  return Number(s.replace(',', '.'));
}

export function firstMatch(text: string, table: Array<[RegExp, string]>): string | undefined {
  for (const [re, value] of table) if (re.test(text)) return value;
  return undefined;
}

/** Normalise "0,6/1kV", "0.6/1 KV", "6.35/11", "127/220kV" into "Uo/U". A volt pair such as "450/750V" stays as written, the way the Cable Master writes it. */
export function normaliseVoltage(text: string): string | undefined {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*(?:\(\s*\d+(?:[.,]\d+)?\s*\)\s*)?k\s*v/i)
    || text.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*(?:v\b)?(?=\s|$|,)/i);
  if (m) {
    const uo = num(m[1]);
    const u = num(m[2]);
    if (uo > 0 && u > uo && u <= 800) return `${trimNum(uo)}/${trimNum(u)}`;
  }
  const single = text.match(/\b(\d+(?:[.,]\d+)?)\s*k\s*v\b/i);
  if (single) {
    const u = num(single[1]);
    // Common single-value statements map to the standard Uo/U pair.
    const pairs: Record<string, string> = { '1': '0.6/1', '11': '6.35/11', '10': '6/10', '20': '12/20', '33': '19/33', '30': '18/30', '132': '76/132', '220': '127/220' };
    return pairs[trimNum(u)] || undefined;
  }
  return undefined;
}

function trimNum(n: number): string {
  return String(Number(n.toFixed(3)));
}

/** Parse one free-text cable description into structured parameters. */
export function parseCableRequest(raw: string): ParsedCableRequest {
  const text = ` ${String(raw || '').replace(/×/g, 'x').replace(/\s+/g, ' ').trim()} `;
  const out: ParsedCableRequest = {};

  if (/\b(CU|COPPER)\b/i.test(text) || /^\s*N(?!A)\d?/.test(text)) out.conductor = 'CU';
  if (/\b(AL|ALU|ALUMINIUM|ALUMINUM)\b/i.test(text) || /\bNA2X/i.test(text)) out.conductor = 'AL';

  // "4x240", "4 x 240mm2", "1X70/16 mm2", "3C 70", "4 core 95"
  const csa = text.match(/(\d{1,2})\s*x\s*(\d{1,4}(?:[.,]\d+)?)(?:\s*\/\s*(\d{1,3}(?:[.,]\d+)?))?\s*(?:mm2|mm²|sqmm|mm)?/i)
    || text.match(/(\d{1,2})\s*(?:c|core|cores)\s*(?:x\s*)?(\d{1,4}(?:[.,]\d+)?)\s*(?:mm2|mm²|sqmm)?/i);
  if (csa) {
    out.cores = Number(csa[1]);
    out.sizeMm2 = num(csa[2]);
    if (csa[3]) out.screenMm2 = num(csa[3]);
  }

  out.insulation = firstMatch(text, INSULATIONS);
  out.armour = firstMatch(text, ARMOURS);
  out.screen = firstMatch(text, SCREENS);

  // Sheath: the outer material is the last sheath keyword in the text (PVC may also be insulation).
  const sheathHits = SHEATHS.flatMap(([re, value]) => {
    const g = new RegExp(re.source, 'gi');
    const hits: Array<{ at: number; value: string }> = [];
    let m: RegExpExecArray | null;
    while ((m = g.exec(text))) hits.push({ at: m.index, value });
    return hits;
  }).sort((a, b) => a.at - b.at);
  const lastSheath = sheathHits[sheathHits.length - 1];
  if (lastSheath && !(lastSheath.value === 'PVC' && out.insulation === 'PVC' && sheathHits.length === 1)) {
    out.sheath = lastSheath.value;
  }

  out.voltage = normaliseVoltage(text);

  const std = text.match(/\b(IEC|BS|SASO|VDE|NFC|IEEE)\s*-?\s*(\d{3,5}(?:-\d+)?)/i);
  if (std) out.standard = `${std[1].toUpperCase()} ${std[2]}`;

  const colour = COLOURS.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(text));
  if (colour) out.colour = colour === 'GRAY' ? 'GREY' : colour;

  for (const k of Object.keys(out) as Array<keyof ParsedCableRequest>) {
    if (out[k] === undefined) delete out[k];
  }
  return out;
}

export interface CableMasterCandidate {
  materialNumber: string;
  description: string;
  conductor?: string | null;
  cores?: string | null;
  conductorSize?: string | null;
  voltage?: string | null;
  insulation?: string | null;
  screen?: string | null;
  armour?: string | null;
  sheath?: string | null;
  sheathColour?: string | null;
  standard?: string | null;
}

/** Structured columns win over the parsed description when both exist. */
export function candidateParams(c: CableMasterCandidate): ParsedCableRequest {
  const fromText = parseCableRequest(c.description);
  const fromCols = parseCableRequest(
    [c.conductor, c.cores && c.conductorSize ? `${c.cores}x${c.conductorSize}` : '', c.insulation, c.screen, c.armour, c.sheath, c.voltage ? `${c.voltage} kV` : '', c.standard, c.sheathColour]
      .filter(Boolean)
      .join(' ')
  );
  return { ...fromText, ...fromCols };
}

function sameValue(key: ParamKey, a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (key === 'standard') return String(a).replace(/\s/g, '').toUpperCase() === String(b).replace(/\s/g, '').toUpperCase();
  return String(a).toUpperCase() === String(b).toUpperCase();
}

export interface CandidateComparison {
  materialNumber: string;
  description: string;
  coreMatch: boolean;
  matched: string[];
  differs: Array<{ param: string; requested: string; offered: string }>;
  /** Share of the parameters the customer stated that this cable meets (0–1). */
  score: number;
}

export function compareWithCandidate(req: ParsedCableRequest, c: CableMasterCandidate): CandidateComparison {
  const cand = candidateParams(c);
  const matched: string[] = [];
  const differs: CandidateComparison['differs'] = [];
  let stated = 0;
  let coreMatch = true;
  for (const key of [...CORE_PARAMS, ...SECONDARY_PARAMS] as ParamKey[]) {
    const r = req[key];
    if (r === undefined) continue;
    stated += 1;
    const o = cand[key];
    if (o === undefined) {
      // Unknown on the catalogue side: cannot confirm a core parameter.
      if ((CORE_PARAMS as readonly string[]).includes(key)) coreMatch = false;
      continue;
    }
    if (sameValue(key, r, o)) matched.push(PARAM_LABEL[key]);
    else {
      differs.push({ param: PARAM_LABEL[key], requested: String(r), offered: String(o) });
      if ((CORE_PARAMS as readonly string[]).includes(key)) coreMatch = false;
    }
  }
  return {
    materialNumber: c.materialNumber,
    description: c.description,
    coreMatch,
    matched,
    differs,
    score: stated === 0 ? 0 : matched.length / stated,
  };
}

export interface IntakeLineInput {
  lineNo: number;
  text: string;
  quantity?: number | null;
  uom?: string | null;
  source?: string;
}

export interface IntakeProposal {
  lineNo: number;
  text: string;
  source?: string;
  parsed: ParsedCableRequest;
  quantity: number | null;
  uom: string | null;
  outcome: IntakeOutcome;
  /** 0–100, how sure the agent is of its outcome. */
  confidence: number;
  reason: string;
  best?: CandidateComparison;
  alternatives: CandidateComparison[];
  questions: string[];
}

const UOM_ALIASES: Record<string, string> = { KM: 'KM', KMS: 'KM', M: 'M', MTR: 'M', MTRS: 'M', METER: 'M', METERS: 'M', METRE: 'M', METRES: 'M', LM: 'M' };

export function normaliseUom(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return UOM_ALIASES[String(raw).trim().toUpperCase().replace(/\./g, '')] || null;
}

/** Classify one requested line against the released catalogue. */
/** Where a line picked in the cable catalog on New Quotation (not read by the agent) came from (its `source`). */
export const CATALOG_LINE_SOURCE = 'Picked from the catalog';

/** The note kept on a committed intake line saying where it came from: the file it was read from, or the catalog. */
export function intakeLineSourceNote(source: string | null | undefined): string | null {
  const s = String(source || '').trim();
  if (!s) return null;
  return s === CATALOG_LINE_SOURCE ? 'From the cable catalog' : `From ${s}`;
}

/** The metres a confirmed intake line asks for: kilometres times 1000, metres as they are. */
export function intakeLineLengthMeters(quantity: number, uom: string | null | undefined): number {
  return String(uom || 'KM').toUpperCase() === 'M' ? quantity : quantity * 1000;
}

export function proposeLine(input: IntakeLineInput, catalogue: CableMasterCandidate[]): IntakeProposal {
  const parsed = parseCableRequest(input.text);
  const quantity = typeof input.quantity === 'number' && Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : null;
  const uom = normaliseUom(input.uom);
  const questions: string[] = [];
  if (quantity === null) questions.push(`Line ${input.lineNo}: the quantity is missing. Please confirm the length required.`);
  else if (!uom) questions.push(`Line ${input.lineNo}: please confirm the unit (km or m) for quantity ${quantity}.`);

  const base = { lineNo: input.lineNo, text: input.text, source: input.source, parsed, quantity, uom };
  const missingCore = CORE_PARAMS.filter((k) => parsed[k] === undefined);
  if (missingCore.includes('cores') || missingCore.includes('sizeMm2') || missingCore.includes('conductor')) {
    const names = missingCore.map((k) => PARAM_LABEL[k]).join(', ');
    questions.push(`Line ${input.lineNo}: please confirm the ${names}.`);
    return { ...base, outcome: 'NEEDS_INFO', confidence: 0, reason: `Not enough detail to match: ${names} missing.`, alternatives: [], questions };
  }

  const ranked = catalogue
    .map((c) => compareWithCandidate(parsed, c))
    .sort((a, b) => Number(b.coreMatch) - Number(a.coreMatch) || b.score - a.score || a.differs.length - b.differs.length);
  const best = ranked[0];
  const alternatives = ranked.slice(1, 4).filter((c) => c.score > 0);

  if (!parsed.voltage) {
    questions.push(`Line ${input.lineNo}: please confirm the rated voltage (Uo/U).`);
  }

  if (best && best.coreMatch && parsed.voltage && best.differs.length === 0) {
    return { ...base, outcome: 'EXISTS', confidence: Math.round(100 * Math.max(0.8, best.score)), reason: `Matches all ${best.matched.length} stated parameters.`, best, alternatives, questions };
  }
  if (best && best.coreMatch && parsed.voltage) {
    const diff = best.differs.map((d) => `${d.param} ${d.requested} vs ${d.offered}`).join('; ');
    return { ...base, outcome: 'CLOSE', confidence: Math.round(100 * best.score), reason: `Core matches; differs in ${diff}.`, best, alternatives, questions };
  }
  if (!parsed.voltage) {
    return { ...base, outcome: 'NEEDS_INFO', confidence: best ? Math.round(100 * best.score) : 0, reason: 'Voltage not stated, so the cable cannot be confirmed.', best, alternatives, questions };
  }
  const nearest = best && best.score > 0 ? ` Nearest released cable: ${best.materialNumber} (${best.description}).` : '';
  return { ...base, outcome: 'NEW_DESIGN', confidence: best ? Math.round(100 * (1 - best.score / 2)) : 90, reason: `No released cable matches conductor, cores, size and voltage.${nearest}`, best, alternatives, questions };
}

export function proposeLines(lines: IntakeLineInput[], catalogue: CableMasterCandidate[]) {
  const proposals = lines.map((l) => proposeLine(l, catalogue));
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
    },
    questions: proposals.flatMap((p) => p.questions),
  };
}

/* ------------------------------------------------------------------ */
/* Reading rows out of a BOQ table (already parsed into a 2-D array).   */
/* ------------------------------------------------------------------ */

const DESC_HEADERS = /^(description|cable|cable description|item description|specification|size\s*&?\s*type|material|item)$/i;
const QTY_HEADERS = /^(qty|quantity|qnty|length|total length|req\.?\s*qty|required quantity)$/i;
const UOM_HEADERS = /^(unit|uom|u\.?o\.?m\.?|units)$/i;

export interface BoqExtraction {
  lines: IntakeLineInput[];
  headerRow: number | null;
  warnings: string[];
}

/** Find the header row and pull description / quantity / unit columns from a sheet. */
export function extractBoqLines(rows: unknown[][], sourceName: string): BoqExtraction {
  const warnings: string[] = [];
  const cell = (v: unknown) => (v == null ? '' : String(v).trim());
  let headerRow: number | null = null;
  let descCol = -1;
  let qtyCol = -1;
  let uomCol = -1;
  for (let r = 0; r < Math.min(rows.length, 30); r += 1) {
    const cells = (rows[r] || []).map(cell);
    const d = cells.findIndex((c) => DESC_HEADERS.test(c));
    if (d >= 0) {
      headerRow = r;
      descCol = d;
      qtyCol = cells.findIndex((c) => QTY_HEADERS.test(c));
      uomCol = cells.findIndex((c) => UOM_HEADERS.test(c));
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
    const text = descCol >= 0 ? cells[descCol] : cells.filter(Boolean).sort((a, b) => b.length - a.length)[0] || '';
    if (!text || !/\d/.test(text)) continue; // skip section titles and blank rows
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
      quantity: Number.isFinite(qty) && qty > 0 ? qty : null,
      uom: uom || null,
      source: `${sourceName} · row ${r + 1}`,
    });
  }
  if (lines.length === 0) warnings.push('No cable lines were found in this file.');
  return { lines, headerRow, warnings };
}

/** Plain pasted text: one cable per line, optional trailing "qty unit". */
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
