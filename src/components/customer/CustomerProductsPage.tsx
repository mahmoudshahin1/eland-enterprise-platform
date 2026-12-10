import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  ShoppingCart,
  Filter,
  LayoutGrid,
  Loader2,
  Search,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  catalogCategoryDropdownOptions,
  CUSTOMER_CATALOG_CATEGORY_META,
  CUSTOMER_CATALOG_PAGE_SIZES,
  catalogPageWindow,
  catalogShowingLabel,
  formatCatalogCores,
  formatCatalogSize,
  parseCustomerCatalogCategory,
  type CustomerCatalogCategory,
  type CustomerCatalogProduct,
} from '../../domain/customerCableCatalog';
import {
  downloadCustomerCableProductsExcel,
  fetchCustomerCableProductFacets,
  fetchCustomerCableProducts,
  type CustomerCatalogFacets,
} from '../../services/customerCableCatalogApiService';
import {
  addCommercialInquiryLine,
  createCommercialInquiry,
  fetchCommercialInquiries,
  type CommercialInquiryDto,
} from '../../services/commercialInquiryApiService';
import { portalLifecycleFromInquiry } from '../../domain/inquiryPortalLifecycle';
import { CUSTOMER_HOME_PATH, CUSTOMER_PRODUCTS_PATH, customerInquiryDetailPath } from '../../app/shellRoutes';
import { CustomerPageHero } from './CustomerPageHero';
import { AdvancedCableSearchPanel } from '../common/AdvancedCableSearchPanel';
import { Button, Drawer, Input, Modal, Select } from '../ui';
import { CableCrossSectionIcon } from '../ui/icons';
import { TdsViewerModal } from '../tds/TdsViewer';
import type { V2CableSearchHit } from '../../domain/v2AdvancedCableSearch';

const EMPTY_FILTERS = {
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

type CatalogFilters = typeof EMPTY_FILTERS;

function productThumb(src: string | undefined, alt: string) {
  if (src) {
    return <img src={src} alt="" className="h-9 w-9 object-contain" />;
  }
  return <CableCrossSectionIcon className="h-7 w-7 text-slate-400" aria-label={alt} />;
}

export function CustomerProductsPage() {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const category = parseCustomerCatalogCategory(searchParams.get('category'));
  const meta = category ? CUSTOMER_CATALOG_CATEGORY_META[category] : null;

  const [qInput, setQInput] = useState(searchParams.get('q') || '');
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [filters, setFilters] = useState<CatalogFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(Number(searchParams.get('page') || 1) || 1);
  const [pageSize, setPageSize] = useState(Number(searchParams.get('pageSize') || 50) || 50);
  const [sortBy, setSortBy] = useState(searchParams.get('sortBy') || 'material');
  const [view, setView] = useState<'table' | 'card'>(searchParams.get('view') === 'card' ? 'card' : 'table');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [cables, setCables] = useState<CustomerCatalogProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [facets, setFacets] = useState<CustomerCatalogFacets | null>(null);
  /** Selected cables across pages, keyed by material number, so they can be added to the cart in one step. */
  const [selected, setSelected] = useState<Map<string, CustomerCatalogProduct>>(new Map());
  const [cart, setCart] = useState<CustomerCatalogProduct[]>([]);
  const [creatingCart, setCreatingCart] = useState(false);
  const [openInquiries, setOpenInquiries] = useState<CommercialInquiryDto[]>([]);
  const [selectedInquiryId, setSelectedInquiryId] = useState('');

  useEffect(() => {
    if (!jwtToken || cart.length === 0) return;
    let cancelled = false;
    void fetchCommercialInquiries(jwtToken, { pageSize: 100 })
      .then((res) => {
        if (cancelled) return;
        // Open = portal lifecycle OPEN (still editable by the customer).
        const open = res.inquiries.filter(
          (inq) => portalLifecycleFromInquiry({ status: inq.status, commercialMetadata: inq.commercialMetadata }) === 'OPEN'
        );
        setOpenInquiries(open);
        setSelectedInquiryId((prev) => prev || open[0]?.id || '');
      })
      .catch(() => {
        if (!cancelled) setOpenInquiries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [jwtToken, cart.length]);
  const [viewing, setViewing] = useState<CustomerCatalogProduct | null>(null);
  const [tdsMaterial, setTdsMaterial] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [qInput]);

  // Options depend on the current selection, so each dropdown only offers values that still return results.
  const facetQuery = useMemo(
    () => ({
      category: category || undefined,
      q: q || undefined,
      ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    }),
    [category, q, filters]
  );
  useEffect(() => {
    let cancelled = false;
    void fetchCustomerCableProductFacets(jwtToken, facetQuery)
      .then((next) => {
        if (!cancelled) setFacets(next);
      })
      .catch(() => {
        if (!cancelled) setFacets(null);
      });
    return () => {
      cancelled = true;
    };
  }, [jwtToken, facetQuery]);

  const queryPayload = useMemo(
    () => ({
      category: category || undefined,
      q: q || undefined,
      ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
      page,
      pageSize,
      sortBy,
    }),
    [category, q, filters, page, pageSize, sortBy]
  );

  const load = useCallback(async () => {
    if (!jwtToken) {
      setLoading(false);
      setError('Sign in to view Cable Products.');
      setCables([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    try {
      const result = await fetchCustomerCableProducts(jwtToken, queryPayload);
      setCables(result.cables);
      setTotal(result.total);
      setPage(result.page);
      setError(null);
    } catch (err) {
      setCables([]);
      setTotal(0);
      setError(err instanceof Error ? err.message : 'Unable to load Cable Products.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, queryPayload]);

  useEffect(() => {
    void load();
  }, [load]);

  const setCategory = (next: string) => {
    const parsed = parseCustomerCatalogCategory(next);
    const params = new URLSearchParams(searchParams);
    if (parsed) params.set('category', parsed);
    else params.delete('category');
    params.delete('page');
    setSearchParams(params);
    setPage(1);
    setSelected(new Map());
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setQInput('');
    setQ('');
    setPage(1);
    setAdvancedFiltersOpen(false);
  };

  const addToInquiry = async (cable: CustomerCatalogProduct) => {
    if (!jwtToken) return;
    setAddingId(cable.materialNumber);
    setError(null);
    try {
      const inquiry = await createCommercialInquiry(jwtToken, {
        customerName: currentUser?.companyName || currentUser?.fullName || undefined,
        contactPerson: currentUser?.fullName || undefined,
        projectName: 'Customer Cable Inquiry',
        currency: 'USD',
        notes: 'Created from customer cable catalog.',
      });
      await addCommercialInquiryLine(jwtToken, inquiry.id, {
        materialNumber: cable.materialNumber,
        itemCode: cable.itemCode,
        customerCode: cable.customerCode,
        cableDescription: cable.description,
        requestedQuantity: 1,
        requestedLengthMeters: 1000,
        quantityUom: 'KM',
      });
      navigate(customerInquiryDetailPath(inquiry.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add cable to a new inquiry.');
    } finally {
      setAddingId(null);
    }
  };

  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const addToCart = (cable: CustomerCatalogProduct) => {
    setCart((prev) => [...prev, cable]);
    setJustAddedId(cable.materialNumber);
    window.setTimeout(() => setJustAddedId((id) => (id === cable.materialNumber ? null : id)), 1500);
  };

  const toggleSelected = (cable: CustomerCatalogProduct, checked: boolean) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (checked) next.set(cable.materialNumber, cable);
      else next.delete(cable.materialNumber);
      return next;
    });
  };

  const togglePageSelected = (checked: boolean) => {
    setSelected((prev) => {
      const next = new Map(prev);
      for (const row of cables) {
        if (checked) next.set(row.materialNumber, row);
        else next.delete(row.materialNumber);
      }
      return next;
    });
  };

  const addSelectedToCart = () => {
    if (selected.size === 0) return;
    const items = [...selected.values()];
    setCart((prev) => [...prev, ...items]);
    setSelected(new Map());
  };

  const removeFromCart = (index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
  };

  const cloneInCart = (index: number) => {
    setCart((prev) => {
      const next = [...prev];
      next.splice(index + 1, 0, prev[index]);
      return next;
    });
  };

  const moveInCart = (index: number, direction: -1 | 1) => {
    setCart((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const createInquiryFromCart = async () => {
    if (!jwtToken || cart.length === 0) return;
    setCreatingCart(true);
    setError(null);
    try {
      const inquiry = await createCommercialInquiry(jwtToken, {
        customerName: currentUser?.companyName || currentUser?.fullName || undefined,
        contactPerson: currentUser?.fullName || undefined,
        projectName: 'Customer Cable Inquiry',
        currency: 'USD',
        notes: 'Created from customer cable catalog.',
      });
      await addCartLinesTo(inquiry.id);
      navigate(customerInquiryDetailPath(inquiry.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create inquiry from cart.');
    } finally {
      setCreatingCart(false);
    }
  };

  /** Adds every cart cable to an inquiry, in cart order, then clears the cart. */
  const addCartLinesTo = async (inquiryId: string) => {
    if (!jwtToken) return;
    for (const cable of cart) {
      await addCommercialInquiryLine(jwtToken, inquiryId, {
        materialNumber: cable.materialNumber,
        itemCode: cable.itemCode,
        customerCode: cable.customerCode,
        cableDescription: cable.description,
        requestedQuantity: 1,
        requestedLengthMeters: 1000,
        quantityUom: 'KM',
      });
    }
    setCart([]);
  };

  const addCartToExistingInquiry = async () => {
    if (!jwtToken || cart.length === 0 || !selectedInquiryId) return;
    setCreatingCart(true);
    setError(null);
    try {
      await addCartLinesTo(selectedInquiryId);
      navigate(customerInquiryDetailPath(selectedInquiryId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add cart to the inquiry.');
    } finally {
      setCreatingCart(false);
    }
  };

  const onAdvancedSelect = (hit: V2CableSearchHit) => {
    setAdvancedOpen(false);
    const match = cables.find((row) => row.materialNumber === hit.materialNumber);
    setViewing(
      match || {
        materialNumber: hit.materialNumber,
        itemCode: hit.itemCode,
        customerCode: hit.customerCode,
        description: hit.description,
        family: hit.family,
        voltage: hit.voltage,
        conductor: hit.conductor,
        conductorSize: hit.conductorSize,
        cores: hit.cores,
        insulation: hit.insulation,
        screen: hit.screen,
        armour: hit.armour,
        sheath: hit.sheath,
        standard: hit.standard,
        diameterMm: hit.diameterMm,
        weightKgKm: hit.weightKgKm,
        display: {
          conductor: hit.conductor,
          conductorSize: hit.conductorSize,
          cores: hit.cores,
          insulation: hit.insulation,
          screen: hit.screen,
          armour: hit.armour,
          sheath: hit.sheath,
          standard: hit.standard,
        },
      }
    );
  };

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const pages = catalogPageWindow(page, pageCount);
  const thumbSrc = meta?.imageSrc;
  const allSelected = cables.length > 0 && cables.every((row) => selected.has(row.materialNumber));

  const filterForm = (
    <div className="space-y-3">
      <FieldSelect
        label="Product Category"
        value={category || ''}
        onChange={setCategory}
        placeholder="All categories"
        options={catalogCategoryDropdownOptions(category).map((id) => ({
          value: id,
          label: CUSTOMER_CATALOG_CATEGORY_META[id as CustomerCatalogCategory]?.title || id,
        }))}
      />
      <div>
        <label className="block text-[12px] font-semibold text-slate-600 mb-1">Keyword Search</label>
        <div className="relative">
          <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <Input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search material no., description..."
            data-tour="products-search"
            className="ps-8 text-[13px] h-9"
          />
        </div>
      </div>
      <FieldSelect
        label="Voltage Class"
        value={filters.voltageClass}
        onChange={(v) => {
          setFilters((prev) => ({ ...prev, voltageClass: v }));
          setPage(1);
        }}
        placeholder="Select voltage class"
        options={(facets?.voltageClass || []).map((value) => ({ value, label: VOLTAGE_CLASS_LABEL[value] || value }))}
      />
      <FieldSelect
        label="Voltage"
        value={filters.voltage}
        onChange={(v) => {
          setFilters((prev) => ({ ...prev, voltage: v }));
          setPage(1);
        }}
        placeholder="Select voltage"
        options={facetOptions(facets?.voltage)}
      />
      <FieldSelect
        label="Conductor Material"
        value={filters.conductor}
        onChange={(v) => {
          setFilters((prev) => ({ ...prev, conductor: v }));
          setPage(1);
        }}
        placeholder="Select conductor"
        options={facetOptions(facets?.conductor)}
      />
      <FieldSelect
        label="Conductor Size"
        value={filters.conductorSize}
        onChange={(v) => {
          setFilters((prev) => ({ ...prev, conductorSize: v }));
          setPage(1);
        }}
        placeholder="Select size"
        options={facetOptions(facets?.conductorSize)}
      />
      <FieldSelect
        label="Number of Cores"
        value={filters.cores}
        onChange={(v) => {
          setFilters((prev) => ({ ...prev, cores: v }));
          setPage(1);
        }}
        placeholder="Select cores"
        options={facetOptions(facets?.cores)}
      />
      <FieldSelect
        label="Insulation"
        value={filters.insulation}
        onChange={(v) => {
          setFilters((prev) => ({ ...prev, insulation: v }));
          setPage(1);
        }}
        placeholder="Select insulation"
        options={facetOptions(facets?.insulation)}
      />
      <div className="space-y-3">
        <FieldSelect
          label="Screen"
          value={filters.screen}
          onChange={(v) => {
            setFilters((prev) => ({ ...prev, screen: v }));
            setPage(1);
          }}
          placeholder="Select screen"
          options={facetOptions(facets?.screen)}
        />
        <FieldSelect
          label="Armour"
          value={filters.armour}
          onChange={(v) => {
            setFilters((prev) => ({ ...prev, armour: v }));
            setPage(1);
          }}
          placeholder="Select armour"
          options={facetOptions(facets?.armour)}
        />
      </div>
      <div className="space-y-3">
        <FieldSelect
          label="Sheath"
          value={filters.sheath}
          onChange={(v) => {
            setFilters((prev) => ({ ...prev, sheath: v }));
            setPage(1);
          }}
          placeholder="Select sheath"
          options={facetOptions(facets?.sheath)}
        />
        <FieldSelect
          label="Standard"
          value={filters.standard}
          onChange={(v) => {
            setFilters((prev) => ({ ...prev, standard: v }));
            setPage(1);
          }}
          placeholder="Select standard"
          options={facetOptions(facets?.standard)}
        />
      </div>
      <button
        type="button"
        onClick={() => setAdvancedFiltersOpen((open) => !open)}
        className="w-full flex items-center justify-between text-[13px] font-semibold text-slate-600 py-2"
      >
        <span className="inline-flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Advanced Technical Filters
        </span>
        <ChevronDown className={`h-4 w-4 transition-transform ${advancedFiltersOpen ? 'rotate-180' : ''}`} />
      </button>
      {advancedFiltersOpen ? (
        <div className="space-y-3 pt-1">
          <FieldSelect
            label="Sheath colour"
            value={filters.sheathColour}
            onChange={(v) => {
              setFilters((prev) => ({ ...prev, sheathColour: v }));
              setPage(1);
            }}
            placeholder="Select sheath colour"
            options={facetOptions(facets?.sheathColour)}
          />
          <FieldSelect
            label="Core colour"
            value={filters.coreColour}
            onChange={(v) => {
              setFilters((prev) => ({ ...prev, coreColour: v }));
              setPage(1);
            }}
            placeholder="Select core colour"
            options={facetOptions(facets?.coreColour)}
          />
          <div>
            <label className="block text-[12px] font-semibold text-slate-600 mb-1">Diameter (mm)</label>
            <Input
              value={filters.diameter}
              onChange={(e) => {
                setFilters((prev) => ({ ...prev, diameter: e.target.value }));
                setPage(1);
              }}
              placeholder="Exact diameter"
              className="text-[13px] h-9"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-slate-600 mb-1">Weight (kg/km)</label>
            <Input
              value={filters.weight}
              onChange={(e) => {
                setFilters((prev) => ({ ...prev, weight: e.target.value }));
                setPage(1);
              }}
              placeholder="Exact weight"
              className="text-[13px] h-9"
            />
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="space-y-4">
      <CustomerPageHero
        breadcrumbs={[
          { label: 'Home', to: CUSTOMER_HOME_PATH },
          meta ? { label: 'Product catalog', to: CUSTOMER_PRODUCTS_PATH } : { label: 'Product catalog' },
          ...(meta ? [{ label: meta.crumb }] : []),
        ]}
        title={meta?.title || 'Product Catalog'}
        subtitle={
          meta?.subtitle ||
          'Browse the Energya cable master. Tick several cables or use Add to cart, then add them all to a new or an existing inquiry in one step.'
        }
        actions={
          <>
            <button type="button" className="eq-btn2" onClick={() => setAdvancedOpen(true)}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
              Search by parameters
            </button>
            <button type="button" className="eq-btn" onClick={() => navigate('/customer/build-cable')}>
              Build via parameters
            </button>
            <button type="button" className="eq-btn2" onClick={() => navigate('/customer/cable-studio')}>
              Cable Studio (3D)
            </button>
            <button
              type="button"
              className="eq-btn2"
              onClick={() => void downloadCustomerCableProductsExcel(jwtToken, queryPayload)}
            >
              <Download className="h-4 w-4" aria-hidden />
              Download Excel
            </button>
          </>
        }
      />

      <CatalogCategoryCards active={category || null} total={total} onPick={setCategory} />

      <div className="grid grid-cols-1 lg:grid-cols-[16.5rem_minmax(0,1fr)] gap-4 items-start">
        <aside className="hidden lg:block customer-home-card p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="eq-h2">Filters</h2>
            <button type="button" onClick={clearFilters} className="text-[13px] text-[#0050a2] hover:text-[#3373b5]">
              Clear all
            </button>
          </div>
          {filterForm}
        </aside>

        <section className="customer-home-card min-w-0 overflow-hidden">
          <div className="px-4 pt-3 pb-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100">
            <div className="flex items-center gap-1 rounded-none bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setView('table')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none text-[12px] font-semibold ${
                  view === 'table' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                Table View
              </button>
              <button
                type="button"
                onClick={() => setView('card')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none text-[12px] font-semibold ${
                  view === 'card' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Card View
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button className="lg:hidden" variant="secondary" size="sm" leadingIcon={Filter} onClick={() => setFilterDrawerOpen(true)}>
                Filters
              </Button>
              <Button variant="secondary" size="sm" leadingIcon={SlidersHorizontal} onClick={() => setAdvancedOpen(true)}>
                Advanced Search
              </Button>
            </div>
          </div>

          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[14px] font-semibold text-black tabular-nums">{total.toLocaleString()} cables</p>
              <p className="eq-muted">{catalogShowingLabel(page, pageSize, total)}</p>
            </div>
            <div className="flex items-center gap-2">
              <Select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value);
                  setPage(1);
                }}
                className="text-[12px] h-9 w-[10.5rem]"
                aria-label="Sort products"
              >
                <option value="material">Material No.</option>
                <option value="description">Description</option>
                <option value="voltage">Voltage</option>
                <option value="conductor">Conductor</option>
                <option value="size">Size</option>
                <option value="recent">Recently added</option>
              </Select>
            </div>
          </div>

          {error ? (
            <div className="mx-4 mb-3 rounded-none border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{error}</div>
          ) : null}

          {selected.size > 0 ? (
            <div
              data-testid="products-selection-bar"
              className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-none border border-blue-200 bg-blue-50 px-3 py-2"
            >
              <p className="text-[13px] font-semibold text-slate-800">
                {selected.size} cable{selected.size === 1 ? '' : 's'} selected
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelected(new Map())}
                  className="px-3 py-1.5 rounded-none border border-slate-300 bg-white text-[12px] font-semibold text-slate-600"
                >
                  Clear Selection
                </button>
                <button
                  type="button"
                  data-testid="products-add-selected-cart"
                  onClick={addSelectedToCart}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-none bg-[#0050a2] hover:bg-[#0050a2] text-white text-[12px] font-semibold"
                >
                  <ShoppingCart className="h-3.5 w-3.5" />
                  Add Selected to Cart ({selected.size})
                </button>
              </div>
            </div>
          ) : null}

          {cart.length > 0 ? (
            <div className="mx-4 mb-3 rounded-none border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-3 mb-2">
                <p className="text-sm font-semibold text-slate-800">Cable cart ({cart.length})</p>
                <div className="flex flex-wrap items-center gap-2">
                  {openInquiries.length > 0 ? (
                    <>
                      <select
                        aria-label="Open inquiry"
                        value={selectedInquiryId}
                        onChange={(e) => setSelectedInquiryId(e.target.value)}
                        className="rounded-none border border-slate-200 bg-white px-2 py-1.5 text-[12px]"
                      >
                        {openInquiries.map((inq) => (
                          <option key={inq.id} value={inq.id}>
                            {inq.inquiryNumber}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={creatingCart || !selectedInquiryId}
                        onClick={() => void addCartToExistingInquiry()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-none border border-[#0050a2] text-[#0050a2] text-[12px] font-semibold disabled:opacity-60"
                      >
                        Add to open inquiry
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    disabled={creatingCart}
                    onClick={() => void createInquiryFromCart()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-none bg-[#0050a2] hover:bg-[#0050a2] text-white text-[12px] font-semibold disabled:opacity-60"
                  >
                    {creatingCart ? 'Working…' : 'Create inquiry from cart'}
                  </button>
                </div>
              </div>
              <ol className="divide-y divide-slate-200">
                {cart.map((item, index) => (
                  <li key={`${item.materialNumber}-${index}`} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                    <span className="min-w-0 truncate text-slate-700">
                      {index + 1}. {item.materialNumber} · {item.description}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => moveInCart(index, -1)} className="px-2 py-1 rounded-none border border-slate-200 text-[12px] disabled:opacity-40">↑</button>
                      <button type="button" aria-label="Move down" disabled={index === cart.length - 1} onClick={() => moveInCart(index, 1)} className="px-2 py-1 rounded-none border border-slate-200 text-[12px] disabled:opacity-40">↓</button>
                      <button type="button" onClick={() => cloneInCart(index)} className="px-2 py-1 rounded-none border border-slate-200 text-[12px]">Clone</button>
                      <button type="button" onClick={() => removeFromCart(index)} className="px-2 py-1 rounded-none border border-slate-200 text-[12px] text-red-600">Remove</button>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {loading ? (
            <div className="flex flex-col items-center py-16 text-slate-500">
              <Loader2 className="h-7 w-7 animate-spin mb-2 text-brand-500" />
              <p className="text-sm">Loading cable products…</p>
            </div>
          ) : view === 'table' ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-[13px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wide">
                    <th className="px-3 py-2.5 w-10">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={(e) => togglePageSelected(e.target.checked)}
                        aria-label="Select all on this page"
                      />
                    </th>
                    <th className="px-3 py-2.5 text-left font-semibold">Material No.</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Cable Description</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Voltage</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Conductor</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Size</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Cores</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Standard</th>
                    <th className="px-3 py-2.5 text-left font-semibold">TDS</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {cables.map((cable) => (
                    <tr key={cable.materialNumber} className="border-t border-slate-100 hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selected.has(cable.materialNumber)}
                          onChange={(e) => toggleSelected(cable, e.target.checked)}
                          aria-label={`Select ${cable.materialNumber}`}
                        />
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          className="font-semibold text-[#0050a2] hover:underline"
                          onClick={() => setViewing(cable)}
                        >
                          {cable.materialNumber}
                        </button>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2.5 min-w-[16rem]">
                          <span className="h-10 w-10 rounded-none bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                            {productThumb(thumbSrc, cable.description)}
                          </span>
                          <span className="text-slate-700 leading-snug">{cable.description}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{cable.voltage || '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{cable.display.conductor || '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                        {formatCatalogSize(cable.display.conductorSize)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{formatCatalogCores(cable.display.cores)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{cable.display.standard || '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setTdsMaterial(cable.materialNumber)}
                          aria-label={`Technical Data Sheet for ${cable.materialNumber}`}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-none border border-slate-200 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          TDS
                        </button>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setViewing(cable)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-none border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[12px] font-semibold"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </button>
                          <button
                            type="button"
                            data-tour="products-add-cart"
                            onClick={() => addToCart(cable)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-none bg-[#0050a2] hover:bg-[#0050a2] text-white text-[12px] font-semibold"
                          >
                            <ShoppingCart className="h-3.5 w-3.5" />
                            {justAddedId === cable.materialNumber ? 'Added' : 'Add to Cart'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {cables.length === 0 ? (
                <p className="text-center text-sm text-slate-500 py-14">No cables match these filters.</p>
              ) : null}
            </div>
          ) : (
            <div className="px-4 pb-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {cables.map((cable) => (
                <article key={cable.materialNumber} className="rounded-none border border-slate-200 p-3 flex flex-col gap-3">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={selected.has(cable.materialNumber)}
                      onChange={(e) => toggleSelected(cable, e.target.checked)}
                      aria-label={`Select ${cable.materialNumber}`}
                    />
                    <span className="h-14 w-14 rounded-none bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden shrink-0">
                      {productThumb(thumbSrc, cable.description)}
                    </span>
                    <div className="min-w-0">
                      <button
                        type="button"
                        className="font-semibold text-[#0050a2] hover:underline"
                        onClick={() => setViewing(cable)}
                      >
                        {cable.materialNumber}
                      </button>
                      <p className="text-[13px] text-slate-700 mt-0.5 leading-snug">{cable.description}</p>
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] text-slate-600">
                    <div>
                      <dt className="text-slate-400">Voltage</dt>
                      <dd>{cable.voltage || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Conductor</dt>
                      <dd>{cable.display.conductor || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Size</dt>
                      <dd>{formatCatalogSize(cable.display.conductorSize)}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Cores</dt>
                      <dd>{formatCatalogCores(cable.display.cores)}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-400">Standard</dt>
                      <dd>{cable.display.standard || '—'}</dd>
                    </div>
                  </dl>
                  <div className="mt-auto flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setViewing(cable)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-none border border-slate-200 text-[12px] font-semibold text-slate-600"
                    >
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => setTdsMaterial(cable.materialNumber)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-none border border-slate-200 text-[12px] font-semibold text-slate-600"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      TDS
                    </button>
                    <button
                      type="button"
                      onClick={() => addToCart(cable)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-none bg-[#0050a2] hover:bg-[#0050a2] text-white text-[12px] font-semibold"
                    >
                      <ShoppingCart className="h-3.5 w-3.5" />
                      {justAddedId === cable.materialNumber ? 'Added' : 'Add to Cart'}
                    </button>
                  </div>
                </article>
              ))}
              {cables.length === 0 ? (
                <p className="col-span-full text-center text-sm text-slate-500 py-10">No cables match these filters.</p>
              ) : null}
            </div>
          )}

          <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <label className="text-[12px] text-slate-500 inline-flex items-center gap-2">
              Rows per page
              <Select
                value={String(pageSize)}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="h-8 text-[12px] w-[4.5rem]"
              >
                {CUSTOMER_CATALOG_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </Select>
            </label>
            <nav className="flex items-center gap-1" aria-label="Pagination">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 w-8 rounded-none border border-slate-200 flex items-center justify-center disabled:opacity-40"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              {pages.map((item, index) =>
                item === 'ellipsis' ? (
                  <span key={`e-${index}`} className="px-1 text-slate-400">
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setPage(item)}
                    className={`min-w-8 h-8 px-2 rounded-none text-[12px] font-semibold ${
                      item === page ? 'bg-[#0050a2] text-white' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {item}
                  </button>
                )
              )}
              <button
                type="button"
                disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                className="h-8 w-8 rounded-none border border-slate-200 flex items-center justify-center disabled:opacity-40"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </nav>
          </div>
        </section>
      </div>

      <Drawer
        open={filterDrawerOpen}
        onClose={() => setFilterDrawerOpen(false)}
        title="Filters"
        footer={
          <Button variant="tertiary" size="sm" onClick={clearFilters}>
            Clear All
          </Button>
        }
      >
        {filterForm}
      </Drawer>

      {advancedOpen ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-brand-900/80 p-3">
          <div className="bg-slate-50 rounded-none border border-brand-500/30 w-full max-w-6xl overflow-hidden flex flex-col max-h-[94vh]">
            <div className="bg-brand-500 text-white px-5 py-3.5 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-bold text-sm font-display">Advanced Search</h3>
                <p className="text-[11px] text-brand-100">Existing Cable Master search. Not a compatibility engine.</p>
              </div>
              <button type="button" onClick={() => setAdvancedOpen(false)} className="p-1.5 rounded-none hover:bg-white/10" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto flex-1 p-5">
              <AdvancedCableSearchPanel
                jwtToken={jwtToken}
                actorKind={currentUser?.userType === 'customer' ? 'customer' : 'internal'}
                onSelect={onAdvancedSelect}
              />
            </div>
          </div>
        </div>
      ) : null}

      <TdsViewerModal isOpen={Boolean(tdsMaterial)} materialNumber={tdsMaterial} onClose={() => setTdsMaterial(null)} />

      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing ? viewing.materialNumber : 'Cable'}
        widthClassName="max-w-2xl"
        footer={
          viewing ? (
            <>
              <Button variant="secondary" onClick={() => setViewing(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                data-tour="products-add-inquiry"
                disabled={addingId === viewing.materialNumber}
                onClick={() => viewing && void addToInquiry(viewing)}
              >
                {addingId === viewing.materialNumber ? 'Adding…' : 'Add to Inquiry'}
              </Button>
            </>
          ) : null
        }
      >
        {viewing ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="h-16 w-16 rounded-none bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden">
                {productThumb(thumbSrc, viewing.description)}
              </span>
              <p className="text-sm text-slate-700 leading-relaxed">{viewing.description}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
              <Detail label="Item Code" value={viewing.itemCode} />
              <Detail label="Customer Code" value={viewing.customerCode} />
              <Detail label="Family" value={viewing.family} />
              <Detail label="Voltage" value={viewing.voltage} />
              <Detail label="Conductor" value={viewing.display.conductor} />
              <Detail label="Size" value={formatCatalogSize(viewing.display.conductorSize)} />
              <Detail label="Cores" value={formatCatalogCores(viewing.display.cores)} />
              <Detail label="Insulation" value={viewing.display.insulation} />
              <Detail label="Screen" value={viewing.display.screen} />
              <Detail label="Armour" value={viewing.display.armour} />
              <Detail label="Sheath" value={viewing.display.sheath} />
              <Detail label="Standard" value={viewing.display.standard} />
            </dl>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

const VOLTAGE_CLASS_LABEL: Record<string, string> = {
  LV: 'LV — Low Voltage',
  MV: 'MV — Medium Voltage',
  HV: 'HV — High Voltage',
};

function facetOptions(values?: string[]) {
  return (values || []).map((value) => ({ value, label: value }));
}

function FieldSelect({
  label,
  value,
  onChange,
  placeholder,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div>
      <label className="block text-[12px] font-semibold text-slate-600 mb-1">{label}</label>
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="text-[13px] h-9">
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="text-slate-800 mt-0.5">{value || '—'}</dd>
    </div>
  );
}

/** Category image cards above the catalog (redesign "PortalCatalog"): All cables plus the six families. */
function CatalogCategoryCards({
  active,
  total,
  onPick,
}: {
  active: string | null;
  total: number;
  onPick: (category: string) => void;
}) {
  const cards: Array<{ id: string; title: string; img?: string }> = [
    { id: '', title: 'All cables', img: '/customer-home/hero-drums.jpg' },
    ...(Object.values(CUSTOMER_CATALOG_CATEGORY_META) as Array<{ id: string; title: string; imageSrc?: string }>).map(
      (m) => ({ id: m.id, title: m.title, img: m.imageSrc })
    ),
  ];
  return (
    <section aria-label="Categories" className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5">
      {cards.map((card) => {
        const on = (active || '') === card.id;
        return (
          <button
            key={card.id || 'all'}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(card.id)}
            className={`flex flex-col items-center gap-1.5 bg-white p-2 text-center transition-colors hover:bg-[#eef4fa] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0050a2] ${
              on ? 'border-2 border-[#0050a2]' : 'border border-[#ccdcec]'
            }`}
          >
            <span className="flex w-full aspect-[4/3] max-h-[110px] items-center justify-center overflow-hidden bg-white">
              {card.img ? <img src={card.img} alt="" className="h-full w-full object-cover" /> : null}
            </span>
            <span className={`text-[13px] ${on ? 'font-bold text-[#0050a2]' : 'text-black'}`}>{card.title}</span>
            {on ? <span className="eq-muted tabular-nums">{total.toLocaleString()} cables</span> : null}
          </button>
        );
      })}
    </section>
  );
}

