import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { V2_CUSTOMER_INQUIRIES_PATH } from '../../../app/shellRoutes';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  PermissionState,
  StatusBadge,
  Stepper,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '../../ui';
import { formatInquiryStatus, type CommercialInquiryDto } from '../../../services/commercialInquiryApiService';
import {
  customerInquiryJourneySteps,
  customerSafeLineSummary,
  formatCustomerInquiryDate,
  formatInquiryProcessLabel,
  readInquiryProcessCode,
} from './v2CustomerInquiryPresentation';
import type { V2CustomerLoadState } from './v2CustomerLoadState';

/**
 * V2 customer inquiry detail (read-only fallback while the workspace loads or cannot open): shared
 * PageHeader, then facts, journey and lines. It has no actions, so no ActionBar.
 */
export function V2CustomerInquiryDetailView(props: {
  loadState: V2CustomerLoadState;
  errorMessage?: string;
  inquiry: CommercialInquiryDto | null;
}) {
  const navigate = useNavigate();
  if (props.loadState === 'loading') {
    return <LoadingState text="Loading inquiry…" />;
  }
  if (props.loadState === 'unauthorized') {
    return <PermissionState moduleName="Inquiry" requiredRole="customer" />;
  }
  if (props.loadState === 'forbidden') {
    return (
      <PermissionState
        moduleName="this inquiry"
        requiredRole="own-account customer"
        userLabel="Your account"
      />
    );
  }
  if (props.loadState === 'not_found') {
    return (
      <ErrorState
        kind="error"
        title="Inquiry not found"
        message={props.errorMessage || 'No inquiry exists for this link, or it is not visible to your account.'}
        next="Return to My Inquiries and open a row from your list."
      />
    );
  }
  if (props.loadState === 'error') {
    return (
      <ErrorState
        kind="error"
        title="Unable to open inquiry"
        message={props.errorMessage || 'The inquiry request failed.'}
        next="Retry from My Inquiries. Owner: Energya commercial support."
      />
    );
  }

  const inquiry = props.inquiry;
  if (!inquiry) {
    return <EmptyState title="Inquiry not available" hint="Return to My Inquiries." />;
  }

  const processCode = readInquiryProcessCode(inquiry);
  const lines = (inquiry.lines || []).map(customerSafeLineSummary);
  const steps = customerInquiryJourneySteps(inquiry);

  return (
    <div className="space-y-6">
      <div>
        <Link
          to={V2_CUSTOMER_INQUIRIES_PATH}
          className="text-sm font-semibold text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 rounded-none"
        >
          Back to My Inquiries
        </Link>
      </div>

      <PageHeader
        className="mb-0"
        breadcrumbs={[{ label: 'My Inquiries', onClick: () => navigate(V2_CUSTOMER_INQUIRIES_PATH) }, { label: 'Inquiry' }]}
        title={inquiry.inquiryNumber}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={inquiry.status} label={formatInquiryStatus(inquiry.status)} />
            <Badge tone="info">
              <span className="sr-only">Process (read-only): </span>
              {formatInquiryProcessLabel(processCode)}
            </Badge>
          </span>
        }
      />

      <section aria-label="Inquiry facts">
        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
          <div>
            <dt className="text-xs font-semibold text-slate-500">Date</dt>
            <dd>{formatCustomerInquiryDate(inquiry.inquiryDate)}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-slate-500">Project</dt>
            <dd>{inquiry.projectName || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-slate-500">Your reference</dt>
            <dd>{inquiry.customerReference || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-slate-500">Currency</dt>
            <dd>{inquiry.currency || '—'}</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="v2-inq-journey-heading" className="space-y-2">
        <h2 id="v2-inq-journey-heading" className="font-display text-lg font-bold text-slate-900">
          Journey
        </h2>
        <p className="text-sm text-slate-600">
          Cable → configure → cutting → drum → shipment → submit. Energya assigns process automatically.
        </p>
        <Stepper steps={steps} />
      </section>

      <section aria-labelledby="v2-inq-overview-heading">
        <h2 id="v2-inq-overview-heading" className="font-display text-lg font-bold text-slate-900 mb-3">
          Overview
        </h2>
        <Card>
          <p className="text-sm text-slate-700">
            {inquiry.notes || inquiry.projectName || 'This inquiry is saved. Configuration, cutting, drums, shipment, quotation, and commitment will mount on this workspace in later increments.'}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Incoterm {inquiry.incoterms || '—'} · Delivery {inquiry.deliveryTerms || '—'}
          </p>
        </Card>
      </section>

      <section aria-labelledby="v2-inq-lines-heading">
        <h2 id="v2-inq-lines-heading" className="font-display text-lg font-bold text-slate-900 mb-3">
          Inquiry lines
        </h2>
        {lines.length === 0 ? (
          <EmptyState
            title="No cable lines yet"
            hint="Cable configuration will add lines in a later increment."
          />
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Line</Th>
                <Th>Description</Th>
                <Th>Quantity</Th>
                <Th>Length (m)</Th>
              </Tr>
            </THead>
            <TBody>
              {lines.map((line) => (
                <Tr key={line.id}>
                  <Td>{line.lineNumber}</Td>
                  <Td>{line.description}</Td>
                  <Td>{line.quantity}</Td>
                  <Td>{line.lengthMeters}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </section>

      <section aria-labelledby="v2-inq-next-heading" className="space-y-3">
        <h2 id="v2-inq-next-heading" className="font-display text-lg font-bold text-slate-900">
          Workspace
        </h2>
        <Card>
          <p className="text-sm text-slate-700">
            Continue this inquiry in the customer workspace: search an existing cable, configure, set cutting and drum
            plans, then submit for automatic quotation processing.
          </p>
        </Card>
      </section>
    </div>
  );
}
