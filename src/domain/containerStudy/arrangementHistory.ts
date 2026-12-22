import type { Arrangement } from './containerStudyTypes';

/**
 * R13-8B: the working copy of an arrangement with Undo and Reset to calculated (pure).
 *
 * `calculated` is the plan the system proposed (with the positions the certified engine gave each unit), `baseline` is what is saved
 * on the quotation (or the calculated plan when nothing is saved), `present` is what the engineer sees. Every accepted move pushes
 * the arrangement it replaced onto `past`; Undo takes one back; Reset to calculated is itself a step that Undo can take back.
 */

export interface ArrangeSession {
  calculated: Arrangement;
  baseline: Arrangement;
  past: readonly Arrangement[];
  present: Arrangement;
}

const MAX_STEPS = 100;

/** A canonical text of an arrangement: containers in order, units by id (the order inside a container does not matter). */
export function arrangementKey(a: Arrangement): string {
  return JSON.stringify({
    s: a.stuffing,
    c: a.containers.map((c) => ({
      t: c.typeCode,
      u: [...c.units]
        .sort((x, y) => x.unitId.localeCompare(y.unitId))
        .map((u) => [u.unitId, u.layer, u.onUnitId ?? null, u.xMm ?? null, u.yMm ?? null, u.rotated === true]),
    })),
  });
}

export const sameArrangement = (a: Arrangement, b: Arrangement): boolean => arrangementKey(a) === arrangementKey(b);

/** Starts editing: from the saved arrangement when there is one (it is never replaced by the calculated plan), else from the calculated plan. */
export function startSession(calculated: Arrangement, saved: Arrangement | null): ArrangeSession {
  const present = saved ?? calculated;
  return { calculated, baseline: present, past: [], present };
}

export function applyMove(s: ArrangeSession, next: Arrangement): ArrangeSession {
  if (sameArrangement(s.present, next)) return s;
  return { ...s, past: [...s.past, s.present].slice(-MAX_STEPS), present: next };
}

export const canUndo = (s: ArrangeSession): boolean => s.past.length > 0;

export function undo(s: ArrangeSession): ArrangeSession {
  if (s.past.length === 0) return s;
  return { ...s, past: s.past.slice(0, -1), present: s.past[s.past.length - 1] };
}

export function resetToCalculated(s: ArrangeSession): ArrangeSession {
  return applyMove(s, s.calculated);
}

/** True when what is on screen differs from what is saved (Save arrangement is offered). */
export const isChanged = (s: ArrangeSession): boolean => !sameArrangement(s.present, s.baseline);

/** True when what is on screen is the calculated plan as it was proposed. */
export const isCalculated = (s: ArrangeSession): boolean => sameArrangement(s.present, s.calculated);

/** After a save the saved arrangement is the new baseline. */
export function markSaved(s: ArrangeSession): ArrangeSession {
  return { ...s, baseline: s.present };
}
