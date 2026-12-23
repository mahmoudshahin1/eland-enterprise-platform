/**
 * The one cable text parser (pure, no I/O). Reads a cable description from any source (a customer's BOQ row, a design file, a typed
 * line, a Cable Master or C2 description) into structured parameters: conductor, cores, size, voltage, insulation, screen, armour,
 * sheath, standard, colour. R13-9: this is the only parser; the intake agent, the library's `readCableParameters`, the DesignBom
 * and the nearest-cable comparison all read text through it. A value that is not in the text is left out, never guessed.
 */

export type IntakeConductor = 'CU' | 'AL';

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
