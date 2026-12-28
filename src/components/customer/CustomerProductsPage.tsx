import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Filter, Search, ShoppingCart, ChevronDown, MoreHorizontal, Plus, Box, Download } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  CUSTOMER_CATALOG_CATEGORY_META,
  catalogShowingLabel,
  formatCatalogCores,
  formatCatalogSize,
  parseCustomerCatalogCategory,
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
import { Button, Drawer, Input, Modal } from '../ui';
import { CatalogCart } from './CatalogCart';
import { CatalogCategoryBar } from './CatalogCategoryBar';
import { CatalogFilterFields, EMPTY_FILTERS, type CatalogFilters } from './CatalogFilterFields';
import { CatalogPager, CatalogResults } from './CatalogResults';
import { CableFace } from '../ui/art3d/CableFace';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { usePhoneWidth } from './usePhoneWidth';
import { TdsViewerModal } from '../tds/TdsViewer';
import type { V2CableSearchHit } from '../../domain/v2AdvancedCableSearch';
import { QueueViewToggle, useQueueView } from '../technical-office/QueueViewToggle';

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
  // Item 11: the shared toggle opens on the table on every visit; the card choice is not stored.
  const [queueView, setQueueView] = useQueueView();
  const phone = usePhoneWidth();
  const view: 'table' | 'card' = queueView === 'cards' || phone ? 'card' : 'table';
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

  const setFilter = (key: keyof CatalogFilters, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };
  const filterFields = (stacked: boolean) => (
    <CatalogFilterFields
      filters={filters}
      onFilter={setFilter}
      facets={facets}
      moreOpen={advancedFiltersOpen}
      onToggleMore={() => setAdvancedFiltersOpen((open) => !open)}
      stacked={stacked}
      category={category || null}
      onCategory={setCategory}
    />
  );

  return (
    <div className="space-y-[18px]">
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
            <Button variant="secondary" leadingIcon={Filter} onClick={() => setAdvancedOpen(true)}>
              Search by parameters
            </Button>
            <RowMenu label="More" text={<><MoreHorizontal className="h-4 w-4" aria-hidden /> More <ChevronDown className="h-4 w-4" aria-hidden /></>} testId="products-more">
              <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => navigate('/customer/cable-studio')}>
                <Box className="h-4 w-4" aria-hidden /> Cable Studio (3D)
              </button>
              <button type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => void downloadCustomerCableProductsExcel(jwtToken, queryPayload)}>
                <Download className="h-4 w-4" aria-hidden /> Download Excel
              </button>
            </RowMenu>
            <Button leadingIcon={Plus} onClick={() => navigate('/customer/build-cable')}>Build via parameters</Button>
          </>
        }
      />

      <CatalogCategoryBar active={category || null} total={total} onPick={setCategory} />

      {cart.length > 0 ? (
        <CatalogCart
          cart={cart}
          busy={creatingCart}
          openInquiries={openInquiries}
          selectedInquiryId={selectedInquiryId}
          onSelectInquiry={setSelectedInquiryId}
          onAddToOpen={() => void addCartToExistingInquiry()}
          onCreate={() => void createInquiryFromCart()}
          onMove={moveInCart}
          onClone={cloneInCart}
          onRemove={removeFromCart}
        />
      ) : null}

      <section aria-label="Cables" className="space-y-3">
        <div className="eq-panel eq-panel-pad space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-60">
              <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder="Search material no., description..."
                aria-label="Keyword Search"
                data-tour="products-search"
                className="!ps-9"
              />
            </div>
            <Button className="lg:hidden" variant="secondary" leadingIcon={Filter} onClick={() => setFilterDrawerOpen(true)}>
              Filters
            </Button>
            <Button variant="tertiary" onClick={clearFilters}>
              Clear all
            </Button>
          </div>
          <div className="hidden lg:block">{filterFields(false)}</div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <div>
              <p className="text-[15px] font-semibold tabular-nums text-ink">{total.toLocaleString()} cables</p>
              <p className="eq-muted">{catalogShowingLabel(page, pageSize, total)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setAdvancedOpen(true)}>
                Advanced Search
              </Button>
              <select
                className="eq-input !w-auto"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value);
                  setPage(1);
                }}
                aria-label="Sort products"
              >
                <option value="material">Material No.</option>
                <option value="description">Description</option>
                <option value="voltage">Voltage</option>
                <option value="conductor">Conductor</option>
                <option value="size">Size</option>
                <option value="recent">Recently added</option>
              </select>
              {/* A phone always shows the cards, so the switch would do nothing there. */}
              {phone ? null : <QueueViewToggle value={queueView} onChange={setQueueView} label="Products view" />}
            </div>
          </div>
        </div>

        {error ? (
          <p role="alert" className="rounded-field border border-error-500 bg-error-50 px-3 py-2 text-[14px] text-error-600">
            {error}
          </p>
        ) : null}

        {selected.size > 0 ? (
          <div data-testid="products-selection-bar" className="eq-panel flex flex-wrap items-center justify-between gap-2 !bg-tint px-[18px] py-2.5">
            <p className="text-[14px] font-semibold text-ink">
              {selected.size} cable{selected.size === 1 ? '' : 's'} selected
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="tertiary" size="sm" onClick={() => setSelected(new Map())}>
                Clear Selection
              </Button>
              <Button size="sm" leadingIcon={ShoppingCart} data-testid="products-add-selected-cart" onClick={addSelectedToCart}>
                Add Selected to Cart ({selected.size})
              </Button>
            </div>
          </div>
        ) : null}

        <CatalogResults
          cables={cables}
          loading={loading}
          view={view}
          selected={selected}
          onSelect={toggleSelected}
          onSelectPage={togglePageSelected}
          justAddedId={justAddedId}
          onAddToCart={addToCart}
          onView={setViewing}
          onTds={setTdsMaterial}
        />
        <CatalogPager
          page={page}
          pageCount={Math.max(1, Math.ceil(total / pageSize))}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </section>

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
        {filterFields(true)}
      </Drawer>

      <Modal
        open={advancedOpen}
        onClose={() => setAdvancedOpen(false)}
        title={
          <>
            Advanced Search
            <span className="block text-[13px] font-normal text-muted">Existing Cable Master search. Not a compatibility engine.</span>
          </>
        }
        widthClassName="max-w-6xl"
      >
        <AdvancedCableSearchPanel
          jwtToken={jwtToken}
          actorKind={currentUser?.userType === 'customer' ? 'customer' : 'internal'}
          onSelect={onAdvancedSelect}
        />
      </Modal>

      <TdsViewerModal isOpen={Boolean(tdsMaterial)} materialNumber={tdsMaterial} onClose={() => setTdsMaterial(null)} />

      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={
          viewing ? (
            <>
              {viewing.materialNumber}
              <span className="block break-words font-normal text-muted">{viewing.description}</span>
            </>
          ) : (
            'Cable'
          )
        }
        widthClassName="max-w-3xl"
        footer={
          viewing ? (
            <>
              <Button
                variant="primary"
                data-tour="products-add-inquiry"
                leadingIcon={Plus}
                disabled={addingId === viewing.materialNumber}
                onClick={() => viewing && void addToInquiry(viewing)}
              >
                {addingId === viewing.materialNumber ? 'Adding…' : 'Add to Inquiry'}
              </Button>
              <Button variant="secondary" onClick={() => setViewing(null)}>
                Close
              </Button>
            </>
          ) : null
        }
      >
        {viewing ? (
          // The cable drawn large beside its facts, as in the final design.
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="eq-panel flex items-center justify-center p-6">
              <CableFace description={viewing.description} size={220} />
            </div>
            <dl aria-label="Cable details" className="eq-panel eq-panel-pad space-y-2 text-[13px]">
              {[
                ['Item Code', viewing.itemCode || '—'],
                ['Customer Code', viewing.customerCode || '—'],
                ['Family', viewing.family || '—'],
                ['Voltage', viewing.voltage || '—'],
                ['Conductor', viewing.display.conductor || '—'],
                ['Size', formatCatalogSize(viewing.display.conductorSize)],
                ['Cores', formatCatalogCores(viewing.display.cores)],
                ['Insulation', viewing.display.insulation || '—'],
                ['Screen', viewing.display.screen || '—'],
                ['Armour', viewing.display.armour || '—'],
                ['Sheath', viewing.display.sheath || '—'],
                ['Standard', viewing.display.standard || '—'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted">{label}</dt>
                  <dd className="min-w-0 break-words text-end font-semibold text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
