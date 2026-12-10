/**
 * Landing target of `/internal/technical-office?tab=<tab>&request=<requestId>` (pure).
 * Notification deep links use it: `tab` selects the workbench tab, `request` names the request to focus.
 */

export const TECHNICAL_OFFICE_MAIN_TABS = [
  'my_work',
  'design',
  'release',
  'mapping',
  'bom',
  'tcr',
  'custom_cables',
  'catalog',
  'excel_sync',
  'params',
  'bom_materials',
  'kpi',
  'governance',
] as const;

export type TechnicalOfficeMainTab = (typeof TECHNICAL_OFFICE_MAIN_TABS)[number];

/** rc6: the 5 tabs of the Technical Office bar. */
export type TechnicalOfficeTab = 'my_work' | 'design' | 'release' | 'custom_cables' | 'governance';
export type TechnicalOfficeGovernanceTab = 'mapping' | 'bom' | 'kpi';

/**
 * Maps any (also pre-rc6) tab id onto the 5-tab bar: Engineering Mapping / BOM Governance / Ticket KPI live under
 * "Governance & KPIs"; retired tabs (catalog, raw-materials reference, Excel pre-import, parameters, TCR) land on
 * the All Requests Queue (their content moved to Master Data / Administration).
 */
export function technicalOfficeTabFor(tab: TechnicalOfficeMainTab | null | undefined): {
  tab: TechnicalOfficeTab;
  governance: TechnicalOfficeGovernanceTab | null;
} {
  switch (tab) {
    case 'my_work':
    case 'design':
    case 'release':
    case 'custom_cables':
      return { tab, governance: null };
    case 'governance':
      return { tab: 'governance', governance: null };
    case 'mapping':
    case 'bom':
    case 'kpi':
      return { tab: 'governance', governance: tab };
    default:
      return { tab: 'custom_cables', governance: null };
  }
}

export interface TechnicalOfficeLanding {
  /** Tab to select, or null to keep the current one. */
  tab: TechnicalOfficeMainTab | null;
  /** Request to scroll to and highlight, or null. */
  requestId: string | null;
}

const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;

function isMainTab(value: string): value is TechnicalOfficeMainTab {
  return (TECHNICAL_OFFICE_MAIN_TABS as readonly string[]).includes(value);
}

/** A `request` without a `tab` implies the Custom Cables tab; unknown tabs and malformed ids are ignored. */
export function resolveTechnicalOfficeLanding(tab: string | null | undefined, request: string | null | undefined): TechnicalOfficeLanding {
  const requestId = request && REQUEST_ID.test(request.trim()) ? request.trim() : null;
  const wanted = (tab || '').trim();
  if (wanted && isMainTab(wanted)) return { tab: wanted, requestId };
  return { tab: requestId && !wanted ? 'custom_cables' : null, requestId };
}

/**
 * A plain Technical Office engineer (no manager/administrator role, not a team supervisor) works only the cables
 * assigned to them. `orgMe` is the loaded org scope; before it loads the role codes alone decide.
 */
export function isTechnicalOfficeEngineerOnly(
  roleCodes: readonly string[],
  orgMe: { isSupervisor: boolean } | null | undefined
): boolean {
  const codes = roleCodes.map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')).filter(Boolean);
  if (codes.includes('TECHNICAL_OFFICE_MANAGER') || codes.includes('SYSTEM_ADMINISTRATOR')) return false;
  return codes.includes('TECHNICAL_OFFICE_ENGINEER') && orgMe?.isSupervisor !== true;
}
