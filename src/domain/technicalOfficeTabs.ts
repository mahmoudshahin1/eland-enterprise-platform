/**
 * Which tabs the Technical Office page shows, and which one opens (pure).
 *
 * - The Technical Office manager sees only three: Dashboard, Assign (the quotation box, where he assigns)
 *   and the Live dashboard, and lands on the Live dashboard (feedback items 18, 19).
 * - Design Workbench is no longer a tab for anyone (item 24); `?tab=design` still opens it, so the
 *   VIP Custom Cables page and old links reach it.
 * - Engineers keep My Work and the Quotation box; administrators and team supervisors keep the rest.
 */

export type TechnicalOfficeTabId = 'dashboard' | 'queue' | 'overview' | 'my-work' | 'design' | 'quotations' | 'quotations-live';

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
    ...(!v.engineerOnly ? [{ id: 'queue' as const, label: 'Dispatch Queue' }] : []),
    ...(v.canSeeManagerView ? [{ id: 'overview' as const, label: 'Manager View' }] : []),
    { id: 'my-work', label: 'My Work' },
    ...(v.canSeeQuotationBox ? [{ id: 'quotations' as const, label: v.canSeeLiveDashboard ? 'Assign' : 'Quotation box' }] : []),
    ...(v.canSeeLiveDashboard ? [{ id: 'quotations-live' as const, label: 'Live dashboard' }] : []),
  ];
}

/** True when the tab's content may be shown to this viewer (a tab that is not in the bar may still open by link). */
export function canOpenTechnicalOfficeTab(id: TechnicalOfficeTabId, v: TechnicalOfficeViewer): boolean {
  if (id === 'design') return true;
  return technicalOfficeTabs(v).some((t) => t.id === id);
}

/** The tab that opens for `?tab=<rawTab>` (empty when none was asked for). */
export function initialTechnicalOfficeTab(rawTab: string, v: TechnicalOfficeViewer): TechnicalOfficeTabId {
  const tab = rawTab === 'my_work' ? 'my-work' : rawTab === 'custom_cables' ? 'queue' : rawTab;
  if (tab === 'design') return 'design';
  const visible = technicalOfficeTabs(v).map((t) => t.id);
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
