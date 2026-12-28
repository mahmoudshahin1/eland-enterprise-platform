import React from 'react';
import { quotationRef } from '../../domain/documentNumbers';
import { displayInquiryNumber, portalCanceledSubtitle, portalInquiryEditable } from '../../domain/inquiryPortalLifecycle';
import { inquiryKpiBucketLabel, inquiryKpiBucketOf } from '../../domain/customerListKpi';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { Badge, Button, Card, KeyFacts, Steps, Table, TBody, Td, Th, THead, VersionLabel } from '../ui';
import {
  customerFacingInquiryStatusTone,
  customerFacingLineStatusLabel,
  customerInquiryDestination,
  customerInquiryTimelineState,
  formatCustomerListDate,
  formatCustomerQuantityMeters,
  inquiryBucketTone,
  lineQuantityMeters,
} from './customerInquiryListPresentation';
import { InquiryStatusBadge } from './CustomerInquiryListParts';

/** The expanded row of the customer inquiry table: header facts, journey and cable items. */
export function InquiryExpandPanel({
  inquiry,
  onOpen,
  onCopy,
}: {
  inquiry: CommercialInquiryDto;
  onOpen: () => void;
  onCopy: () => void;
}) {
  const timeline = customerInquiryTimelineState(inquiry.status);
  const lines = inquiry.lines || [];
  const canEdit = portalInquiryEditable(inquiry);
  const destination = customerInquiryDestination(inquiry);
  const quotation = inquiry.quotations?.[0];
  const panelBucket = inquiryKpiBucketOf({
    status: inquiry.status,
    isCurrent: inquiry.isCurrent !== false,
    commercialMetadata: inquiry.commercialMetadata,
  });

  return (
    <div className="space-y-3 pb-2">
      <Card
        title={
          <span className="flex flex-wrap items-center gap-2">
            {displayInquiryNumber(inquiry)}
            <VersionLabel className="!font-sans" version={inquiry} />
            <InquiryStatusBadge
              label={inquiryKpiBucketLabel(panelBucket)}
              tone={inquiryBucketTone(panelBucket)}
              detail={portalCanceledSubtitle(inquiry.commercialMetadata)}
            />
          </span>
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onCopy}>
              Copy
            </Button>
            {canEdit && (
              <Button variant="secondary" size="sm" onClick={onOpen}>
                Edit
              </Button>
            )}
            {/* Item 10.2: the page's one primary action is New Inquiry; Open here is secondary. */}
            <Button variant="secondary" size="sm" onClick={onOpen}>
              Open
            </Button>
          </div>
        }
      >
        <KeyFacts
          label={`Details of ${displayInquiryNumber(inquiry)}`}
          facts={[
            { label: 'Project Name', value: inquiry.projectName || '—' },
            { label: 'Customer Reference', value: inquiry.customerReference || '—' },
            { label: 'Destination', value: destination },
            { label: 'Required Quotation Date', value: formatCustomerListDate(inquiry.requestedDeliveryDate) },
            { label: 'Remarks', value: inquiry.notes || '—' },
            ...(quotation?.quotationNumber ? [{ label: 'Quotation', value: quotationRef(quotation as never) }] : []),
          ]}
        />
        <Steps
          className="mt-5"
          label="Inquiry steps"
          items={timeline.map((step) => ({
            title: step.label,
            state: step.state === 'complete' ? 'done' : step.state === 'current' ? 'now' : 'todo',
          }))}
        />
      </Card>

      {lines.length === 0 ? (
        <p className="eq-muted px-1">No cable lines yet. Open the inquiry to add a cable configuration.</p>
      ) : (
        <section aria-label="Cable items" className="space-y-2">
          <h3 className="eq-h2">Cable Items ({lines.length})</h3>
          <Table>
            <THead>
              <tr>
                <Th>#</Th>
                <Th>Product Description</Th>
                <Th numeric>Quantity</Th>
                <Th>Status</Th>
              </tr>
            </THead>
            <TBody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <Td>{line.lineNumber}</Td>
                  <Td className="break-words">{line.cableDescription || '—'}</Td>
                  <Td numeric className="whitespace-nowrap">{formatCustomerQuantityMeters(lineQuantityMeters(line))}</Td>
                  <Td>
                    <Badge tone={customerFacingInquiryStatusTone(line.status || 'DRAFT')}>
                      {customerFacingLineStatusLabel(line.status)}
                    </Badge>
                  </Td>
                </tr>
              ))}
            </TBody>
          </Table>
        </section>
      )}
    </div>
  );
}
