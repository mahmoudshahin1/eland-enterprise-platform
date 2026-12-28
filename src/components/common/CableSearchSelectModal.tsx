import React, { useEffect, useMemo, useState } from 'react';
import { ErpRequestItem, MasterCableCatalogItem } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { CableConfiguratorV2 } from '../cable-configurator/v2/components/CableConfiguratorV2';
import { CableRecordV2 } from '../cable-configurator/v2/types';
import type { TechnicalOfficeRequestDto } from '../../api/cableConfiguratorApi';
import { Plus } from 'lucide-react';
import { AdvancedCableSearchPanel } from './AdvancedCableSearchPanel';
import { CableFace } from '../ui/art3d/CableFace';
import { TdsViewerModal } from '../tds/TdsViewer';
import type { V2CableSearchHit } from '../../domain/v2AdvancedCableSearch';
import {
  catalogCategoryDropdownOptions,
  CUSTOMER_CATALOG_CATEGORY_META,
  formatCatalogCores,
  formatCatalogSize,
  type CustomerCatalogProduct,
} from '../../domain/customerCableCatalog';
import {
  fetchCustomerCableProductFacets,
  fetchCustomerCableProducts,
  type CustomerCatalogFacets,
} from '../../services/customerCableCatalogApiService';

/**
 * "Select cable for inquiry line" (rc7): the same table, filters and actions as the Product Catalog page
 * (Material No., description, voltage, conductor, size, cores, standard, TDS, View, Add) over the same API
 * (/api/v2/cables/products + facets). Standard Search first; Advanced Search finds existing Cable Master records;
 * Build via Parameters opens the new parameter page for this inquiry (customers) or the configurator (internal).
 */

const PAGE_SIZE = 25;

const EMPTY = { category: '', voltage: '', conductor: '', conductorSize: '', cores: '', standard: '', armour: '', customerCode: '' };
type Filters = typeof EMPTY;

interface CableSearchSelectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectItem: (item: Omit<ErpRequestItem, 'serial'>) => void;
  /** When set, "Build via Parameters" leaves the modal and opens the parameter page (customer portal). */
  onOpenConfigurator?: () => void;
  /** Inquiry host: a configured custom cable is sent to the Technical Office as a new line of this inquiry. */
  technicalOfficeInquiryId?: string;
  /** Company prefilled in the Technical Office request (the inquiry's customer). */
  technicalOfficeCompany?: string;
  onTechnicalOfficeRequestSent?: (request: TechnicalOfficeRequestDto) => void;
  title?: string;
  /**
   * rc8: tick several cables and add them to the inquiry in one go. When set, a checkbox column and an
   * "Add N selected" bar appear. Resolve the promise once the lines exist; the modal then closes.
   */
  onSelectMany?: (items: Array<Omit<ErpRequestItem, 'serial'>>) => Promise<void> | void;
  /** What the cables are added to, in the Add buttons ("Add 3 to this quotation"). Default: inquiry. */
  targetNoun?: string;
}

export const CableSearchSelectModal: React.FC<CableSearchSelectModalProps> = ({
  isOpen,
  onClose,
  onSelectItem,
  onOpenConfigurator,
  technicalOfficeInquiryId,
  technicalOfficeCompany,
  onTechnicalOfficeRequestSent,
  title = 'Search & Select Cable Master Code',
  onSelectMany,
  targetNoun = 'inquiry',
}) => {
  const { jwtToken, currentUser } = useAuth();
  // B2: the construction type (armour) filter is for internal users; the customer's view keeps its filters.
  const internal = currentUser?.userType !== 'customer';
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<CustomerCatalogProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState<CustomerCatalogFacets | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<CustomerCatalogProduct | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [tdsOpenFor, setTdsOpenFor] = useState<string | null>(null);
  const [showAdvancedSearch, setShowAdvancedSearch] = useState(false);
  const [showParameterBuilder, setShowParameterBuilder] = useState(false);
  const [picked, setPicked] = useState<Map<string, CustomerCatalogProduct>>(() => new Map());
  const [addingMany, setAddingMany] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(qInput.trim()), 220);
    return () => window.clearTimeout(t);
  }, [qInput]);

  useEffect(() => setPage(1), [q, filters]);

  useEffect(() => {
    if (!isOpen) {
      setShowAdvancedSearch(false);
      setShowParameterBuilder(false);
      setViewing(null);
      setPicked(new Map());
    }
  }, [isOpen]);

  const togglePicked = (c: CustomerCatalogProduct) =>
    setPicked((prev) => {
      const next = new Map(prev);
      if (next.has(c.materialNumber)) next.delete(c.materialNumber);
      else next.set(c.materialNumber, c);
      return next;
    });
  const pageAllPicked = rows.length > 0 && rows.every((r) => picked.has(r.materialNumber));
  const togglePageAll = () =>
    setPicked((prev) => {
      const next = new Map(prev);
      if (pageAllPicked) rows.forEach((r) => next.delete(r.materialNumber));
      else rows.forEach((r) => next.set(r.materialNumber, r));
      return next;
    });
  const addPicked = async () => {
    if (!onSelectMany || picked.size === 0) return;
    setAddingMany(true);
    try {
      await onSelectMany(
        Array.from(picked.values()).map((p) => ({
          itemCode: p.itemCode,
          cableCode: p.materialNumber,
          customerCode: p.customerCode,
          itemDescription: p.description,
          uom: 'M',
          qty: 1,
        })),
      );
      setPicked(new Map());
      onClose();
    } finally {
      setAddingMany(false);
    }
  };

  const query = useMemo(() => {
    const out: Record<string, string> = {};
    if (q) out.q = q;
    for (const [k, v] of Object.entries(filters)) if (v && k !== 'customerCode') out[k] = v;
    return out;
  }, [q, filters]);

  useEffect(() => {
    if (!isOpen || !jwtToken) return;
    let cancelled = false;
    setLoading(true);
    fetchCustomerCableProducts(jwtToken, { ...query, page, pageSize: PAGE_SIZE, sortBy: 'material' } as never)
      .then((result) => {
        if (cancelled) return;
        const list = filters.customerCode ? result.cables.filter((c) => c.customerCode === filters.customerCode) : result.cables;
        setRows(list);
        setTotal(filters.customerCode ? list.length : result.total);
        setSearchError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setRows([]);
        setTotal(0);
        setSearchError(err instanceof Error ? err.message : 'Cable Master search is unavailable.');
      })
      .finally(() => !cancelled && setLoading(false));
    fetchCustomerCableProductFacets(jwtToken, query as never)
      .then((f) => !cancelled && setFacets(f))
      .catch(() => !cancelled && setFacets(null));
    return () => {
      cancelled = true;
    };
  }, [isOpen, jwtToken, query, page, filters.customerCode]);

  const customerCodes = useMemo(() => Array.from(new Set(rows.map((r) => r.customerCode).filter(Boolean))).sort(), [rows]);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = Boolean(q || Object.values(filters).some(Boolean));

  /**
   * Selecting a cable adds the line straight away. Length and drums are entered on the Cable Lines
   * row (Total Length + auto-optimize) or in the Cutting & Drums view — never forced here.
   */
  const selectCable = (item: { itemCode: string; cableCode: string; customerCode: string; description: string }) => {
    onSelectItem({
      itemCode: item.itemCode,
      cableCode: item.cableCode,
      customerCode: item.customerCode,
      itemDescription: item.description,
      uom: 'M',
      qty: 1,
    });
    onClose();
  };

  const addProduct = (p: CustomerCatalogProduct) =>
    selectCable({ itemCode: p.itemCode, cableCode: p.materialNumber, customerCode: p.customerCode, description: p.description });

  const openParameterBuilder = () => {
    if (onOpenConfigurator) {
      onClose();
      onOpenConfigurator();
      return;
    }
    setShowParameterBuilder(true);
  };

  const handleSelectFromTechnicalParameters = (cable: CableRecordV2) =>
    selectCable({ itemCode: cable.itemCode, cableCode: cable.materialNumber, customerCode: cable.customerCode, description: cable.description });

  const handleSelectAdvancedHit = (hit: V2CableSearchHit) =>
    selectCable({ itemCode: hit.itemCode, cableCode: hit.materialNumber, customerCode: hit.customerCode, description: hit.description });

  const setFilter = (key: keyof Filters, value: string) => setFilters((prev) => ({ ...prev, [key]: value }));

  if (!isOpen) return null;

  // A phone folds the filters away, so the cables themselves have the room.
  const folded = filtersOpen ? '' : 'max-sm:hidden';

  const facetSelect = (key: keyof Filters, label: string, options: string[] | undefined, format?: (v: string) => string) => (
    <label className={`eq-label min-w-0 ${folded}`}>
      {label}
      <select className="eq-input" value={filters[key]} onChange={(e) => setFilter(key, e.target.value)}>
        <option value="">All</option>
        {(options || []).map((o) => (
          <option key={o} value={o}>
            {format ? format(o) : o}
          </option>
        ))}
        {filters[key] && !(options || []).includes(filters[key]) && <option value={filters[key]}>{filters[key]}</option>}
      </select>
    </label>
  );

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3" role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex max-h-[94vh] w-full max-w-6xl flex-col border border-line bg-white" data-testid="cable-search-select-modal">
          <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4 max-sm:py-2">
            <div>
              <h2 className="eq-h1 text-[22px] max-sm:text-[17px]">{title}</h2>
              <p className="text-[13px] text-muted max-sm:hidden">
                Standard Search first: the same list as the Product catalog. Advanced Search finds existing Cable Master records; no match? Build via Parameters.
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="text-[22px] leading-none text-brand-500">
              ×
            </button>
          </header>

          <div className="space-y-3 border-b border-line bg-brand-50 px-5 py-3 max-sm:space-y-1.5 max-sm:px-3 max-sm:py-2">
            {searchError && <p className="text-[12px] text-accent-700">{searchError}</p>}
            <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
              <label className="eq-label">
                Search
                <input
                  className="eq-input"
                  placeholder="Material no., description, item or customer code"
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  autoFocus
                />
              </label>
              <label className={`eq-label ${folded}`}>
                Category
                <select className="eq-input" value={filters.category} onChange={(e) => setFilter('category', e.target.value)}>
                  <option value="">All categories</option>
                  {catalogCategoryDropdownOptions(filters.category).map((c) => (
                    <option key={c} value={c}>
                      {CUSTOMER_CATALOG_CATEGORY_META[c]?.title || c}
                    </option>
                  ))}
                </select>
              </label>
              {facetSelect('voltage', 'Voltage', facets?.voltage)}
              {facetSelect('conductor', 'Conductor', facets?.conductor)}
            </div>
            <div className={`grid grid-cols-2 gap-2 ${internal ? 'md:grid-cols-5' : 'md:grid-cols-4'}`}>
              {facetSelect('conductorSize', 'Size', facets?.conductorSize, formatCatalogSize)}
              {facetSelect('cores', 'Cores', facets?.cores, formatCatalogCores)}
              {facetSelect('standard', 'Standard', facets?.standard)}
              {internal && facetSelect('armour', 'Type (armour)', facets?.armour)}
              <label className={`eq-label ${folded}`}>
                Customer code
                <select className="eq-input" value={filters.customerCode} onChange={(e) => setFilter('customerCode', e.target.value)}>
                  <option value="">All customer codes</option>
                  {customerCodes.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2 max-sm:gap-1.5 max-sm:[&>button]:!min-h-9 max-sm:[&>button]:!px-2.5 max-sm:[&>button]:!text-[12px]">
                <button type="button" className="eq-btn2 sm:hidden" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)} data-testid="cable-search-filters">
                  Filters
                </button>
                <button type="button" className="eq-btn2" onClick={openParameterBuilder}>
                  Build via Parameters
                </button>
                <button type="button" className="eq-btn2" onClick={() => setShowAdvancedSearch(true)}>
                  Advanced Search
                </button>
              </div>
              <span className="text-[12px] text-brand-700">
                {loading ? 'Searching…' : `${total.toLocaleString()} cables`}
                {filtered && (
                  <button
                    type="button"
                    className="ms-3 text-brand-500 underline"
                    onClick={() => {
                      setQInput('');
                      setFilters(EMPTY);
                    }}
                  >
                    Reset filters
                  </button>
                )}
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-auto px-5 py-3 max-sm:px-3 max-sm:py-1">
            {/* On a phone each cable is a card with its own Add; voltage, size and the rest are in the description. */}
            <table className="eq-table max-sm:!block max-sm:[&_tbody]:block max-sm:[&_thead]:block max-sm:[&_tr]:flex max-sm:[&_tr]:flex-wrap max-sm:[&_tr]:items-center max-sm:[&_tr]:gap-x-2 max-sm:[&_tbody_tr]:border-b max-sm:[&_tbody_tr]:border-line max-sm:[&_tbody_tr]:py-2 max-sm:[&_td]:!h-auto max-sm:[&_td]:!min-w-0 max-sm:[&_td]:!border-0 max-sm:[&_td]:!p-0 max-sm:[&_th]:!h-auto max-sm:[&_th]:!bg-transparent max-sm:[&_th]:!px-0 max-sm:[&_th]:!py-1.5">
              <thead className={onSelectMany ? undefined : 'max-sm:!hidden'}>
                <tr>
                  {onSelectMany ? (
                    <th className="w-8 max-sm:!w-auto">
                      <input
                        type="checkbox"
                        aria-label="Select all cables on this page"
                        className="accent-brand-500"
                        checked={pageAllPicked}
                        onChange={togglePageAll}
                        data-testid="cable-select-page"
                      />
                      <span className="ms-2 sm:hidden" aria-hidden>Select all on this page</span>
                    </th>
                  ) : null}
                  <th className="max-sm:!hidden">Material No.</th>
                  <th className="max-sm:!hidden">Cable Description</th>
                  <th className="max-sm:!hidden">Voltage</th>
                  <th className="max-sm:!hidden">Conductor</th>
                  <th className="max-sm:!hidden">Size</th>
                  <th className="max-sm:!hidden">Cores</th>
                  <th className="max-sm:!hidden">Standard</th>
                  <th className="max-sm:!hidden">TDS</th>
                  <th className="max-sm:!hidden">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.materialNumber} className={picked.has(c.materialNumber) ? 'bg-brand-50' : undefined}>
                    {onSelectMany ? (
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${c.materialNumber}`}
                          className="accent-brand-500"
                          checked={picked.has(c.materialNumber)}
                          onChange={() => togglePicked(c)}
                          data-testid={`cable-select-${c.materialNumber}`}
                        />
                      </td>
                    ) : null}
                    <td className="whitespace-nowrap max-sm:flex-1">
                      <button type="button" className="font-semibold text-brand-500 hover:underline" onClick={() => setViewing(c)}>
                        {c.materialNumber}
                      </button>
                    </td>
                    <td className="min-w-[16rem] max-sm:w-full">
                      <span className="flex items-center gap-2.5">
                        <CableFace description={c.description} size={28} />
                        <span className="min-w-0">{c.description}</span>
                      </span>
                    </td>
                    <td className="whitespace-nowrap max-sm:!hidden">{c.voltage || '—'}</td>
                    <td className="whitespace-nowrap max-sm:!hidden">{c.display.conductor || '—'}</td>
                    <td className="whitespace-nowrap max-sm:!hidden">{formatCatalogSize(c.display.conductorSize)}</td>
                    <td className="whitespace-nowrap max-sm:!hidden">{formatCatalogCores(c.display.cores)}</td>
                    <td className="whitespace-nowrap max-sm:!hidden">{c.display.standard || '—'}</td>
                    <td className="max-sm:mt-1">
                      <button type="button" className="eq-btn2 min-h-[34px] px-3 text-[13px]" onClick={() => setTdsOpenFor(c.materialNumber)}>
                        TDS
                      </button>
                    </td>
                    <td className="whitespace-nowrap max-sm:mt-1 max-sm:ms-auto">
                      <button type="button" className="eq-btn2 min-h-[34px] px-3 text-[13px] me-1" onClick={() => setViewing(c)}>
                        View
                      </button>
                      <button type="button" className="eq-btn min-h-[34px] px-3 text-[13px]" onClick={() => addProduct(c)}>
                        Add
                      </button>
                    </td>
                  </tr>
                ))}
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={onSelectMany ? 10 : 9} className="py-8 text-center text-muted max-sm:w-full">
                      <p>No cable items found matching Standard Search.</p>
                      <div className="mt-2 flex justify-center gap-2">
                        <button type="button" className="eq-btn2" onClick={() => setShowAdvancedSearch(true)}>
                          Open Advanced Search
                        </button>
                        <button type="button" className="eq-btn3" onClick={openParameterBuilder}>
                          Build via Parameters
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {onSelectMany && picked.size > 0 ? (
            <div
              className="flex flex-wrap items-center gap-3 border-t border-brand-500 bg-brand-50 px-5 py-2.5 max-sm:gap-1.5 max-sm:px-3 max-sm:py-1.5"
              data-testid="cable-select-bar"
            >
              <span className="text-[13px] font-semibold text-brand-700">
                {picked.size} cable{picked.size === 1 ? '' : 's'} selected
              </span>
              <span className="min-w-0 flex-1 truncate text-[12px] text-muted max-sm:invisible">
                {Array.from(picked.keys()).slice(0, 4).join(', ')}
                {picked.size > 4 ? ` +${picked.size - 4} more` : ''}
              </span>
              <button type="button" className="eq-btn2" onClick={() => setPicked(new Map())} disabled={addingMany}>
                Clear
              </button>
              <button
                type="button"
                className="eq-btn min-h-[34px] px-3 text-[13px]"
                onClick={() => void addPicked()}
                disabled={addingMany}
                data-testid="cable-select-add"
              >
                {addingMany ? 'Adding…' : `Add ${picked.size} to this ${targetNoun}`}
              </button>
            </div>
          ) : null}

          {total > PAGE_SIZE && (
            <footer className="flex items-center justify-end gap-2 border-t border-line px-5 py-2 max-sm:px-3 max-sm:py-1 max-sm:[&>button]:!min-h-9">
              <button type="button" className="eq-btn2" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </button>
              <span className="text-[12px]">
                Page {page} of {pageCount}
              </span>
              <button type="button" className="eq-btn2" disabled={page >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>
                Next
              </button>
            </footer>
          )}
        </div>
      </div>

      {viewing && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-3" role="dialog" aria-modal="true" aria-label={`Cable ${viewing.materialNumber}`}>
          <div className="flex max-h-[94vh] w-full max-w-2xl flex-col border border-line bg-white">
            <header className="flex items-start justify-between gap-2 border-b border-line px-5 py-3">
              <div>
                <strong className="text-[16px] text-brand-500">{viewing.materialNumber}</strong>
                <p className="text-[13px]">{viewing.description}</p>
              </div>
              <button type="button" aria-label="Close" className="text-[22px] leading-none text-brand-500" onClick={() => setViewing(null)}>
                ×
              </button>
            </header>
            <div className="grid gap-4 overflow-y-auto px-5 py-3 sm:grid-cols-2">
              <div className="flex items-center justify-center p-4">
                <CableFace description={viewing.description} size={200} />
              </div>
              <dl className="space-y-1.5 text-[13px]">
                {(
                  [
                    ['Item code', viewing.itemCode],
                    ['Customer code', viewing.customerCode],
                    ['Family', viewing.family],
                    ['Voltage', viewing.voltage],
                    ['Conductor', viewing.display.conductor],
                    ['Size', formatCatalogSize(viewing.display.conductorSize)],
                    ['Cores', formatCatalogCores(viewing.display.cores)],
                    ['Insulation', viewing.display.insulation],
                    ['Screen', viewing.display.screen],
                    ['Armour', viewing.display.armour],
                    ['Sheath', viewing.display.sheath],
                    ['Standard', viewing.display.standard],
                    ['Outer diameter', viewing.diameterMm != null ? `${viewing.diameterMm} mm` : null],
                    ['Weight', viewing.weightKgKm != null ? `${viewing.weightKgKm} kg/km` : null],
                  ] as Array<[string, string | null | undefined]>
                ).map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-4">
                    <dt className="text-muted">{k}</dt>
                    <dd className="min-w-0 break-words text-end font-semibold text-ink">{v || '—'}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <footer className="flex justify-end gap-2 border-t border-line px-5 py-3">
              <button
                type="button"
                className="eq-btn"
                onClick={() => {
                  const v = viewing;
                  setViewing(null);
                  addProduct(v);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden /> Add to {targetNoun}
              </button>
              <button type="button" className="eq-btn2" onClick={() => setTdsOpenFor(viewing.materialNumber)}>
                TDS
              </button>
              <button type="button" className="eq-btn2" onClick={() => setViewing(null)}>
                Close
              </button>
            </footer>
          </div>
        </div>
      )}

      {showAdvancedSearch && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-3">
          <div className="flex max-h-[94vh] w-full max-w-6xl flex-col border border-line bg-white">
            <header className="flex items-center justify-between border-b border-line px-5 py-3">
              <div>
                <h3 className="eq-h2">Advanced Search</h3>
                <p className="text-[12px] text-muted">Find an existing engineered cable in Cable Master. Not a compatibility engine.</p>
              </div>
              <button type="button" aria-label="Close" className="text-[22px] leading-none text-brand-500" onClick={() => setShowAdvancedSearch(false)}>
                ×
              </button>
            </header>
            <div className="flex-1 overflow-y-auto p-5">
              <AdvancedCableSearchPanel
                jwtToken={jwtToken}
                actorKind={currentUser?.userType === 'customer' ? 'customer' : 'internal'}
                onSelect={handleSelectAdvancedHit}
              />
            </div>
          </div>
        </div>
      )}

      {showParameterBuilder && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-3">
          <div className="flex max-h-[94vh] w-full max-w-6xl flex-col border border-line bg-white">
            <header className="flex items-center justify-between border-b border-line px-5 py-3">
              <h3 className="eq-h2">Build via Parameters</h3>
              <button type="button" aria-label="Close" className="text-[22px] leading-none text-brand-500" onClick={() => setShowParameterBuilder(false)}>
                ×
              </button>
            </header>
            <div className="flex-1 overflow-y-auto p-5">
              {/* Internal users (Sales on behalf of a customer) build here; customers use the full parameter page. */}
              <CableConfiguratorV2
                onCancel={() => setShowParameterBuilder(false)}
                onSelectResolvedCable={handleSelectFromTechnicalParameters}
                technicalOfficeInquiryId={technicalOfficeInquiryId}
                technicalOfficeCompany={technicalOfficeCompany}
                onTechnicalOfficeRequestSent={(request) => {
                  onTechnicalOfficeRequestSent?.(request);
                  setShowParameterBuilder(false);
                  onClose();
                }}
              />
            </div>
          </div>
        </div>
      )}

      <TdsViewerModal isOpen={tdsOpenFor !== null} materialNumber={tdsOpenFor} onClose={() => setTdsOpenFor(null)} />
    </>
  );
};

export type { MasterCableCatalogItem };
