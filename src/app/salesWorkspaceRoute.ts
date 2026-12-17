/**
 * The Sales page has two views (feedback item 29): Quotations (one list with where each quotation is now, which
 * opens a quotation for editing) and Customer requests (requests ready for Sales and custom cables back from
 * Costing). Dashboard is its own page and New Quotation its own route. Older links (?tab=technical_path,
 * ?tab=custom_cables, ?inquiry=<id> ...) keep opening the same place.
 */

export type SalesView = 'quotations' | 'requests';

export interface SalesWorkspaceRoute {
  view: SalesView;
  /** Quotations view: open this quotation for editing (the old register deep link). */
  editInquiryId: string | null;
  /** Quotations view: select this quotation in the list (the old Technical Office path deep link). */
  listInquiryId: string | null;
  /** The editor opens on its workflow tab. */
  editorWorkflowTab: boolean;
  /** Customer requests view: focus this request. */
  requestId: string | null;
  /** Customer requests view: start at the custom cables section (the old Custom Cables tab). */
  focusCustomCables: boolean;
}

const REQUEST_TABS = new Set(['requests', 'custom_cables']);
const WORKFLOW_TABS = new Set(['workflow', 'workflow_status']);

/** Where a Sales page address opens. `stateInquiryId` is an inquiry handed over in the router state. */
export function salesWorkspaceRoute(search: string, stateInquiryId?: string | null): SalesWorkspaceRoute {
  const p = new URLSearchParams(search);
  const tab = p.get('tab');
  const inquiry = p.get('inquiry') || stateInquiryId || null;
  const request = p.get('request');
  const base: SalesWorkspaceRoute = {
    view: 'requests',
    editInquiryId: null,
    listInquiryId: null,
    editorWorkflowTab: false,
    requestId: request,
    focusCustomCables: tab === 'custom_cables',
  };
  if (tab && REQUEST_TABS.has(tab)) return base;
  if (tab === 'technical_path') return { ...base, view: 'quotations', listInquiryId: p.get('inquiry') };
  if (tab === 'quotations' || (tab && WORKFLOW_TABS.has(tab))) {
    return { ...base, view: 'quotations', editInquiryId: inquiry, editorWorkflowTab: Boolean(tab && WORKFLOW_TABS.has(tab)) };
  }
  // No tab: an inquiry link opens that quotation; a request link (or nothing) opens Customer requests.
  if (inquiry && !request) return { ...base, view: 'quotations', editInquiryId: inquiry };
  return base;
}

/** The address of a view, as its tab and the sidebar link use it. */
export function salesViewSearch(view: SalesView): string {
  return `?tab=${view}`;
}
