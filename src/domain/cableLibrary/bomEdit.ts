/**
 * A manager or Section Head corrects a cable's BOM while adding it to the Cable Master (owner decision D5). The uploaded BOM is approved
 * first, as it was priced; the corrected one becomes the cable's next version. Pure: what was sent, checked and cleaned.
 */
export interface EditedBomLine {
  code: string;
  quantity: number;
  uom: 'kg' | 'm2' | 'pcs';
  /** Needed for a material that is not in Raw Materials. */
  description: string | null;
  /** The process stage the upload gave the line ('' when none): the same material in two stages stays two lines. */
  stage: string;
}

export interface BomEdit {
  rowId: string;
  lines: EditedBomLine[];
  /** The cable's weight with the corrected BOM; null keeps the one it has. */
  weightKgKm: number | null;
}

const UNITS = ['kg', 'm2', 'pcs'];
const CODE = /^[A-Za-z0-9][A-Za-z0-9.*_-]{0,39}$/;
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const above = (v: unknown): number | null => ((typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

/** The edits of one decision; the first problem in words. Nothing sent is no edit. */
export function readBomEdits(value: unknown): { ok: true; edits: BomEdit[] } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, edits: [] };
  if (!Array.isArray(value)) return { ok: false, error: 'The corrected BOMs could not be read.' };
  const edits: BomEdit[] = [];
  for (const item of value) {
    const { rowId, lines, weightKgKm } = record(item);
    if (typeof rowId !== 'string' || !rowId || edits.some((e) => e.rowId === rowId)) return { ok: false, error: 'The corrected BOMs could not be read.' };
    const merged = new Map<string, EditedBomLine>();
    for (const raw of Array.isArray(lines) ? lines : []) {
      const l = record(raw);
      const code = String(l.code ?? '').trim();
      const quantity = above(l.quantity);
      const uom = String(l.uom ?? '').trim().toLowerCase();
      if (!CODE.test(code)) return { ok: false, error: `"${code}" is not a material code.` };
      if (!quantity) return { ok: false, error: `The quantity of ${code} must be a number above zero.` };
      if (!UNITS.includes(uom)) return { ok: false, error: `The unit of ${code} is kg, m2 or pcs.` };
      const stage = String(l.stage ?? '').trim().slice(0, 40);
      const key = `${code.toUpperCase()}|${uom}|${stage.toUpperCase()}`;
      const held = merged.get(key);
      merged.set(key, { code: held?.code ?? code, uom: uom as EditedBomLine['uom'], quantity: Number(((held?.quantity ?? 0) + quantity).toFixed(6)), description: held?.description ?? (String(l.description ?? '').trim().slice(0, 300) || null), stage });
    }
    if (merged.size === 0) return { ok: false, error: 'A corrected BOM needs at least one material.' };
    const weight = weightKgKm === undefined || weightKgKm === null || weightKgKm === '' ? null : above(weightKgKm);
    if (weight === null && weightKgKm !== undefined && weightKgKm !== null && weightKgKm !== '') return { ok: false, error: 'The cable weight must be a number above zero.' };
    edits.push({ rowId, lines: [...merged.values()], weightKgKm: weight });
  }
  return { ok: true, edits };
}
