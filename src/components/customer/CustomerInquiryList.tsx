import { Download, Plus } from 'lucide-react';
import React from 'react';
import { Filter } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { QueueViewToggle, useQueueView } from '../technical-office/QueueViewToggle';
import { CUSTOMER_HOME_PATH } from '../../app/shellRoutes';
import { Button, Drawer, EmptyState, ErrorState, LoadingState, PageHeader, Tabs } from '../ui';
import { CustomerActionBar } from './CustomerActionBar';
import { CustomerListKpiStrip } from './CustomerListKpiStrip';
import { INQUIRY_KPI_CARDS, QUOTATION_KPI_CARDS } from '../../domain/customerListKpi';
import { useCustomerInquiryList, type CustomerInquiryListProps } from './useCustomerInquiryList';
import { CustomerInquiryListFilters, CustomerInquiryListFooter } from './CustomerInquiryListControls';
import { CustomerInquiryCards } from './CustomerInquiryCards';
import { CustomerInquiryTable } from './CustomerInquiryTable';
import { usePhoneWidth } from './usePhoneWidth';
import { CustomerQuotationCards, CustomerQuotationTable } from './CustomerQuotationListViews';

// The register's pieces live in their own files (item 10.6); these re-exports keep older imports working.
export { useCustomerInquiryList } from './useCustomerInquiryList';
export type { CustomerInquiryListProps } from './useCustomerInquiryList';

const TabLabel = ({ text, count }: { text: string; count: number }) => (
  <>
    {text}
    <span className="rounded-chip bg-brand-50 px-2 text-[12px] font-semibold text-muted">{count}</span>
  </>
);

/**
 * Customer Inquiry / Quotation register (item 10): the shared PageHeader with its one primary action (New
 * Inquiry) and the exports, the tabs, the key figures, the filters, then the list.
 * State and loading live in useCustomerInquiryList; the views are split into files in this folder.
 */
export const CustomerInquiryList: React.FC<CustomerInquiryListProps> = (props) => {
  const list = useCustomerInquiryList(props);
  const navigate = useNavigate();
  const { tab, loading, creating, error, inquiryRows, quotationRows, inquiryKpis, quotationKpis, statusFilter, filtersActive } =
    list;
  // Item 2: the register always opens on the table; cards are a choice that is not remembered.
  // Items 2 and 11: the shared toggle opens on the table on every visit and stores nothing.
  const [chosenView, setViewMode] = useQueueView();
  // A phone has no room for the wide table: it shows the cards.
  const phone = usePhoneWidth();
  const viewMode = phone ? 'cards' : chosenView;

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
        actions={
          <CustomerActionBar
            inHeader
            title="Next step"
            testId="customer-inquiry-list-actions"
            actions={[
              {
                id: 'new-inquiry',
                label: creating ? 'Creating…' : 'New Inquiry',
                kind: 'primary',
                icon: Plus,
                disabled: creating,
                onClick: () => void list.handleCreate(),
              },
              { id: 'register-filters', label: 'Filters', icon: Filter, onClick: () => list.setFilterDrawerOpen(true) },
              {
                id: 'inquiries-export-csv',
                label: 'Export CSV',
                icon: Download,
                hidden: !(tab === 'inquiries' && inquiryRows.length > 0),
                onClick: list.handleExportCsv,
              },
              {
                id: 'inquiries-export-excel',
                label: 'Export Excel',
                icon: Download,
                hidden: !(tab === 'inquiries' && inquiryRows.length > 0),
                onClick: list.handleExportInquiriesExcel,
              },
              {
                id: 'quotations-export-excel',
                label: 'Export Excel',
                icon: Download,
                hidden: !(tab === 'quotations' && quotationRows.length > 0),
                onClick: list.handleExportQuotationsExcel,
              },
            ]}
          />
        }
      />

      <div className="min-w-0 space-y-4">
        <Tabs
          label="Inquiries and quotations"
          activeId={tab}
          onChange={(id) => list.switchTab(id as typeof tab)}
          items={[
            { id: 'inquiries', label: <TabLabel text="Inquiries" count={inquiryKpis.total} /> },
            { id: 'quotations', label: <TabLabel text="Quotations" count={quotationKpis.total} /> },
          ]}
        />

        <CustomerListKpiStrip
          cards={activeCards}
          total={activeKpis.total}
          buckets={activeKpis.buckets}
          selected={statusFilter}
          onSelect={list.handleKpi}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 lg:hidden">
          <Button variant="secondary" size="sm" leadingIcon={Filter} onClick={() => list.setFilterDrawerOpen(true)}>
            Filters
          </Button>
          {phone ? null : <QueueViewToggle value={viewMode} onChange={setViewMode} label="Inquiries view" />}
        </div>

        <div className="eq-panel eq-panel-pad hidden lg:block">
          {filterControls}
          <div className="mt-3 flex items-center justify-between gap-3">
            <QueueViewToggle value={viewMode} onChange={setViewMode} label="Inquiries view" />
            <Button variant="secondary" size="sm" onClick={list.clearFilters} disabled={!filtersActive}>
              Clear filters
            </Button>
          </div>
        </div>

        {/* Item 10.5: the shared error piece says what went wrong in plain words. */}
        {error && !loading && (
          <ErrorState title="Something went wrong" message={error} next="Try again. If it keeps happening, contact Energya support." />
        )}

        {/* The table brings its own card; only its loading and empty states and the footer stand on their own. */}
        <div className="space-y-3">
          {loading && (
            <LoadingState inline text={tab === 'quotations' ? 'Loading quotations…' : 'Loading inquiries…'} className="eq-panel justify-center py-14" />
          )}

          {!loading && tab === 'inquiries' && inquiryRows.length === 0 && (
            <EmptyState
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
        <CustomerInquiryListFilters list={list} stacked />
      </Drawer>
    </div>
  );
};
