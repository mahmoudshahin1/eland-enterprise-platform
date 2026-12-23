/**
 * The Sales page has two views (feedback item 29): Quotations (one list with where each quotation is now, which
 * opens a quotation) and Customer requests (requests ready for Sales and custom cables back from Costing).
 * Dashboard is its own page and New Quotation its own route. Older links (?tab=technical_path, ?tab=custom_cables,
 * ?inquiry=<id> ...) keep opening the same place.
 *
 * R2: a quotation link (?inquiry=<id>, and the old ?tab=technical_path&inquiry=<id>) opens that quotation's page;
 * ?tab=quotations&selected=<id> is the list with that quotation marked (Back to quotations).
 */

export type SalesView = 'quotations' | 'requests';

export interface SalesWorkspaceRoute {
  view: SalesView;
  /** Quotations view: open this quotation for editing (the old register deep link). */
  editInquiryId: string | null;
  /** Quotations view: mark this quotation in the list (?selected=, where Back to quotations returns). */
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
  const selected = p.get('selected');
  if (tab === 'technical_path' || tab === 'quotations' || (tab && WORKFLOW_TABS.has(tab))) {
    return {
      ...base,
      view: 'quotations',
      editInquiryId: inquiry,
      listInquiryId: inquiry ? null : selected,
      editorWorkflowTab: Boolean(tab && WORKFLOW_TABS.has(tab)),
    };
  }
  // No tab: an inquiry link opens that quotation; a request link (or nothing) opens Customer requests.
  if (inquiry && !request) return { ...base, view: 'quotations', editInquiryId: inquiry };
  return base;
}

/** The address of one quotation on the Sales page. */
export function salesQuotationSearch(inquiryId: string): string {
  return `?inquiry=${encodeURIComponent(inquiryId)}`;
}

/** The parameters of the Quotations list's filters in its address (B1; written by the list itself). */
export const SALES_LIST_FILTER_PARAMS = [
  'status',
  'whereNow',
  'region',
  'scope',
  'customer',
  'dateFrom',
  'dateTo',
  'sentFrom',
  'owner',
  'type',
  'attachments',
  'approval',
  'state',
  'q',
  'pageSize',
  'page',
] as const;

/**
 * The Quotations list with one quotation marked (where Back to quotations returns). `listSearch`: the list's last
 * address, whose filters are kept (B1), so Back to quotations reopens the list as it was filtered.
 */
export function salesListSearch(selectedInquiryId: string | null, listSearch?: string | null): string {
  const p = new URLSearchParams();
  p.set('tab', 'quotations');
  if (selectedInquiryId) p.set('selected', selectedInquiryId);
  const from = new URLSearchParams(listSearch ?? '');
  for (const key of SALES_LIST_FILTER_PARAMS) {
    const v = from.get(key);
    if (v) p.set(key, v);
  }
  return `?${p.toString()}`;
}

/** The address of a view, as its tab and the sidebar link use it. */
export function salesViewSearch(view: SalesView): string {
  return `?tab=${view}`;
}

/**
 * A quotation handed over in the router state (CRM, notifications, Technical Office dashboards open it with
 * navigate(path, { state: { inquiryId } })) is written into the address, so it survives the quotation page's own
 * address changes (its section) and a reload. Returns the address to replace the current one with, or null when
 * the address already names the quotation or the state does not open one.
 */
export function salesStateInquirySearch(search: string, stateInquiryId: string | null | undefined): string | null {
  if (!stateInquiryId) return null;
  const p = new URLSearchParams(search);
  if (p.get('inquiry')) return null;
  if (salesWorkspaceRoute(search, stateInquiryId).editInquiryId !== stateInquiryId) return null;
  p.delete('selected');
  p.set('inquiry', stateInquiryId);
  return `?${p.toString()}`;
}
