/**
 * Which tabs the Technical Office page shows, and which one opens (pure).
 *
 * - The Technical Office manager's Dashboard (R3: cards, regions, engineers, per week or month) is the first part of
 *   his home page (/internal, R5); his Technical Office page is Incoming (every Sales quotation and VIP request that
 *   comes to the office, with Take, Assign, Delegate and Open), with a Home tab back to the home page. Old Dashboard
 *   links open the home page (technicalOfficeManagerHomeRedirect). The administrator keeps the Dashboard here as
 *   "Manager dashboard", beside his own tabs. The old Assign tab and Live dashboard links redirect (managerLegacyLink).
 * - Design Workbench is gone (items 24, 33): `?tab=design` (old links, My Work's "open design") goes to
 *   the VIP Custom Cables build page instead.
 * - Engineers keep My Work and the Quotation box, and open their VIP Custom Cables workspace from a tab;
 *   administrators and team supervisors keep the rest.
 * - R13-9: "Cable import" (the template, the upload and the approval queue) is a tab for every Technical Office user; the server decides
 *   who may upload and who may approve.
 * - R13-7A: "Packing data" shows the packing list (rules, spools and coils, pallet) and the drum and container safety
 *   data to every Technical Office user except the manager (who works on them in Master Data). An engineer cannot change
 *   them there: the server decides who may, the panels show no change button to a reader.
 */

export type TechnicalOfficeTabId = 'dashboard' | 'queue' | 'overview' | 'my-work' | 'quotations' | 'manager-dashboard' | 'incoming' | 'packing-data' | 'cable-import' | 'vip-cables' | 'home';

/** Every internal user's home page (R5). */
export const INTERNAL_HOME_PAGE = '/internal';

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
const TAB_PAGES: Partial<Record<TechnicalOfficeTabId, string>> = { 'vip-cables': VIP_CABLES_PATH, home: INTERNAL_HOME_PAGE };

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
  /** Technical Office manager (or admin): the manager's Dashboard and Incoming pages. */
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
      { id: 'home', label: 'Home' },
      { id: 'incoming', label: 'Incoming' },
      // R13-9: the manager approves or rejects the cable imports here.
      { id: 'cable-import', label: 'Cable import' },
    ];
  }
  return [
    ...(!v.engineerOnly ? [{ id: 'dashboard' as const, label: 'Dashboard' }] : []),
    // The office's VIP custom cable requests with assign (item 20: formerly the Dispatch Queue).
    ...(!v.engineerOnly ? [{ id: 'queue' as const, label: 'VIP assign' }] : []),
    ...(v.canSeeManagerView ? [{ id: 'overview' as const, label: 'Manager View' }] : []),
    { id: 'my-work', label: 'My Work' },
    // The manager's pages (an administrator) replace the shared box; everyone else keeps the box.
    ...(v.canSeeQuotationBox && !v.canSeeLiveDashboard ? [{ id: 'quotations' as const, label: 'Quotation box' }] : []),
    ...(v.canSeeLiveDashboard ? [{ id: 'incoming' as const, label: 'Incoming' }, { id: 'manager-dashboard' as const, label: 'Manager dashboard' }] : []),
    // R13-7A: the packing list and the drum and container safety data, to read.
    { id: 'packing-data' as const, label: 'Packing data' },
    // R13-9: download the import template, upload it, and see the approval queue (a manager decides; the server checks who).
    { id: 'cable-import' as const, label: 'Cable import' },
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
  // (Old `?tab=quotations` and `?tab=quotations-live` links of the manager redirect before this: managerLegacyLink.)
  // The manager's Technical Office page is Incoming: old links to his retired tabs (Dispatch Queue, My Work, Manager
  // View) open it. (Links to his Dashboard open the home page before this: technicalOfficeManagerHomeRedirect.)
  if (v.manager) return 'incoming';
  if (!tab && !v.systemAdmin && v.canSeeQuotationBox) return 'quotations';
  if (v.engineerOnly) return 'my-work';
  return 'dashboard';
}

/** The manager's old Dashboard links: no tab, the old office follow-up (`dashboard`), `manager-dashboard` or `home`. */
const MANAGER_HOME_TABS = new Set(['', 'dashboard', 'manager-dashboard', 'home']);

/**
 * R5: the Technical Office manager's Dashboard is on his home page. A link to it on the Technical Office page opens the
 * home page, keeping its follow-up page (`?follow=office|team:<REGION>|engineer:<id>`). Null: not such a link, or not
 * the manager (the administrator keeps the Dashboard on this page).
 */
export function technicalOfficeManagerHomeRedirect(search: string, v: Pick<TechnicalOfficeViewer, 'manager'>): string | null {
  if (!v.manager) return null;
  const p = new URLSearchParams(search);
  if (!MANAGER_HOME_TABS.has((p.get('tab') || '').trim()) || p.get('request')) return null;
  const follow = p.get('follow');
  return follow ? `${INTERNAL_HOME_PAGE}?${new URLSearchParams({ follow }).toString()}` : INTERNAL_HOME_PAGE;
}
