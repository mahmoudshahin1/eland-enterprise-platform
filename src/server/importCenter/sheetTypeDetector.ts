// Import Center: sheet data-type detection from column signatures.
//
// Detection relies ONLY on the header row (and, for one pair of sheets that share identical
// headers, on how many distinct values a column holds over the whole sheet) -- never on the sheet
// name, so renamed or reordered sheets and extra columns still detect correctly.
//
// Each type has a signature: marker columns with weights (type-distinctive headers weigh more
// than generic ones such as "Designation"). A type's score is the weighted share of its markers
// present in the sheet. Where two different types score within AMBIGUITY_MARGIN of each other the
// result is flagged ambiguous with low confidence and NO type is picked -- the wizard asks.
//
// D7: "All Materials" has exactly the same headers as "Cables" but holds every material type
// (Wire, Core, Drum, ...), whereas Cables holds only Type = Cable. That sheet and "Customer
// Groups" are detected as RAW SOURCE types (kept as source data, never promoted).

import type { ColumnProfile } from './discovery';
import { type ImportDataType, type RawSourceType } from './fieldCatalog';

export type DetectableType = ImportDataType | RawSourceType;

interface Marker {
  names: string[];
  weight: number;
}

const m = (weight: number, ...names: string[]): Marker => ({ weight, names });

const MATERIAL_NO = m(2, 'Material No.', 'Material Number', 'Cable Material Number', 'MaterialNo', 'Mat No');
const CABLE_SHAPE: Marker[] = [
  MATERIAL_NO,
  m(1, 'C2 No.'),
  m(1, 'Designation', 'Description'),
  m(2, 'Designation 2'),
  m(1, 'Kind'),
  m(1, 'Type'),
  m(0.5, 'Status'),
  m(0.5, 'Blocked'),
  m(2, 'Customer Group'),
  m(2, 'Put-up'),
  m(2, 'Family'),
  m(2, 'Cores'),
  m(2, 'Outer Diameter mm'),
  m(2, 'Weight kg/km'),
  m(0.5, 'Created'),
  m(0.5, 'Changed'),
];

export const TYPE_SIGNATURES: Record<DetectableType, Marker[]> = {
  c2_cable: CABLE_SHAPE,
  raw_all_materials: CABLE_SHAPE,
  raw_customer_groups: [m(3, 'Customer Group'), m(3, 'Cables'), m(3, 'All Materials'), m(3, 'Put-up Types Used')],
  c2_drum: [
    m(3, 'Drum No.', 'Drum Code'),
    m(1, 'Designation'),
    m(1, 'Class'),
    m(1, 'Category'),
    m(2, 'Flange Diameter mm'),
    m(2, 'Core Diameter mm'),
    m(2, 'Total Width mm'),
    m(2, 'Usable Width mm'),
    m(2, 'Edge mm'),
    m(2, 'Drum Weight kg'),
    m(2, 'Max Load kg'),
    m(2, 'Property'),
    m(2, 'Extra Info'),
    m(1, 'Material Status'),
    m(0.5, 'Blocked'),
  ],
  c2_putup_drum: [
    m(3, 'Put-up'),
    m(3, 'Cables / Materials with it'),
    m(3, 'Drum No.', 'Drum Code'),
    m(3, 'Drum Class'),
    m(3, 'Drum Category'),
    m(2, 'Flange Diameter mm'),
    m(2, 'Usable Width mm'),
    m(2, 'Max Load kg'),
  ],
  c2_drum_usage: [
    MATERIAL_NO,
    m(1, 'Designation'),
    m(3, 'Drum / LC Type'),
    m(3, 'LC Type Name'),
    m(1, 'Class'),
    m(3, 'Times Used'),
    m(3, 'Total Quantity'),
    m(3, 'Last Used'),
  ],
  c2_dbom: [
    m(3, 'DBOM / Material No.'),
    m(1, 'C2 No.'),
    m(1, 'Variant'),
    m(1, 'Designation'),
    m(1, 'Type'),
    m(0.5, 'Status'),
    m(3, 'Items'),
    m(0.5, 'Created'),
    m(0.5, 'Changed'),
  ],
  c2_dbom_item: [
    m(3, 'DBOM / Material No.'),
    m(1, 'Variant'),
    m(2, 'Pos.'),
    m(3, 'Component No.'),
    m(2, 'Component Designation'),
    m(2, 'Component Type'),
    m(2, 'Layer / Part'),
    m(2, 'No. of Elements'),
    m(2, 'No. of Drums/Spools'),
    m(2, 'Material Type'),
  ],
  c2_routing: [
    MATERIAL_NO,
    m(1, 'C2 No.'),
    m(1, 'Variant'),
    m(3, 'Preferred'),
    m(0.5, 'Status'),
    m(3, 'Lot Size'),
    m(3, 'Operations'),
    m(0.5, 'Created'),
    m(0.5, 'Changed'),
  ],
  c2_mbom: [
    MATERIAL_NO,
    m(3, 'Routing Variant'),
    m(3, 'Op. No.'),
    m(3, 'Machine'),
    m(3, 'Operation Type'),
    m(2, 'Item'),
    m(3, 'Component No.'),
    m(2, 'Component Designation'),
    m(2, 'Component Type'),
    m(2, 'Quantity'),
    m(3, 'Quantity incl. Scrap'),
    m(3, 'Scrap %'),
    m(3, 'For Quantity'),
  ],
};

export const AMBIGUITY_MARGIN = 0.15;
/** Minimum score for a type to be proposed at all. */
export const MIN_SCORE = 0.6;
/** Cap on the confidence reported for an ambiguous result. */
export const AMBIGUOUS_CONFIDENCE_CAP = 0.4;
/** A material-type column with more than this many distinct values marks a mixed-material sheet. */
const MIXED_TYPE_MIN_DISTINCT = 3;

export interface TypeScore {
  type: DetectableType;
  score: number;
}

export interface SheetTypeDetection {
  /** The proposed type, or null when nothing scored well enough or the result is ambiguous. */
  type: DetectableType | null;
  confidence: number;
  ambiguous: boolean;
  /** Best-scoring candidates first (score > 0). */
  candidates: TypeScore[];
  reason: string;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function detectSheetType(columns: ColumnProfile[]): SheetTypeDetection {
  const headers = columns.map((c) => norm(c.header)).filter((h) => h.length > 0);
  const present = new Set(headers);

  const scores = new Map<DetectableType, number>();
  for (const [type, markers] of Object.entries(TYPE_SIGNATURES) as [DetectableType, Marker[]][]) {
    const total = markers.reduce((s, mk) => s + mk.weight, 0);
    const matched = markers.filter((mk) => mk.names.some((n) => present.has(norm(n)))).reduce((s, mk) => s + mk.weight, 0);
    scores.set(type, total === 0 ? 0 : matched / total);
  }

  // Cables vs All Materials: identical headers; only the material-type column's variety differs.
  let reason = 'column signature';
  const cableScore = scores.get('c2_cable') ?? 0;
  if (cableScore >= MIN_SCORE) {
    const typeColumn = columns.find((c) => norm(c.header) === 'type');
    const distinct = typeColumn?.distinctAll;
    if (distinct !== undefined && distinct >= MIXED_TYPE_MIN_DISTINCT) {
      scores.set('c2_cable', cableScore - 0.4);
      reason = `Type column has ${distinct > 20 ? 'more than 20' : distinct} distinct values: a mixed-material sheet (raw source)`;
    } else if (distinct !== undefined && distinct <= 1) {
      scores.set('raw_all_materials', cableScore - 0.4);
      reason = 'Type column holds a single value: a cable-only sheet';
    } else {
      reason = 'Cable-shaped headers but the material-type variety is unknown or inconclusive';
    }
  }

  const candidates = [...scores.entries()]
    .map(([type, score]) => ({ type, score }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best || best.score < MIN_SCORE) {
    return { type: null, confidence: best?.score ?? 0, ambiguous: false, candidates, reason: 'no data type matches the column headers' };
  }
  const runnerUp = candidates[1];
  if (runnerUp && runnerUp.score >= MIN_SCORE && best.score - runnerUp.score < AMBIGUITY_MARGIN) {
    return {
      type: null,
      confidence: Math.min(best.score, AMBIGUOUS_CONFIDENCE_CAP),
      ambiguous: true,
      candidates,
      reason: `${best.type} and ${runnerUp.type} score alike (${reason})`,
    };
  }
  return { type: best.type, confidence: Math.round(best.score * 1000) / 1000, ambiguous: false, candidates, reason };
}
