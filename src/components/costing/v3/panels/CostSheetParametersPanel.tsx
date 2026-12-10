import React, { useEffect, useState } from 'react';
import { CostingBtn, CostingCard, CostingPageHeader } from '../CostingUiPrimitives';
import { CostingPanelProps } from './types';
import { listCostSheetCurrencies } from '../../../../services/costSheetParametersApiService';
import { RawMaterialParametersTab } from '../../costsheet/parameters/RawMaterialParametersTab';
import { ScrapRulesTab } from '../../costsheet/parameters/ScrapRulesTab';
import { DrumPricesTab, IncotermInsuranceTab, VolumeTiersTab } from '../../costsheet/parameters/SimpleParameterTabs';
import { EstimateSettingsTab } from '../../costsheet/parameters/EstimateSettingsTab';

type Tab = 'raw_material' | 'scrap' | 'tiers' | 'settings' | 'drums' | 'incoterm' | 'fx';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'raw_material', label: 'Raw-material cost parameters' },
  { id: 'scrap', label: 'Scrap rules and parts' },
  { id: 'tiers', label: 'Volume tiers' },
  { id: 'settings', label: 'Estimate settings' },
  { id: 'drums', label: 'Drum prices' },
  { id: 'incoterm', label: 'Incoterm insurance' },
  { id: 'fx', label: 'Exchange rates' },
];

/** Costing Configuration of the CostSheet estimate: the parameter tables the costing engine reads. */
export const CostSheetParametersPanel: React.FC<CostingPanelProps> = ({ token, onNavigate }) => {
  const [tab, setTab] = useState<Tab>('raw_material');
  const [currencies, setCurrencies] = useState<string[]>([]);

  useEffect(() => {
    if (!token) return;
    listCostSheetCurrencies(token)
      .then(setCurrencies)
      .catch(() => setCurrencies(['USD', 'EUR', 'GBP', 'LE']));
  }, [token]);

  return (
    <>
      <CostingPageHeader title="CostSheet Parameters" breadcrumb="Costing > CostSheet Parameters" />
      <div role="tablist" aria-label="CostSheet parameter tables" className="mb-4 flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px h-9 border-b-2 px-3 text-[13px] font-semibold ${
              tab === t.id ? 'border-accent-500 text-brand-500 font-bold' : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <CostingCard>
        {tab === 'raw_material' && <RawMaterialParametersTab token={token} currencies={currencies} />}
        {tab === 'scrap' && <ScrapRulesTab token={token} />}
        {tab === 'tiers' && <VolumeTiersTab token={token} />}
        {tab === 'settings' && <EstimateSettingsTab token={token} />}
        {tab === 'drums' && <DrumPricesTab token={token} currencies={currencies} />}
        {tab === 'incoterm' && <IncotermInsuranceTab token={token} />}
        {tab === 'fx' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Exchange rates are versioned: a change closes the current rate and creates a new one. They are maintained on the Exchange Rates screen, which the CostSheet estimate reads directly.
            </p>
            <CostingBtn variant="primary" onClick={() => onNavigate('exchange_rates')}>
              Open Exchange Rates
            </CostingBtn>
          </div>
        )}
      </CostingCard>
    </>
  );
};
