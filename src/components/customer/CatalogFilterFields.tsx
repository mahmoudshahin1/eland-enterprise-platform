import React from 'react';
import { ChevronDown } from 'lucide-react';
import {
  catalogCategoryDropdownOptions,
  CUSTOMER_CATALOG_CATEGORY_META,
  type CustomerCatalogCategory,
} from '../../domain/customerCableCatalog';
import type { CustomerCatalogFacets } from '../../services/customerCableCatalogApiService';
import { Input, Select } from '../ui';

export const EMPTY_FILTERS = {
  voltageClass: '',
  voltage: '',
  conductor: '',
  conductorSize: '',
  cores: '',
  insulation: '',
  screen: '',
  armour: '',
  sheath: '',
  standard: '',
  sheathColour: '',
  coreColour: '',
  diameter: '',
  weight: '',
  specialAdditives: '',
};

export type CatalogFilters = typeof EMPTY_FILTERS;

type FilterKey = keyof CatalogFilters;
type FacetKey = keyof CustomerCatalogFacets & FilterKey;

const VOLTAGE_CLASS_LABEL: Record<string, string> = {
  LV: 'LV — Low Voltage',
  MV: 'MV — Medium Voltage',
  HV: 'HV — High Voltage',
};

const MAIN_FIELDS: Array<[FacetKey, string, string]> = [
  ['voltageClass', 'Voltage Class', 'Select voltage class'],
  ['voltage', 'Voltage', 'Select voltage'],
  ['conductor', 'Conductor Material', 'Select conductor'],
  ['conductorSize', 'Conductor Size', 'Select size'],
  ['cores', 'Number of Cores', 'Select cores'],
];

const MORE_FIELDS: Array<[FacetKey, string, string]> = [
  ['insulation', 'Insulation', 'Select insulation'],
  ['screen', 'Screen', 'Select screen'],
  ['armour', 'Armour', 'Select armour'],
  ['sheath', 'Sheath', 'Select sheath'],
  ['standard', 'Standard', 'Select standard'],
  ['sheathColour', 'Sheath colour', 'Select sheath colour'],
  ['coreColour', 'Core colour', 'Select core colour'],
];

const EXACT_FIELDS: Array<[FilterKey, string, string]> = [
  ['diameter', 'Diameter (mm)', 'Exact diameter'],
  ['weight', 'Weight (kg/km)', 'Exact weight'],
];

/** How many filters of the "More filters" fold are set, so a hidden filter is never forgotten. */
export const moreFiltersSet = (filters: CatalogFilters): number =>
  [...MORE_FIELDS, ...EXACT_FIELDS].filter(([key]) => filters[key]).length;

/**
 * The catalogue's filters: five in front, the others under "More filters". The same fields stand in a row above the
 * table and, on a narrow screen, one under the other in a side panel, where the category is a list too.
 */
export function CatalogFilterFields({
  filters,
  onFilter,
  facets,
  moreOpen,
  onToggleMore,
  stacked = false,
  category,
  onCategory,
}: {
  filters: CatalogFilters;
  onFilter: (key: FilterKey, value: string) => void;
  facets: CustomerCatalogFacets | null;
  moreOpen: boolean;
  onToggleMore: () => void;
  stacked?: boolean;
  category: string | null;
  onCategory: (category: string) => void;
}) {
  // Above the table the filters are a row of pills, each named by itself; in the side panel they keep their labels.
  const grid = stacked ? 'grid gap-3' : 'flex flex-wrap items-center gap-2';
  const labelClass = stacked ? 'eq-label min-w-0' : 'min-w-0';
  const labelText = stacked ? '' : 'sr-only';
  const hidden = moreFiltersSet(filters);
  const facetField = ([key, label, placeholder]: [FacetKey, string, string]) => (
    <label key={key} className={labelClass}>
      <span className={labelText}>{label}</span>
      <Select className={stacked ? '' : '!w-auto !rounded-full'} value={filters[key]} onChange={(e) => onFilter(key, e.target.value)}>
        <option value="">{stacked ? placeholder : label}</option>
        {((facets?.[key] as string[] | undefined) || []).map((value) => (
          <option key={value} value={value}>
            {key === 'voltageClass' ? VOLTAGE_CLASS_LABEL[value] || value : value}
          </option>
        ))}
      </Select>
    </label>
  );
  return (
    <div className="space-y-3">
      <div className={grid}>
        {stacked ? (
          <label className="eq-label min-w-0">
            Product Category
            <Select value={category || ''} onChange={(e) => onCategory(e.target.value)}>
              <option value="">All categories</option>
              {catalogCategoryDropdownOptions(category as CustomerCatalogCategory | null).map((id) => (
                <option key={id} value={id}>
                  {CUSTOMER_CATALOG_CATEGORY_META[id as CustomerCatalogCategory]?.title || id}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {MAIN_FIELDS.map(facetField)}
      </div>
      <button type="button" aria-expanded={moreOpen} onClick={onToggleMore} className="eq-link inline-flex items-center gap-1.5 text-[13px]">
        More filters{hidden > 0 ? ` (${hidden})` : ''}
        <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {moreOpen ? (
        <div className={grid}>
          {MORE_FIELDS.map(facetField)}
          {EXACT_FIELDS.map(([key, label, placeholder]) => (
            <label key={key} className={labelClass}>
              <span className={labelText}>{label}</span>
              <Input className={stacked ? '' : '!w-44 !rounded-full'} value={filters[key]} onChange={(e) => onFilter(key, e.target.value)} placeholder={placeholder} />
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}
