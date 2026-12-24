import React from 'react';
import { Filter } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { QueueViewToggle, useQueueView } from '../technical-office/QueueViewToggle';
import { CUSTOMER_HOME_PATH } from '../../app/shellRoutes';
import { Button, Drawer, EmptyState, ErrorState, LoadingState, PageHeader } from '../ui';
import { CustomerActionBar } from './CustomerActionBar';
import { CustomerListKpiStrip } from './CustomerListKpiStrip';
import { INQUIRY_KPI_CARDS, QUOTATION_KPI_CARDS } from '../../domain/customerListKpi';
import { useCustomerInquiryList, type CustomerInquiryListProps } from './useCustomerInquiryList';
import { CustomerInquiryListFilters, CustomerInquiryListFooter } from './CustomerInquiryListControls';
import { CustomerInquiryCards } from './CustomerInquiryCards';
import { CustomerInquiryTable } from './CustomerInquiryTable';
import { CustomerQuotationCards, CustomerQuotationTable } from './CustomerQuotationListViews';

// The register's pieces live in their own files (item 10.6); these re-exports keep older imports working.
export { useCustomerInquiryList } from './useCustomerInquiryList';
export type { CustomerInquiryListProps } from './useCustomerInquiryList';

/**
 * Customer Inquiry / Quotation register (item 10): the shared PageHeader, the shared ActionBar with one
 * primary action (New Inquiry; exports sit in its "More actions" menu), the KPI strip, then the list.
 * State and loading live in useCustomerInquiryList; the views are split into files in this folder.
 */
export const CustomerInquiryList: React.FC<CustomerInquiryListProps> = (props) => {
  const list = useCustomerInquiryList(props);
  const navigate = useNavigate();
  const { tab, loading, creating, error, inquiryRows, quotationRows, inquiryKpis, quotationKpis, statusFilter, filtersActive } =
    list;
  // Item 2: the register always opens on the table; cards are a choice that is not remembered.
  // Items 2 and 11: the shared toggle opens on the table on every visit and stores nothing.
  const [viewMode, setViewMode] = useQueueView();

  const filterControls = <CustomerInquiryListFilters list={list} />;
  const activeKpis = tab === 'quotations' ? quotationKpis : inquiryKpis;
  const activeCards = tab === 'quotations' ? QUOTATION_KPI_CARDS : INQUIRY_KPI_CARDS;

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        breadcrumbs={[{ label: 'Home', onClick: () => navigate(CUSTOMER_HOME_PATH) }, { label: 'Inquiry / Quotation' }]}
        title="Inquiry / Quotation"
        description="Create new inquiries, track your quotations and request updates."
      />

      <CustomerActionBar
        title="Next step"
        testId="customer-inquiry-list-actions"
        actions={[
          {
            id: 'new-inquiry',
            label: creating ? 'Creating…' : 'New Inquiry',
            kind: 'primary',
            disabled: creating,
            onClick: () => void list.handleCreate(),
          },
          {
            id: 'inquiries-export-csv',
            label: 'Export CSV',
            inMenu: true,
            hidden: !(tab === 'inquiries' && inquiryRows.length > 0),
            onClick: list.handleExportCsv,
          },
          {
            id: 'quotations-export-excel',
            label: 'Export Excel',
            inMenu: true,
            hidden: !(tab === 'quotations' && quotationRows.length > 0),
            onClick: list.handleExportQuotationsExcel,
          },
        ]}
      />

      <div className="min-w-0 overflow-hidden space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-1">
          <div className="flex items-center gap-2" role="tablist">
            {(['inquiries', 'quotations'] as const).map((id) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => list.switchTab(id)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2.5 -mb-px text-sm font-semibold border-b-2 transition-colors ${
                    active
                      ? 'border-accent-500 text-brand-500 font-bold bg-transparent'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>{id === 'inquiries' ? 'Inquiries' : 'Quotations'}</span>
                  <span className="text-xs font-normal text-slate-400">
                    ({id === 'inquiries' ? inquiryKpis.total : quotationKpis.total})
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <Button
              className="lg:hidden"
              variant="secondary"
              size="sm"
              leadingIcon={Filter}
              onClick={() => list.setFilterDrawerOpen(true)}
            >
              Filters
            </Button>
            <QueueViewToggle value={viewMode} onChange={setViewMode} label="Inquiries view" />
          </div>
        </div>

        <div className="eq-panel eq-panel-pad hidden lg:block">
          <div>{filterControls}</div>
          {filtersActive ? (
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-end">
              <button
                type="button"
                onClick={list.clearFilters}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
              >
                Clear filters
              </button>
            </div>
          ) : null}
        </div>

        <CustomerListKpiStrip
          cards={activeCards}
          total={activeKpis.total}
          buckets={activeKpis.buckets}
          selected={statusFilter}
          onSelect={list.handleKpi}
        />

        {/* Item 10.5: the shared error piece says what went wrong in plain words. */}
        {error && !loading && (
          <ErrorState title="Something went wrong" message={error} next="Try again. If it keeps happening, contact Energya support." />
        )}

        <div className="eq-panel overflow-hidden">
          {loading && (
            <LoadingState inline text={tab === 'quotations' ? 'Loading quotations…' : 'Loading inquiries…'} className="justify-center py-14" />
          )}

          {!loading && tab === 'inquiries' && inquiryRows.length === 0 && (
            <EmptyState
              className="m-4"
              title="No inquiries yet"
              hint={
                filtersActive ? (
                  'Try clearing your search or status filters.'
                ) : (
                  <>
                    Start your first cable inquiry and our team will guide you through the process. Choose{' '}
                    <strong>New Inquiry</strong> above to begin.
                  </>
                )
              }
            />
          )}

          {!loading && tab === 'quotations' && quotationRows.length === 0 && (
            <EmptyState
              className="m-4"
              title="No quotations available yet."
              hint="Quotations will appear here once your inquiry has completed the required process."
            />
          )}

          {!loading && tab === 'inquiries' && inquiryRows.length > 0 && (
            viewMode === 'cards' ? <CustomerInquiryCards list={list} /> : <CustomerInquiryTable list={list} />
          )}

          {!loading && tab === 'quotations' && quotationRows.length > 0 && (
            viewMode === 'cards' ? <CustomerQuotationCards list={list} /> : <CustomerQuotationTable list={list} />
          )}

          {!loading && (tab === 'inquiries' ? inquiryRows.length > 0 : quotationRows.length > 0) && (
            <CustomerInquiryListFooter list={list} />
          )}
        </div>
      </div>

      <Drawer
        open={list.filterDrawerOpen}
        onClose={() => list.setFilterDrawerOpen(false)}
        title="Filters"
        footer={
          <div className="flex w-full justify-between gap-2">
            <Button variant="tertiary" size="sm" onClick={list.clearFilters}>
              Clear
            </Button>
            <Button variant="primary" size="sm" onClick={() => list.setFilterDrawerOpen(false)}>
              Apply
            </Button>
          </div>
        }
      >
        {filterControls}
      </Drawer>
    </div>
  );
};
