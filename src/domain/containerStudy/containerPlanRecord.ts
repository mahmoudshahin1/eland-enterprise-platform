import type { PairEvaluation, PlanState, StuffingMode, Arrangement } from './containerStudyTypes';
import type { ContainerTypeCode } from '../stackingSafety/safetyTypes';
import { CONTAINER_TYPE_CODES } from '../stackingSafety/safetyTypes';

/**
 * R13-8A: the container plan as it is saved on the quotation (stamp version 2), and how its older shape reads (pure).
 *
 * The saved record holds the arrangement the engineer saved, the state the SERVER worked out (never the one the browser asked
 * for), what was missing, the rationale of a plan that is not the recommended one, and, for a stacked plan, who confirmed the
 * stacking and which pairs were NOT CHECKED when they did. A plan saved before this step (version 1: a type and a count)
 * is read as "Legacy plan, not verified".
 */

export const CONTAINER_PLAN_VERSION = 2 as const;

export interface SavedContainerSnapshot {
  typeCode: ContainerTypeCode;
  layers: 1 | 2;
  drums: number;
  pallets: number;
  weightKg: number | null;
  payloadKg: number | null;
  fillPct: number | null;
}

export interface ContainerPlanRecord {
  version: typeof CONTAINER_PLAN_VERSION;
  state: PlanState;
  arrangement: Arrangement;
  containers: SavedContainerSnapshot[];
  /** The key of the plan the system recommended when this one was saved. */
  recommendedKey: string | null;
  /** True when the saved arrangement is the recommended plan (or its stacked variant). */
  isRecommended: boolean;
  rationale: string | null;
  warnings: string[];
  missingData: string[];
  stacking: null | { confirmedBy: string; confirmedAt: string; pairs: PairEvaluation[]; notChecked: string[] };
  /**
   * The hash of the Drum Master values the plan was worked out from (empty weights, sizes, lagged values of the drums used). When it
   * differs from today's, the plan is out of date. A plan saved before this field existed has none, and is judged by the drums alone.
   */
  drumDataHash?: string;
  /**
   * R13-8B: MANUAL when the engineer placed the units by hand (positions saved with the arrangement); CALCULATED when it is a plan the
   * system proposed. A plan saved before this field is CALCULATED. A calculated plan never replaces a manual one without the engineer saying so.
   */
  source?: 'CALCULATED' | 'MANUAL';
}

/** How the saved plan reads to the old readers (the release summary, the notices): the dominant type and the total count. */
export function summaryPlanOf(containers: ReadonlyArray<{ typeCode: ContainerTypeCode }>, selected: boolean): { containerTypeCode: ContainerTypeCode; containers: number; selected: boolean } | null {
  if (containers.length === 0) return null;
  const counts = new Map<ContainerTypeCode, number>();
  for (const c of containers) counts.set(c.typeCode, (counts.get(c.typeCode) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || CONTAINER_TYPE_CODES.indexOf(b[0]) - CONTAINER_TYPE_CODES.indexOf(a[0]))[0];
  return { containerTypeCode: best[0], containers: containers.length, selected };
}

/** "2 x 40HQ + 1 x 20STD", for the places that show a plan in one line. */
export function planMixWords(containers: ReadonlyArray<{ typeCode: ContainerTypeCode }>): string {
  const counts = new Map<ContainerTypeCode, number>();
  for (const c of containers) counts.set(c.typeCode, (counts.get(c.typeCode) ?? 0) + 1);
  return CONTAINER_TYPE_CODES.filter((t) => counts.has(t)).map((t) => `${counts.get(t)} × ${t}`).join(' + ');
}

const isMode = (v: unknown): v is StuffingMode => v === 'Rolling' || v === 'Forklifting';

/** Reads a saved version-2 record; anything that does not read back whole is dropped (the plan then shows as a legacy plan). */
export function parseContainerPlanRecord(raw: unknown): ContainerPlanRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== CONTAINER_PLAN_VERSION || (r.state !== 'PRELIMINARY' && r.state !== 'FINAL')) return null;
  const arr = r.arrangement as Record<string, unknown> | undefined;
  if (!arr || !Array.isArray(arr.containers) || !isMode(arr.stuffing)) return null;
  return r as unknown as ContainerPlanRecord;
}
