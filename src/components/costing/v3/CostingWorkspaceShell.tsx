import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Inbox } from 'lucide-react';
import { COSTING_BOX_HREF,
  COSTING_PAGE_TITLES,
  COSTING_TAB_EVENT,
  CostingTabNavigation,
  CostingV3Page,
  costingBreadcrumb,
  costingSectionTabsFor,
  isCostingV3Page,
  parseCostingTabEvent,
  resolveCostingPage,
} from './costingV3Nav';
import { useCostingWorkspaceData } from './useCostingWorkspaceData';
import { PanelIntent } from './panels/types';
import { CostingPageTitle } from './CostingUiPrimitives';
import { DashboardPanel } from './panels/DashboardPanel';
import { RawMaterialsPanel } from './panels/RawMaterialsPanel';
import { RawMaterialPricesPanel } from './panels/RawMaterialPricesPanel';
import { BomPanel } from './panels/BomPanel';
import { CurrenciesPanel } from './panels/CurrenciesPanel';
import { ExchangeRatesPanel } from './panels/ExchangeRatesPanel';
import { MetalClassificationPanel } from './panels/MetalClassificationPanel';
import { MetalCostComponentsPanel } from './panels/MetalCostComponentsPanel';
import { MarketMetalPricingPanel } from './panels/MarketMetalPricingPanel';
import { BulkImportPanel } from './panels/BulkImportPanel';
import { ValidationPanel } from './panels/ValidationPanel';
import { ReadinessWorkbenchPanel } from './panels/ReadinessWorkbenchPanel';
import { ProductionReadinessPanel } from './panels/ProductionReadinessPanel';
import { PricingRulesPanel } from './panels/PricingRulesPanel';
import { CostSheetParametersPanel } from './panels/CostSheetParametersPanel';

type Props = {
  token: string | null;
};

/** Global audit trail, filtered on the costing entity when one is given. */
function auditPath(intent?: PanelIntent): string {
  const q = intent?.auditEntity ? `&q=${encodeURIComponent(intent.auditEntity)}` : '';
  return `/internal/audit?entity=Costing${q}`;
}

/**
 * Costing workspace (rc6): 6 sections in the sidebar, consolidated pages open as tabs inside their section.
 * The app top bar (with the Notification Center) sits above this shell like on every other module.
 */
export const CostingWorkspaceShell: React.FC<Props> = ({ token }) => {
  const navigate = useNavigate();
  const [page, setPage] = useState<CostingV3Page>('dashboard');
  const [intent, setIntent] = useState<PanelIntent | undefined>();
  const { data, loading, error, refresh, setError } = useCostingWorkspaceData(token);

  const go = (requested: CostingV3Page, nextIntent?: PanelIntent) => {
    if (requested === 'audit') {
      navigate(auditPath(nextIntent));
      return;
    }
    const next = resolveCostingPage(requested);
    setPage(next);
    setIntent(nextIntent);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState({}, '', url.toString());
    window.dispatchEvent(
      new CustomEvent<CostingTabNavigation>(COSTING_TAB_EVENT, { detail: { page: next, intent: nextIntent } })
    );
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'bom_bulk') {
      setPage('bulk_import');
      setIntent({ bulkKind: 'boms' });
      const url = new URL(window.location.href);
      url.searchParams.set('tab', 'bulk_import');
      window.history.replaceState({}, '', url.toString());
      return;
    }
    if (tab === 'audit') {
      navigate(auditPath());
      return;
    }
    if (isCostingV3Page(tab)) setPage(resolveCostingPage(tab));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onTab = (event: Event) => {
      const nav = parseCostingTabEvent((event as CustomEvent).detail);
      if (!nav) return;
      if (nav.page === 'audit') {
        navigate(auditPath(nav.intent));
        return;
      }
      setPage(resolveCostingPage(nav.page));
      if (nav.intent) setIntent(nav.intent);
    };
    window.addEventListener(COSTING_TAB_EVENT, onTab as EventListener);
    return () => window.removeEventListener(COSTING_TAB_EVENT, onTab as EventListener);
  }, [navigate]);

  const panelProps = {
    token,
    data,
    loading,
    refresh,
    setError,
    onNavigate: go,
    intent,
    onIntentConsumed: () => setIntent(undefined),
  };
  const section = costingSectionTabsFor(page);

  return (
    <div className="min-h-full bg-brand-surface flex flex-col" dir="ltr" data-testid="costing-workspace">
      <header className="bg-white border-b border-line px-4 lg:px-7 pt-4 shrink-0">
        <div className="flex flex-wrap items-end justify-between gap-3 pb-3">
          <div className="min-w-0">
            <span className="block text-[12px] text-muted">{costingBreadcrumb(page)}</span>
            <h1 className="eq-h1 mt-1 truncate">{section ? COSTING_PAGE_TITLES[section.tabs[0].page] : COSTING_PAGE_TITLES[page]}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="eq-btn2" onClick={() => navigate(COSTING_BOX_HREF)}>
            <Inbox className="h-4 w-4" aria-hidden /> Costing box
          </button>
          <button type="button" className="eq-btn2" onClick={() => navigate(auditPath())}>
            <ExternalLink className="h-4 w-4" aria-hidden /> Costing audit trail
          </button>
          </div>
        </div>
        {section && (
          <div role="tablist" aria-label={`${COSTING_PAGE_TITLES[section.tabs[0].page]} sections`} className="eq-tabs flex flex-wrap -mb-px">
            {section.tabs.map((t) => (
              <button
                key={t.page}
                type="button"
                role="tab"
                aria-selected={page === t.page}
                onClick={() => go(t.page)}
                className="border-b-[3px]"
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <div className="flex-1 p-4 lg:px-7 lg:py-6">
        {error && <div className="mb-4 border border-accent-500 bg-accent-50 px-3 py-2 text-[14px] text-accent-700">{error}</div>}
        <CostingPageTitle.Provider value={section ? COSTING_PAGE_TITLES[section.tabs[0].page] : COSTING_PAGE_TITLES[page]}>
        {page === 'dashboard' && <DashboardPanel {...panelProps} />}
        {page === 'readiness' && <ReadinessWorkbenchPanel {...panelProps} />}
        {page === 'production_readiness' && <ProductionReadinessPanel {...panelProps} />}
        {page === 'validation' && <ValidationPanel {...panelProps} />}
        {page === 'raw_materials' && <RawMaterialsPanel {...panelProps} />}
        {page === 'raw_material_prices' && <RawMaterialPricesPanel {...panelProps} />}
        {page === 'metal_classification' && <MetalClassificationPanel {...panelProps} />}
        {page === 'market_metal_pricing' && <MarketMetalPricingPanel {...panelProps} />}
        {page === 'metal_cost_components' && <MetalCostComponentsPanel {...panelProps} />}
        {page === 'currencies' && <CurrenciesPanel {...panelProps} />}
        {page === 'exchange_rates' && <ExchangeRatesPanel {...panelProps} />}
        {page === 'bom' && <BomPanel {...panelProps} />}
        {page === 'bulk_import' && <BulkImportPanel {...panelProps} />}
        {page === 'pricing_rules' && <PricingRulesPanel {...panelProps} />}
        {page === 'costsheet_parameters' && <CostSheetParametersPanel {...panelProps} />}
        </CostingPageTitle.Provider>
      </div>
    </div>
  );
};
