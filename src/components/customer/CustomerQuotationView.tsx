import React, { useEffect, useState } from 'react';
import { customerOfferNumberLabel, issuedOfferNumber, offerFileStem } from '../../domain/quotationDraftNumber';
import { useAuth } from '../../context/AuthContext';
import type { V2QuotationDto } from '../../services/v2QuotationApiService';
import { fetchV2QuotationDocument, recordCustomerQuotationDecision } from '../../services/v2QuotationApiService';
import { sanitizeCustomerQuotation } from '../../services/customerInquiryJourneyService';
import { fetchCustomerFinancialOffer } from '../../services/customerFinancialOfferApiService';
import { CustomerFinancialOfferPanel } from './CustomerFinancialOfferPanel';
import type { CustomerFinancialOfferProjection } from '../../domain/financialOfferCustomerProjection';
import {
  listCustomerCommitments,
  type CustomerCommitmentDto,
} from '../../services/customerPortalApiService';
import { CustomerCommitmentPanel } from './CustomerCommitmentPanel';
import { Card, Badge, ErrorState, QuotationVersionLabel } from '../ui';
import { CustomerActionBar } from './CustomerActionBar';
import { Download, FileText } from 'lucide-react';

interface CustomerQuotationViewProps {
  inquiryId: string;
  quotation: V2QuotationDto;
  onUpdated?: () => void;
  /**
   * False on the customer inquiry screen: there the offer decision is on the screen's ActionBar (Accept
   * Offer is its one primary action), only while the offer waits for the decision.
   */
  showDecision?: boolean;
  /** The freight of the whole quotation, on top of the cables' prices (null when it has none). */
  freightTotal?: number | null;
}

/**
 * A section of the customer inquiry screen (its Quotation tab), not a page of its own: the page header
 * is the inquiry screen's shared PageHeader. Item 10: the version reads from QuotationVersionLabel, the
 * decision uses the shared ActionBar (Accept is its one primary action) and errors use ErrorState.
 */
export const CustomerQuotationView: React.FC<CustomerQuotationViewProps> = ({
  inquiryId,
  quotation,
  onUpdated,
  showDecision = true,
  freightTotal = null,
}) => {
  const { jwtToken } = useAuth();
  const view = sanitizeCustomerQuotation(quotation);
  const issued = Boolean(view.issuedAt || view.commercialOfferStatus === 'ISSUED');
  const [offer, setOffer] = useState<CustomerFinancialOfferProjection | null>(null);
  const [commitment, setCommitment] = useState<CustomerCommitmentDto | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!jwtToken) {
      setOffer(null);
      return;
    }
    let cancelled = false;
    void fetchCustomerFinancialOffer(jwtToken, inquiryId)
      .then((next) => {
        if (!cancelled) setOffer(next);
      })
      .catch(() => {
        if (!cancelled) setOffer(null);
      });
    return () => {
      cancelled = true;
    };
  }, [jwtToken, inquiryId]);

  useEffect(() => {
    if (!jwtToken || !issued) {
      setCommitment(null);
      return;
    }
    let cancelled = false;
    void listCustomerCommitments(jwtToken, { inquiryId })
      .then((rows) => {
        if (cancelled) return;
        setCommitment(rows.find((row) => row.quotationId === quotation.id) || rows[0] || null);
      })
      .catch(() => {
        if (!cancelled) setCommitment(null);
      });
    return () => {
      cancelled = true;
    };
  }, [jwtToken, inquiryId, quotation.id, issued]);

  const downloadFinalOffer = async () => {
    if (!jwtToken || downloadBusy) return;
    setDownloadBusy(true);
    setDownloadError(null);
    try {
      const blob = await fetchV2QuotationDocument(jwtToken, inquiryId);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      const issuedNumber = issuedOfferNumber(view);
      anchor.download = issuedNumber ? `${issuedNumber}-REV${view.versionNo ?? 0}.pdf` : `${offerFileStem(view, inquiryId)}.pdf`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Unable to download commercial offer PDF.');
    } finally {
      setDownloadBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-5 space-y-4 border border-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-brand-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Commercial Quotation</h3>
              <p className="text-[13px] text-muted">Technical and commercial offer — read only</p>
            </div>
          </div>
          {issued && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={downloadBusy}
                onClick={() => void downloadFinalOffer()}
                className="eq-btn2 min-h-[34px] px-3 text-[13px]"
              >
                <Download className="h-3.5 w-3.5" /> {downloadBusy ? 'Preparing...' : 'Export Final Commercial Offer PDF'}
              </button>
            </div>
          )}
        </div>
        {downloadError && (
          <ErrorState title="The commercial offer PDF could not be downloaded" message={downloadError} next="Try again in a moment." />
        )}

        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-[13px] text-muted">Quotation</p>
            {/* Item 10.3: the version reads from the shared label, not text built here. */}
            <p className="tabular-nums font-semibold inline-flex flex-wrap items-center gap-2">
              {customerOfferNumberLabel(view)}
              <QuotationVersionLabel className="!font-sans" quotation={view} />
            </p>
          </div>
          <div>
            <p className="text-[13px] text-muted">Status</p>
            <Badge tone="success">{view.commercialOfferStatus || view.status || 'DRAFT'}</Badge>
          </div>
          {view.issuedAt && (
            <div>
              <p className="text-[13px] text-muted">Issued</p>
              <p>{new Date(view.issuedAt).toLocaleDateString()}</p>
            </div>
          )}
          {issued && view.validUntil && (
            <div>
              <p className="text-[13px] text-muted">Valid until</p>
              <p>{new Date(view.validUntil).toLocaleDateString()}</p>
            </div>
          )}
          {(offer?.inquiryTotal != null || view.sellingPrice != null) && (
            <div>
              <p className="text-[13px] text-muted">Grand Total</p>
              <p className="tabular-nums font-semibold text-brand-800 whitespace-nowrap">
                {(() => {
                  const fromOffer = Number(String(offer?.inquiryTotal ?? '').replace(/,/g, ''));
                  const amount = Number.isFinite(fromOffer) && offer?.inquiryTotal
                    ? fromOffer
                    : Number(view.sellingPrice) + (freightTotal ?? 0);
                  return `${amount.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })} ${offer?.currency || ''}`.trim();
                })()}
              </p>
            </div>
          )}
        </div>

        {offer ? (
          <div className="border-t border-slate-100 pt-3">
            <CustomerFinancialOfferPanel offer={offer} />
          </div>
        ) : null}

        <div className="border-t border-slate-100 pt-3 space-y-2">
          <p className="text-[13px] font-semibold text-slate-700">Line items</p>
          {view.lines.map((line) => (
            <div key={line.id} className="rounded-panel border border-slate-100 p-3 text-[13px]">
              <div className="flex justify-between gap-2">
                <span className="font-medium text-slate-800">
                  Line {line.lineNumber}: {line.itemDescription}
                </span>
                {line.sellingPrice != null && (
                  <span className="tabular-nums text-brand-700">
                    {Number(line.sellingPrice).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </span>
                )}
              </div>
              {line.plannedLengthM != null && (
                <p className="text-muted mt-1">Planned length: {line.plannedLengthM} m</p>
              )}
            </div>
          ))}
        </div>

        {!issued && (
          <p className="text-[12px] text-muted">
            This quotation is prepared internally. You will see the issued commercial offer after Energya issues it.
          </p>
        )}
        <p className="text-[12px] text-muted">
          Internal calculation details (RM, G&amp;A, margin) are not shown in the customer portal.
        </p>
      </Card>

      {showDecision && issued && !view.customerDecision && (
        <Card className="p-5 border border-slate-200 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Your decision</h3>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason required for Reject or Clarification"
            className="w-full rounded-field border border-slate-200 px-3 py-2 text-sm"
            rows={2}
          />
          {/* Item 10.2: Accept is the one primary action; Reject and Request Clarification sit in "More actions". */}
          <CustomerActionBar
            title="Offer decision"
            testId="customer-quotation-decision"
            error={decisionError}
            actions={(['ACCEPT', 'REJECT', 'CLARIFICATION'] as const).map((decision) => ({
              id: `decision-${decision.toLowerCase()}`,
              label: decision === 'ACCEPT' ? 'Accept' : decision === 'REJECT' ? 'Reject' : 'Request Clarification',
              kind: decision === 'ACCEPT' ? ('primary' as const) : decision === 'REJECT' ? ('danger' as const) : ('secondary' as const),
              inMenu: decision !== 'ACCEPT',
              disabled: decisionBusy || !jwtToken,
              onClick: () => {
                if (!jwtToken) return;
                setDecisionBusy(true);
                setDecisionError(null);
                void recordCustomerQuotationDecision(jwtToken, inquiryId, {
                  decision,
                  reason: decision === 'ACCEPT' ? undefined : reason,
                })
                  .then(() => onUpdated?.())
                  .catch((err) => setDecisionError(err instanceof Error ? err.message : 'Decision failed'))
                  .finally(() => setDecisionBusy(false));
              },
            }))}
          />
        </Card>
      )}

      {issued && view.customerDecision ? (
        <p className="text-[13px] text-slate-600">
          Decision: <strong>{view.customerDecision}</strong>
          {view.customerDecisionReason ? ` — ${view.customerDecisionReason}` : ''}
        </p>
      ) : null}

      {issued && (
        <CustomerCommitmentPanel
          quotation={quotation}
          commitment={commitment}
          onCommitmentChanged={() => {
            onUpdated?.();
            if (!jwtToken) return;
            void listCustomerCommitments(jwtToken, { inquiryId }).then((rows) => {
              setCommitment(rows.find((row) => row.quotationId === quotation.id) || rows[0] || null);
            });
          }}
        />
      )}
    </div>
  );
};
