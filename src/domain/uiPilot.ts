/**
 * R13-2 (D9): the UI_PILOT_R13 look is on by default for every internal user, on three pilot screens only
 * (rendering, never permissions or data scope). The admin-wide switch is a kill switch: off there means off for
 * everyone, with no exception. When it is on (its default), each user's own switch decides for themselves, on
 * by default — the per-user switch only ever turns the pilot off for that one user, never back on past the
 * admin's kill switch.
 */
export type UiPilotAccent = 'energya' | 'candidate';

export function resolveUiPilotR13Enabled(adminDefault: boolean, ownOverride: boolean | null | undefined): boolean {
  if (!adminDefault) return false;
  return ownOverride ?? true;
}
