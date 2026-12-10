/**
 * Technical Office modules that are hidden from Technical Office users for now (decision D4).
 * The components and their code stay in the codebase; only the entry points are hidden.
 * System administrators keep access so the module remains reachable and testable.
 */

export const HIDDEN_TECHNICAL_OFFICE_TABS: readonly string[] = ['params'];

/** Sidebar entries (internal portal tabs) that lead to the Cable Builder / Parameters screens. */
export const HIDDEN_TECHNICAL_OFFICE_NAV: readonly string[] = ['cable_configurator'];

const TECHNICAL_OFFICE_ROLES = ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER'];

function normalized(roles: readonly string[]): string[] {
  return roles.map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')).filter(Boolean);
}

/** True when the user works in the Technical Office (supervisor or engineer) and is not a system administrator. */
export function isCableBuilderHiddenFor(roles: readonly string[]): boolean {
  const codes = normalized(roles);
  if (codes.includes('SYSTEM_ADMINISTRATOR')) return false;
  return codes.some((code) => TECHNICAL_OFFICE_ROLES.includes(code));
}

export function isTechnicalOfficeTabHidden(tab: string, roles: readonly string[]): boolean {
  return HIDDEN_TECHNICAL_OFFICE_TABS.includes(tab) && isCableBuilderHiddenFor(roles);
}

export function isInternalNavItemHidden(tab: string, roles: readonly string[]): boolean {
  return HIDDEN_TECHNICAL_OFFICE_NAV.includes(tab) && isCableBuilderHiddenFor(roles);
}
