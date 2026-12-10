/** BOM rules for Technical Office custom cables (pure). */

export const CUSTOM_CABLE_BOM_STAGES = ['CONDUCTOR', 'INSULATION', 'ASSEMBLY', 'BEDDING', 'ARMOUR', 'SHEATH', 'SCREEN', 'OTHER'] as const;
export type CustomCableBomStage = (typeof CUSTOM_CABLE_BOM_STAGES)[number];

/** The official factory BOM uses kg, PCS and m2. */
export const CUSTOM_CABLE_BOM_UOMS = ['kg', 'm', 'm2', 'pcs'] as const;

export interface CustomCableBomLineInput {
  rawMaterialCode: string;
  consumption: number;
  uom: string;
  /** Defaults to OTHER when omitted. */
  stage?: string;
}

export type BomValidation = { ok: true } | { ok: false; message: string };

export function normalizeBomStage(stage: string | undefined | null): string {
  const value = String(stage || 'OTHER').trim().toUpperCase();
  return value;
}

export type GovernedProcessStageResult =
  | { ok: true; stage: string; message?: undefined }
  | { ok: false; stage?: undefined; message: string };

/** Stage of a governed BOM line: '' (legacy, no stage) or one of CUSTOM_CABLE_BOM_STAGES, case/space-insensitive. */
export function normalizeGovernedProcessStage(raw: string | null | undefined): GovernedProcessStageResult {
  const value = String(raw ?? '').trim().toUpperCase();
  if (value === '') return { ok: true, stage: '' };
  if ((CUSTOM_CABLE_BOM_STAGES as readonly string[]).includes(value)) return { ok: true, stage: value };
  return { ok: false, message: `Unknown process stage ${value}.` };
}

/** 1–60 lines; each needs a code, consumption > 0 and a unit. The same material may repeat across stages, never within one. */
export function validateCustomCableBom(lines: readonly CustomCableBomLineInput[]): BomValidation {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 60) {
    return { ok: false, message: 'Assign between 1 and 60 BOM lines.' };
  }
  const seen = new Set<string>();
  for (const line of lines) {
    const code = String(line.rawMaterialCode || '').trim();
    const stage = normalizeBomStage(line.stage);
    if (!code || !(Number(line.consumption) > 0) || !(CUSTOM_CABLE_BOM_UOMS as readonly string[]).includes(String(line.uom || '').toLowerCase())) {
      return { ok: false, message: 'Every BOM line needs a raw material code, a consumption > 0 and a unit (kg, m, m2 or pcs).' };
    }
    if (!(CUSTOM_CABLE_BOM_STAGES as readonly string[]).includes(stage)) {
      return { ok: false, message: `Unknown BOM stage ${stage}.` };
    }
    const key = `${code.toUpperCase()}|${stage}`;
    if (seen.has(key)) return { ok: false, message: `Raw material ${code} appears twice in stage ${stage}.` };
    seen.add(key);
  }
  return { ok: true };
}

/**
 * Default process stage for a new BOM row: the first stage not yet used by the same raw material in the other rows
 * (a material may repeat across stages, never within one); OTHER once every stage is taken.
 */
export function defaultBomStage(
  rawMaterialCode: string,
  otherRows: ReadonlyArray<{ rawMaterialCode: string; stage?: string }>
): string {
  const code = rawMaterialCode.trim().toUpperCase();
  const used = new Set(
    otherRows.filter((r) => code && r.rawMaterialCode.trim().toUpperCase() === code).map((r) => normalizeBomStage(r.stage))
  );
  return CUSTOM_CABLE_BOM_STAGES.find((stage) => !used.has(stage)) ?? 'OTHER';
}
