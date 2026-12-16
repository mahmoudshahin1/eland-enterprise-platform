import React, { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { shouldOpenOnRowClick } from '../../ui/rowClick';
import { v2CustomerInquiryDetailPath } from '../../../app/shellRoutes';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  PageHeader,
  PermissionState,
  Select,
  StatusBadge,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '../../ui';
import { CustomerActionBar } from '../../customer/CustomerActionBar';
import type { CommercialInquiryDto } from '../../../services/commercialInquiryApiService';
import { customerInquiryListRow } from './v2CustomerInquiryPresentation';
import type { V2CustomerLoadState } from './v2CustomerLoadState';

/**
 * V2 customer inquiry list (item 10): shared PageHeader, the shared ActionBar with New Inquiry as its one
 * primary action, the filters, then the table. Rows open on a click outside their controls.
 */
export function V2CustomerInquiryListView(props: {
  loadState: V2CustomerLoadState;
  errorMessage?: string;
  rows: CommercialInquiryDto[];
  total: number;
  page: number;
  pageSize: number;
  search: string;
  status: string;
  creating: boolean;
  createError?: string;
  projectName: string;
  customerReference: string;
  onSearchChange: (value: string) => void;
  onStatusChange: (value: string) => void;
  onApplyFilters: () => void;
  onPageChange: (page: number) => void;
  onProjectNameChange: (value: string) => void;
  onCustomerReferenceChange: (value: string) => void;
  onCreate: () => void;
}) {
  const navigate = useNavigate();
  const pageCount = Math.max(1, Math.ceil(props.total / props.pageSize));
  const rows = useMemo(() => props.rows.map(customerInquiryListRow), [props.rows]);

  if (props.loadState === 'unauthorized') {
    return <PermissionState moduleName="My Inquiries" requiredRole="customer" />;
  }
  if (props.loadState === 'forbidden') {
    return <PermissionState moduleName="My Inquiries" requiredRole="customer" />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title="My Inquiries"
        description="Inquiries for your account. Process is assigned by Energya and cannot be selected here."
      />

      {/* Item 10.2: New Inquiry is the one primary action; it uses the optional fields of the card below. */}
      <CustomerActionBar
        title="Next step"
        testId="v2-customer-inquiry-list-actions"
        actions={[
          {
            id: 'new-inquiry',
            label: props.creating ? 'Creating…' : 'New Inquiry',
            kind: 'primary',
            disabled: props.creating,
            onClick: props.onCreate,
          },
        ]}
      />

      <Card title="New Inquiry" subtitle="Energya assigns VIP Fast Track or Standard after create. You do not choose the process.">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Project name" htmlFor="v2-inq-project" hint="Optional">
            <Input
              id="v2-inq-project"
              value={props.projectName}
              onChange={(e) => props.onProjectNameChange(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <Field label="Your reference" htmlFor="v2-inq-ref" hint="Optional">
            <Input
              id="v2-inq-ref"
              value={props.customerReference}
              onChange={(e) => props.onCustomerReferenceChange(e.target.value)}
              autoComplete="off"
            />
          </Field>
        </div>
        <p className="mt-3 text-xs text-slate-500">Fill in the optional fields, then choose New Inquiry above.</p>
        {props.createError ? (
          <div className="mt-3">
            <ErrorState
              kind="error"
              title="Unable to create inquiry"
              message={props.createError}
              next="Check that you are signed in as a customer, then try again."
            />
          </div>
        ) : null}
      </Card>

      <form
        className="grid grid-cols-1 md:grid-cols-3 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          props.onApplyFilters();
        }}
      >
        <Field label="Search" htmlFor="v2-inq-search">
          <Input
            id="v2-inq-search"
            value={props.search}
            onChange={(e) => props.onSearchChange(e.target.value)}
            placeholder="Inquiry number, project, or reference"
          />
        </Field>
        <Field label="Status" htmlFor="v2-inq-status">
          <Select id="v2-inq-status" value={props.status} onChange={(e) => props.onStatusChange(e.target.value)}>
            <option value="">All statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="UNDER_REVIEW">Under review</option>
            <option value="ENGINEERING_REVIEW">Engineering review</option>
            <option value="QUOTED">Quoted</option>
            <option value="CLOSED">Closed</option>
            <option value="CANCELLED">Canceled</option>
          </Select>
        </Field>
        <div className="flex items-end">
          <Button variant="secondary" type="submit">
            Apply filters
          </Button>
        </div>
      </form>

      {props.loadState === 'loading' ? <LoadingState text="Loading inquiries…" /> : null}

      {props.loadState === 'error' ? (
        <ErrorState
          kind="error"
          title="Unable to load inquiries"
          message={props.errorMessage || 'The inquiry list request failed.'}
          next="Retry filters, or return to the dashboard. Owner: Energya commercial support."
        />
      ) : null}

      {props.loadState === 'empty' || (props.loadState === 'ready' && rows.length === 0) ? (
        <EmptyState title="No inquiries match" hint="Create an inquiry or clear filters." />
      ) : null}

      {props.loadState === 'ready' && rows.length > 0 ? (
        <>
          <Table>
            <THead>
              <Tr>
                <Th>Inquiry number</Th>
                <Th>Date</Th>
                <Th>Status</Th>
                <Th>Process</Th>
                <Th>Summary</Th>
                <Th>Lines</Th>
                <Th>Commercial state</Th>
              </Tr>
            </THead>
            <TBody>
              {rows.map((row) => (
                <Tr
                  key={row.id}
                  tabIndex={0}
                  // Phase 6: a click anywhere on the row opens the inquiry.
                  className="cursor-pointer"
                  onClick={(event) => {
                    if (shouldOpenOnRowClick(event)) navigate(v2CustomerInquiryDetailPath(row.id));
                  }}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && event.key === 'Enter') navigate(v2CustomerInquiryDetailPath(row.id));
                  }}
                >
                  <Td>
                    <Link
                      to={v2CustomerInquiryDetailPath(row.id)}
                      className="font-mono font-semibold text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 rounded-none"
                    >
                      {row.inquiryNumber}
                    </Link>
                  </Td>
                  <Td>{row.date}</Td>
                  <Td>
                    <StatusBadge status={row.status} label={row.statusLabel} />
                  </Td>
                  <Td>
                    <Badge tone="info">{row.processLabel}</Badge>
                  </Td>
                  <Td>{row.summary}</Td>
                  <Td>{row.lineCount}</Td>
                  <Td>{row.commercialState}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
            <p>
              Showing {rows.length} of {props.total} · Page {props.page} of {pageCount}
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
                disabled={props.page <= 1}
                onClick={() => props.onPageChange(props.page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                disabled={props.page >= pageCount}
                onClick={() => props.onPageChange(props.page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
