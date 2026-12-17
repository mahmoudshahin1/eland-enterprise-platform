/**
 * Which tabs the Technical Office page shows, and which one opens (pure).
 *
 * - The Technical Office manager sees only three: Dashboard (the office follow-up page), Assign (Sales
 *   quotations and VIP requests on one screen) and the Live dashboard, and lands on the Live dashboard
 *   (feedback items 18, 19, 34).
 * - Design Workbench is gone (items 24, 33): `?tab=design` (old links, My Work's "open design") goes to
 *   the VIP Custom Cables build page instead.
 * - Engineers keep My Work and the Quotation box, and open their VIP Custom Cables workspace from a tab;
 *   administrators and team supervisors keep the rest.
 */

export type TechnicalOfficeTabId = 'dashboard' | 'queue' | 'overview' | 'my-work' | 'quotations' | 'quotations-live' | 'vip-cables';

/** VIP Custom Cables (item 20): the list grouped by inquiry, and one build page per inquiry. */
export const VIP_CABLES_PATH = '/internal/technical-office/vip-cables';

/** The build page of one group: an inquiry id, or `request:<id>` (the page finds the request's inquiry). */
export function vipCableBuildPath(groupKey: string): string {
  return `${VIP_CABLES_PATH}/${encodeURIComponent(groupKey)}`;
}

/** The build page that holds one VIP custom cable request. */
export function vipRequestBuildPath(requestId: string): string {
  return vipCableBuildPath(`request:${requestId}`);
}

/** Tabs that open a page of their own instead of a section of the Technical Office page. */
const TAB_PAGES: Partial<Record<TechnicalOfficeTabId, string>> = { 'vip-cables': VIP_CABLES_PATH };

export function technicalOfficeTabPage(id: TechnicalOfficeTabId): string | null {
  return TAB_PAGES[id] ?? null;
}

/**
 * Where `?tab=` sends the reader when it names a page, not a section: the retired Design Workbench
 * (`?tab=design[&request=<id>]`) and VIP Custom Cables. Null: stay on the Technical Office page.
 */
export function technicalOfficeTabRedirect(rawTab: string, requestId: string | null): string | null {
  if (rawTab === 'design') return requestId ? vipRequestBuildPath(requestId) : VIP_CABLES_PATH;
  if (rawTab === 'vip-cables') return VIP_CABLES_PATH;
  return null;
}

export interface TechnicalOfficeViewer {
  /** A plain engineer (no manager / admin role, not a team supervisor). */
  engineerOnly: boolean;
  /** Holds TECHNICAL_OFFICE_MANAGER and is not a system administrator. */
  manager: boolean;
  systemAdmin: boolean;
  /** Department head (or admin): may open Manager View. */
  canSeeManagerView: boolean;
  /** Any Technical Office role (or admin): the quotation box. */
  canSeeQuotationBox: boolean;
  /** Technical Office manager (or admin): the live dashboard. */
  canSeeLiveDashboard: boolean;
}

export interface TechnicalOfficeTab {
  id: TechnicalOfficeTabId;
  label: string;
}

/** The tab bar, in order. */
export function technicalOfficeTabs(v: TechnicalOfficeViewer): TechnicalOfficeTab[] {
  if (v.manager) {
    return [
      { id: 'dashboard', label: 'Dashboard' },
      ...(v.canSeeQuotationBox ? [{ id: 'quotations' as const, label: 'Assign' }] : []),
      ...(v.canSeeLiveDashboard ? [{ id: 'quotations-live' as const, label: 'Live dashboard' }] : []),
    ];
  }
  return [
    ...(!v.engineerOnly ? [{ id: 'dashboard' as const, label: 'Dashboard' }] : []),
    // The office's VIP custom cable requests with assign (item 20: formerly the Dispatch Queue).
    ...(!v.engineerOnly ? [{ id: 'queue' as const, label: 'VIP Custom Cables' }] : []),
    ...(v.canSeeManagerView ? [{ id: 'overview' as const, label: 'Manager View' }] : []),
    { id: 'my-work', label: 'My Work' },
    ...(v.canSeeQuotationBox ? [{ id: 'quotations' as const, label: v.canSeeLiveDashboard ? 'Assign' : 'Quotation box' }] : []),
    ...(v.canSeeLiveDashboard ? [{ id: 'quotations-live' as const, label: 'Live dashboard' }] : []),
    // The engineer's own VIP cables to build (item 33; the Design Workbench tab was removed).
    ...(v.engineerOnly ? [{ id: 'vip-cables' as const, label: 'VIP Custom Cables' }] : []),
  ];
}

/** True when the tab's content may be shown to this viewer (a tab that is not in the bar may still open by link). */
export function canOpenTechnicalOfficeTab(id: TechnicalOfficeTabId, v: TechnicalOfficeViewer): boolean {
  return technicalOfficeTabs(v).some((t) => t.id === id);
}

/** The tab that opens for `?tab=<rawTab>` (empty when none was asked for). */
export function initialTechnicalOfficeTab(rawTab: string, v: TechnicalOfficeViewer): TechnicalOfficeTabId {
  const tab = rawTab === 'my_work' ? 'my-work' : rawTab === 'custom_cables' ? 'queue' : rawTab;
  // A tab that is a page of its own never opens as a section.
  const visible = technicalOfficeTabs(v).map((t) => t.id).filter((id) => !technicalOfficeTabPage(id));
  if (visible.includes(tab as TechnicalOfficeTabId)) return tab as TechnicalOfficeTabId;
  // Nothing (or a tab this viewer does not have) asked for: each role opens on its own screen.
  if (v.manager) {
    // Old links to the manager's retired tabs (Dispatch Queue, My Work, Manager View) open Assign.
    if (tab && visible.includes('quotations')) return 'quotations';
    return visible.includes('quotations-live') ? 'quotations-live' : visible[0];
  }
  if (!tab && !v.systemAdmin && v.canSeeQuotationBox) return 'quotations';
  if (v.engineerOnly) return 'my-work';
  return 'dashboard';
}
