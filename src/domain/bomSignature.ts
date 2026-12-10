/** Identical-BOM detection between two different cables (pure). A match is a warning, never a block. */

export interface SignatureLine {
  rawMaterialCode: string;
  consumption: number | string;
  uom: string;
  stage?: string;
}

export function bomSignature(lines: readonly SignatureLine[]): string {
  return lines
    .map((l) => `${String(l.rawMaterialCode).trim().toUpperCase()}|${String(l.stage || 'OTHER').trim().toUpperCase()}|${Number(l.consumption).toFixed(4)}|${String(l.uom).trim().toLowerCase()}`)
    .sort()
    .join(';');
}

/** Every pair of different cables whose BOM signature is identical, reported once with a < b. */
export function findIdenticalBomPairs(cables: ReadonlyArray<{ materialNumber: string; signature: string }>): Array<{ a: string; b: string }> {
  const bySignature = new Map<string, string[]>();
  for (const c of cables) {
    if (!c.signature) continue;
    bySignature.set(c.signature, [...(bySignature.get(c.signature) || []), c.materialNumber]);
  }
  const pairs: Array<{ a: string; b: string }> = [];
  for (const group of bySignature.values()) {
    const sorted = [...new Set(group)].sort();
    for (let i = 0; i < sorted.length; i += 1) for (let j = i + 1; j < sorted.length; j += 1) pairs.push({ a: sorted[i], b: sorted[j] });
  }
  return pairs.sort((x, y) => (x.a + x.b).localeCompare(y.a + y.b));
}
