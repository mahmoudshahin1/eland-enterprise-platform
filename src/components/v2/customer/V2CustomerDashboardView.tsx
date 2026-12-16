import React from 'react';
import { Link } from 'react-router-dom';
import { inquiryCardLead } from '../../inquiry-quotation/inquiryCardLead';
import { V2_CUSTOMER_INQUIRIES_PATH, v2CustomerInquiryDetailPath } from '../../../app/shellRoutes';
import { actionButtonClass } from '../../ui/ActionBar';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  PermissionState,
  StatCard,
  StatusBadge,
} from '../../ui';
import { CustomerActionBar } from '../../customer/CustomerActionBar';
import type { CommercialInquiryDto } from '../../../services/commercialInquiryApiService';
import { customerInquiryListRow } from './v2CustomerInquiryPresentation';
import type { V2CustomerLoadState } from './v2CustomerLoadState';

/**
 * V2 customer dashboard (item 10): shared PageHeader, the shared ActionBar with New Inquiry as its one
 * primary action (My Inquiries is a secondary link), the KPI strip, then the recent inquiries.
 */
export function V2CustomerDashboardView(props: {
  greetingName: string;
  loadState: V2CustomerLoadState;
  errorMessage?: string;
  total: number;
  draftTotal: number;
  submittedTotal: number;
  quotedTotal: number;
  recent: CommercialInquiryDto[];
  onCreate?: () => void;
  creating?: boolean;
}) {
  if (props.loadState === 'unauthorized') {
    return <PermissionState moduleName="Customer dashboard" requiredRole="customer" />;
  }
  if (props.loadState === 'forbidden') {
    return <PermissionState moduleName="Customer dashboard" requiredRole="customer" />;
  }
  if (props.loadState === 'error') {
    return (
      <ErrorState
        kind="error"
        title="Unable to load your inquiries"
        message={props.errorMessage || 'The inquiry service did not return your dashboard data.'}
        next="Retry, or open Current version if the problem continues. Owner: Energya commercial support."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title="Dashboard"
        description={`Welcome back${props.greetingName ? `, ${props.greetingName}` : ''}. Track inquiries Energya is processing for your account.`}
      />

      <CustomerActionBar
        title="Next step"
        testId="v2-customer-dashboard-actions"
        actions={[
          {
            id: 'new-inquiry',
            label: props.creating ? 'Creating…' : 'New Inquiry',
            kind: 'primary',
            disabled: props.creating,
            onClick: props.onCreate,
          },
          {
            id: 'my-inquiries',
            label: 'My Inquiries',
            render: (
              <Link to={V2_CUSTOMER_INQUIRIES_PATH} className={actionButtonClass('secondary')}>
                My Inquiries
              </Link>
            ),
          },
        ]}
      />

      {props.loadState === 'loading' ? (
        <LoadingState text="Loading your inquiries…" />
      ) : (
        <>
          <section aria-label="Inquiry summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <StatCard label="My inquiries" value={props.total} />
            <StatCard label="Draft" value={props.draftTotal} />
            <StatCard label="Submitted" value={props.submittedTotal} />
            <StatCard label="Quoted" value={props.quotedTotal} />
          </section>

          {props.recent.length === 0 ? (
            <EmptyState
              title="No inquiries yet"
              hint="Create an inquiry to start configuration, cutting, and quotation with Energya."
            />
          ) : (
            <Card title="Recent inquiries" subtitle="Your most recently updated inquiries.">
              <ul className="divide-y divide-slate-100">
                {props.recent.map((inquiry) => {
                  const row = customerInquiryListRow(inquiry);
                  // Item 9.1: each entry leads with value, drums and length; number and status sit under it.
                  const lead = inquiryCardLead(inquiry);
                  return (
                    <li key={inquiry.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                      <p className="text-[15px] font-semibold text-slate-900 tabular-nums">{lead.leadLine}</p>
                      {lead.materialLine || lead.descriptionLine ? (
                        <p className="text-xs text-slate-600 truncate">
                          {[lead.materialLine, lead.descriptionLine].filter(Boolean).join(' · ')}
                        </p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={v2CustomerInquiryDetailPath(inquiry.id)}
                          className="font-mono text-xs font-semibold text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 rounded-none"
                        >
                          {row.inquiryNumber}
                        </Link>
                        <StatusBadge status={row.status} label={row.statusLabel} stage={lead.stage} />
                        <Badge tone="info">{row.processLabel}</Badge>
                        <span className="text-xs text-slate-500 ms-auto">{row.date}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
