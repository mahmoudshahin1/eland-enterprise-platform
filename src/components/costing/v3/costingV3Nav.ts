import {
  LayoutDashboard,
  Coins,
  ArrowLeftRight,
  Package,
  DollarSign,
  Layers3,
  Percent,
  Gem,
  Upload,
  ClipboardCheck,
  Settings,
  Component,
  Plus,
  FileSpreadsheet,
  FileText,
  Eye,
  CheckCircle,
  ShieldCheck,
  BadgeCheck,
  SlidersHorizontal,
  Inbox,
  LucideIcon,
} from 'lucide-react';
import { PanelIntent } from './panels/types';

export type CostingV3Page =
  | 'dashboard'
  | 'readiness'
  | 'production_readiness'
  | 'currencies'
  | 'exchange_rates'
  | 'raw_materials'
  | 'raw_material_prices'
  | 'bom'
  | 'scrap_rules'
  | 'metal_classification'
  | 'metal_cost_components'
  | 'market_metal_pricing'
  | 'bulk_import'
  | 'validation'
  | 'audit'
  | 'pricing_rules'
  | 'costsheet_parameters';

export type CostingNavItem = {
  /** Unique key for sidebar highlighting when multiple items share the same page. */
  navKey: string;
  id: CostingV3Page;
  label: string;
  icon: LucideIcon;
  intent?: PanelIntent;
  /** Opens another view of the app instead of a costing page (e.g. the Costing box). */
  href?: string;
  /** Shown only to users who work the Costing box (Costing users and administrators). */
  requiresQuotationBox?: boolean;
};

export type CostingNavGroup = {
  title: string;
  items: CostingNavItem[];
  defaultOpen?: boolean;
};

export type CostingTabNavigation = {
  page: CostingV3Page;
  intent?: PanelIntent;
};

/** Route of the Costing box (the quotations waiting for Costing); see CostingHub. */
export const COSTING_BOX_HREF = '/internal/costing?tab=quotation_box';
export const COSTING_BOX_NAV_KEY = 'costing_box';

/**
 * rc6 consolidated Costing navigation: 18 sidebar entries became 6 clean sections.
 * The first section, Work, opens the Costing box. The Audit Trail is reached from the
 * main menu under this navigation (it used to be listed twice).
 * Pages that used to have their own entry now open as tabs inside their section
 * (see COSTING_SECTION_TABS), so every existing deep link (?tab=<page>) keeps working.
 */
export const COSTING_NAV_GROUPS: CostingNavGroup[] = [
  {
    title: 'WORK',
    defaultOpen: true,
    items: [
      {
        navKey: COSTING_BOX_NAV_KEY,
        id: 'dashboard',
        label: 'Costing box',
        icon: Inbox,
        href: COSTING_BOX_HREF,
        requiresQuotationBox: true,
      },
    ],
  },
  {
    title: 'OVERVIEW',
    defaultOpen: true,
    items: [{ navKey: 'overview', id: 'dashboard', label: 'Overview & Readiness', icon: LayoutDashboard }],
  },
  {
    title: 'RAW MATERIALS & METALS',
    defaultOpen: true,
    items: [
      { navKey: 'raw_materials', id: 'raw_materials', label: 'Raw Materials & Prices', icon: Package },
      { navKey: 'market_metals', id: 'market_metal_pricing', label: 'Market Metals (LME) & FX', icon: Gem },
    ],
  },
  {
    title: 'CABLE BOM',
    defaultOpen: true,
    items: [
      { navKey: 'bom_explorer', id: 'bom', label: 'BOM Explorer', icon: Layers3 },
      { navKey: 'bulk_import', id: 'bulk_import', label: 'Bulk Import', icon: FileSpreadsheet },
    ],
  },
  {
    title: 'COSTSHEET ESTIMATE',
    defaultOpen: true,
    items: [{ navKey: 'costsheet_parameters', id: 'costsheet_parameters', label: 'CostSheet Parameters', icon: SlidersHorizontal }],
  },
  {
    title: 'COMMERCIAL PRICING',
    defaultOpen: true,
    items: [{ navKey: 'pricing_rules', id: 'pricing_rules', label: 'Pricing Rules', icon: Percent }],
  },
];

export const COSTING_NAV: CostingNavItem[] = COSTING_NAV_GROUPS.flatMap((g) => g.items);

/** Tabs shown inside a consolidated section. The first page of each list is the section's landing page. */
export const COSTING_SECTION_TABS: Array<{ section: string; tabs: Array<{ page: CostingV3Page; label: string }> }> = [
  {
    section: 'overview',
    tabs: [
      { page: 'dashboard', label: 'Dashboard' },
      { page: 'readiness', label: 'Costing readiness' },
      { page: 'production_readiness', label: 'Production readiness' },
      { page: 'validation', label: 'Validation' },
    ],
  },
  {
    section: 'raw_materials',
    tabs: [
      { page: 'raw_materials', label: 'Raw material master' },
      { page: 'raw_material_prices', label: 'Raw material prices' },
      { page: 'metal_classification', label: 'Metal classification' },
    ],
  },
  {
    section: 'market_metals',
    tabs: [
      { page: 'market_metal_pricing', label: 'Market metals (LME)' },
      { page: 'metal_cost_components', label: 'Metal cost components' },
      { page: 'currencies', label: 'Currencies' },
      { page: 'exchange_rates', label: 'Exchange rates' },
    ],
  },
];

/** Section tab strip for a page, or null when the page is a section of its own. */
export function costingSectionTabsFor(page: CostingV3Page) {
  return COSTING_SECTION_TABS.find((s) => s.tabs.some((t) => t.page === page)) ?? null;
}

/** Sidebar entry that owns a page (a tab page highlights its section's entry). */
export function costingNavKeyFor(page: CostingV3Page): string | null {
  const section = costingSectionTabsFor(page);
  if (section) return section.section;
  return COSTING_NAV.find((item) => item.id === page && !item.href)?.navKey ?? null;
}

/** Pages retired in rc6 that now live elsewhere: Scrap Rules is a tab of CostSheet Parameters. */
export function resolveCostingPage(page: CostingV3Page): CostingV3Page {
  return page === 'scrap_rules' ? 'costsheet_parameters' : page;
}

export const COSTING_PAGE_TITLES: Record<CostingV3Page, string> = {
  dashboard: 'Overview & Readiness',
  readiness: 'Costing Readiness',
  production_readiness: 'Production Readiness',
  currencies: 'Currency Master',
  exchange_rates: 'Exchange Rates',
  raw_materials: 'Raw Material Master',
  raw_material_prices: 'Raw Material Prices',
  bom: 'BOM Explorer',
  scrap_rules: 'Scrap Rules',
  metal_classification: 'Metal Classification',
  metal_cost_components: 'Metal Cost Components',
  market_metal_pricing: 'Market Metal Pricing',
  bulk_import: 'Bulk Data Management',
  validation: 'Validation',
  audit: 'Audit Trail',
  pricing_rules: 'Pricing Rules',
  costsheet_parameters: 'CostSheet Parameters',
};

/** Every costing page id (also the tab pages that are no longer sidebar entries). */
export const COSTING_PAGES = Object.keys(COSTING_PAGE_TITLES) as CostingV3Page[];

export const COSTING_TAB_EVENT = 'energya-costing-tab';

export function isCostingV3Page(value: string | null): value is CostingV3Page {
  return Boolean(value && (COSTING_PAGES as string[]).includes(value));
}

export function costingBreadcrumb(page: CostingV3Page): string {
  return `Costing / ${COSTING_PAGE_TITLES[page]}`;
}

export function parseCostingTabEvent(detail: unknown): CostingTabNavigation | null {
  if (typeof detail === 'string' && isCostingV3Page(detail)) {
    return { page: detail };
  }
  if (detail && typeof detail === 'object' && 'page' in detail) {
    const page = (detail as CostingTabNavigation).page;
    if (isCostingV3Page(page)) {
      return { page, intent: (detail as CostingTabNavigation).intent };
    }
  }
  return null;
}
