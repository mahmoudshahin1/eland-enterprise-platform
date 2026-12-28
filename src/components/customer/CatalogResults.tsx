import React from 'react';
import { Check, Eye, FileText, ShoppingCart } from 'lucide-react';
import {
  CUSTOMER_CATALOG_PAGE_SIZES,
  formatCatalogCores,
  formatCatalogSize,
  type CustomerCatalogProduct,
} from '../../domain/customerCableCatalog';
import { Button, EmptyState, LoadingState, Table, TBody, Td, Th, THead } from '../ui';
import { CableFace } from '../ui/art3d/CableFace';

interface CatalogResultsProps {
  cables: CustomerCatalogProduct[];
  loading: boolean;
  view: 'table' | 'card';
  selected: Map<string, CustomerCatalogProduct>;
  onSelect: (cable: CustomerCatalogProduct, checked: boolean) => void;
  onSelectPage: (checked: boolean) => void;
  justAddedId: string | null;
  onAddToCart: (cable: CustomerCatalogProduct) => void;
  onView: (cable: CustomerCatalogProduct) => void;
  onTds: (materialNumber: string) => void;
}

/** The cables found, as a table or as cards. */
export function CatalogResults({
  cables,
  loading,
  view,
  selected,
  onSelect,
  onSelectPage,
  justAddedId,
  onAddToCart,
  onView,
  onTds,
}: CatalogResultsProps) {
  if (loading) return <LoadingState inline text="Loading cable products…" className="eq-panel justify-center py-16" />;
  if (cables.length === 0) return <EmptyState title="No cables match these filters." />;

  const allSelected = cables.every((row) => selected.has(row.materialNumber));
  const addButton = (cable: CustomerCatalogProduct) => (
    <Button variant="secondary" size="sm" leadingIcon={justAddedId === cable.materialNumber ? Check : ShoppingCart} data-tour="products-add-cart" onClick={() => onAddToCart(cable)}>
      {justAddedId === cable.materialNumber ? 'Added' : 'Add to Cart'}
    </Button>
  );
  const actions = (cable: CustomerCatalogProduct) => (
    <>
      <Button variant="tertiary" size="sm" aria-label={`View ${cable.materialNumber}`} title="View" onClick={() => onView(cable)}>
        <Eye className="h-4 w-4" aria-hidden />
      </Button>
      <Button
        variant="tertiary"
        size="sm"
        aria-label={`Technical Data Sheet for ${cable.materialNumber}`}
        title="Technical Data Sheet"
        onClick={() => onTds(cable.materialNumber)}
      >
        <FileText className="h-4 w-4" aria-hidden />
      </Button>
      {addButton(cable)}
    </>
  );
  const checkbox = (cable: CustomerCatalogProduct) => (
    <input
      type="checkbox"
      checked={selected.has(cable.materialNumber)}
      onChange={(e) => onSelect(cable, e.target.checked)}
      aria-label={`Select ${cable.materialNumber}`}
    />
  );

  if (view === 'table') {
    return (
      <Table minWidth={1040}>
        <THead>
          <tr>
            <Th className="w-10">
              <input type="checkbox" checked={allSelected} onChange={(e) => onSelectPage(e.target.checked)} aria-label="Select all on this page" />
            </Th>
            <Th>Material No.</Th>
            <Th>Cable Description</Th>
            <Th>Voltage</Th>
            <Th>Conductor</Th>
            <Th numeric>Size</Th>
            <Th numeric>Cores</Th>
            <Th>Standard</Th>
            <Th numeric>Actions</Th>
          </tr>
        </THead>
        <TBody>
          {cables.map((cable) => (
            <tr key={cable.materialNumber}>
              <Td>{checkbox(cable)}</Td>
              <Td className="whitespace-nowrap">
                <button type="button" className="eq-link" onClick={() => onView(cable)}>
                  {cable.materialNumber}
                </button>
              </Td>
              <Td>
                <span className="flex min-w-[12rem] items-center 2xl:min-w-[16rem] gap-2.5">
                  <CableFace description={cable.description} size={32} />
                  <span className="min-w-0 break-words leading-snug">{cable.description}</span>
                </span>
              </Td>
              <Td className="whitespace-nowrap">{cable.voltage || '—'}</Td>
              <Td className="whitespace-nowrap">{cable.display.conductor || '—'}</Td>
              <Td numeric className="whitespace-nowrap">{formatCatalogSize(cable.display.conductorSize)}</Td>
              <Td numeric className="whitespace-nowrap">{formatCatalogCores(cable.display.cores)}</Td>
              <Td className="whitespace-nowrap">{cable.display.standard || '—'}</Td>
              <Td className="whitespace-nowrap">
                <span className="flex items-center justify-end gap-1">{actions(cable)}</span>
              </Td>
            </tr>
          ))}
        </TBody>
      </Table>
    );
  }

  return (
    <>
    <label className="mb-2 inline-flex min-h-10 items-center gap-2 text-[14px] font-medium text-ink">
      <input type="checkbox" checked={allSelected} onChange={(e) => onSelectPage(e.target.checked)} />
      Select all on this page
    </label>
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {cables.map((cable) => (
        <article key={cable.materialNumber} className="eq-panel eq-panel-pad flex min-w-0 flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <CableFace description={cable.description} size={56} />
            {checkbox(cable)}
          </div>
          <div className="min-w-0">
            <button type="button" className="eq-link" onClick={() => onView(cable)}>
              {cable.materialNumber}
            </button>
            <p className="mt-0.5 break-words text-[13px] leading-snug text-ink">{cable.description}</p>
          </div>
          <dl className="space-y-1.5 text-[13px]">
            {(
              [
                ['Voltage', cable.voltage || '—'],
                ['Conductor', cable.display.conductor || '—'],
                ['Size', formatCatalogSize(cable.display.conductorSize)],
                ['Cores', formatCatalogCores(cable.display.cores)],
                ['Standard', cable.display.standard || '—'],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3">
                <dt className="text-muted">{label}</dt>
                <dd className="min-w-0 break-words text-end font-semibold text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-auto flex flex-wrap items-center gap-2">
            {addButton(cable)}
            <Button variant="tertiary" size="sm" leadingIcon={Eye} aria-label={`View ${cable.materialNumber}`} onClick={() => onView(cable)}>
              View
            </Button>
            <Button variant="tertiary" size="sm" leadingIcon={FileText} aria-label={`Technical Data Sheet for ${cable.materialNumber}`} onClick={() => onTds(cable.materialNumber)}>
              TDS
            </Button>
          </div>
        </article>
      ))}
    </div>
    </>
  );
}

/** Rows per page and the page numbers under the list. */
export function CatalogPager({
  page,
  pageCount,
  pageSize,
  onPage,
  onPageSize,
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  return (
    <div className="eq-panel flex flex-wrap items-center justify-between gap-3 px-[18px] py-3 text-[13px] text-muted">
      <label className="inline-flex items-center gap-2">
        Rows per page
        <select className="eq-input !h-9 !py-1" value={String(pageSize)} onChange={(e) => onPageSize(Number(e.target.value))}>
          {CUSTOMER_CATALOG_PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      <nav className="flex flex-wrap items-center gap-2" aria-label="Pagination">
        <Button variant="tertiary" size="sm" disabled={page <= 1} onClick={() => onPage(Math.max(1, page - 1))} aria-label="Previous page">
          Previous
        </Button>
        <span className="tabular-nums">Page {page} of {Math.max(1, pageCount)}</span>
        <Button variant="tertiary" size="sm" disabled={page >= pageCount} onClick={() => onPage(Math.min(pageCount, page + 1))} aria-label="Next page">
          Next
        </Button>
      </nav>
    </div>
  );
}
