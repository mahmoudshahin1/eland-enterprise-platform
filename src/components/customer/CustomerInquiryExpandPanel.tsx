import React from 'react';
import { FileText } from 'lucide-react';
import { quotationRef } from '../../domain/documentNumbers';
import { displayInquiryNumber, portalCanceledSubtitle, portalInquiryEditable } from '../../domain/inquiryPortalLifecycle';
import { inquiryKpiBucketLabel, inquiryKpiBucketOf } from '../../domain/customerListKpi';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { Badge, Button, VersionLabel } from '../ui';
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
import { ExpandField, InquiryStatusBadge } from './CustomerInquiryListParts';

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
    <div className="m-3 eq-panel eq-panel-pad space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 text-brand-600 shrink-0" />
          <p className="font-mono font-bold text-brand-800">{displayInquiryNumber(inquiry)}</p>
          <VersionLabel version={inquiry} />
          <InquiryStatusBadge
            label={inquiryKpiBucketLabel(panelBucket)}
            tone={inquiryBucketTone(panelBucket)}
            detail={portalCanceledSubtitle(inquiry.commercialMetadata)}
          />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={onCopy}>
            Copy
          </Button>
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={onOpen}>
              Edit
            </Button>
          )}
          {/* Item 10.2: the page's one primary action is in its ActionBar; Open here is secondary. */}
          <Button variant="secondary" size="sm" onClick={onOpen}>
            Open
          </Button>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <ExpandField label="Project Name" value={inquiry.projectName || '—'} />
        <ExpandField label="Customer Reference" value={inquiry.customerReference || '—'} />
        <ExpandField label="Destination" value={destination} />
        <ExpandField label="Required Quotation Date" value={formatCustomerListDate(inquiry.requestedDeliveryDate)} />
        <ExpandField label="Remarks" value={inquiry.notes || '—'} className="sm:col-span-2" />
      </div>

      <ol className="flex flex-wrap items-center gap-2 text-[11px]">
        {timeline.map((step, index) => (
          <li key={step.id} className="flex items-center gap-2">
            {index > 0 && <span className="text-slate-300">—</span>}
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 font-semibold ${
                step.state === 'complete'
                  ? 'bg-brand-50 text-brand-700'
                  : step.state === 'current'
                    ? 'bg-brand-600 text-white'
                    : 'bg-slate-100 text-slate-400'
              }`}
            >
              {step.label}
            </span>
          </li>
        ))}
      </ol>

      {quotation?.quotationNumber ? (
        <p className="text-xs text-slate-600">
          Quotation <span className="font-mono font-semibold">{quotationRef(quotation as never)}</span>
        </p>
      ) : null}

      <div>
        <p className="text-xs font-bold text-slate-700 mb-2">Cable Items ({lines.length})</p>
        {lines.length === 0 ? (
          <p className="text-xs text-slate-500">No cable lines yet. Open the inquiry to add a cable configuration.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="text-start py-1.5 pr-3 font-semibold">#</th>
                  <th className="text-start py-1.5 pr-3 font-semibold">Product Description</th>
                  <th className="text-start py-1.5 pr-3 font-semibold">Quantity</th>
                  <th className="text-start py-1.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3">{line.lineNumber}</td>
                    <td className="py-2 pr-3 text-slate-800">{line.cableDescription || '—'}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatCustomerQuantityMeters(lineQuantityMeters(line))}</td>
                    <td className="py-2">
                      <Badge tone={customerFacingInquiryStatusTone(line.status || 'DRAFT')}>
                        {customerFacingLineStatusLabel(line.status)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
