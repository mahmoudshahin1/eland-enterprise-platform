import React from 'react';
import { Link } from 'react-router-dom';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { LoadingState } from '../ui/LoadingState';
import { Row, RowList } from '../ui/Row';
import { rowTone, type RowTone } from '../ui/rowTone';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import { mapInquiryStatusLabel } from '../../services/customerInquiryJourneyService';
import type { V2InquiryDto } from '../../services/v2InquiryConfigurationApiService';

function formatInquiryDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** The chip and the edge colour of a row, by the inquiry's own status. */
function homeStatusLook(status: string): { badge: BadgeTone; row: RowTone } {
  const s = status.toUpperCase();
  if (s === 'QUOTED') return { badge: 'success', row: rowTone({ done: true }) };
  if (s === 'DRAFT' || s === 'CANCELLED' || s.includes('CLOSED')) return { badge: 'neutral', row: rowTone({}) };
  return { badge: 'info', row: rowTone({ active: true }) };
}

type CustomerHomeRecentInquiriesProps = {
  inquiries: V2InquiryDto[];
  loading: boolean;
  error: string | null;
  onViewAll: () => void;
  onCreate: () => void;
};

export function CustomerHomeRecentInquiries({
  inquiries,
  loading,
  error,
  onViewAll,
  onCreate,
}: CustomerHomeRecentInquiriesProps) {
  const recent = inquiries.slice(0, 5);

  return (
    <Card
      title="Recent Inquiries"
      action={
        <button type="button" onClick={onViewAll} className="eq-link text-[13px]">
          View All
        </button>
      }
    >
      {/* Item 10.5: the shared loading, error and empty pieces. */}
      {loading && <LoadingState inline text="Loading inquiries…" className="justify-center py-10" />}

      {error && !loading && (
        <ErrorState title="Your inquiries could not be loaded" message={error} next="Reload the page to try again." className="my-2" />
      )}

      {!loading && !error && recent.length === 0 && (
        <EmptyState
          title="No inquiries yet."
          
          hint={
            <button type="button" onClick={onCreate} className="eq-link mt-2 text-[13px]">
              New Inquiry
            </button>
          }
        />
      )}

      {!loading && !error && recent.length > 0 && (
        <RowList label="Recent inquiries">
          {recent.map((inquiry) => {
            const line = inquiry.lines[0];
            const more = inquiry.lines.length - 1;
            const cable = line?.cableDescription || inquiry.projectName || '—';
            const look = homeStatusLook(inquiry.status);
            return (
              <Row key={inquiry.id} tone={look.row} className="flex flex-wrap items-center justify-between gap-x-3">
                <div className="min-w-0 flex-1 basis-48">
                  <Link to={customerInquiryDetailPath(inquiry.id)} className="eq-row-no text-sm hover:underline">
                    {inquiry.inquiryNumber}
                  </Link>
                  <p className="break-words text-[13px] text-muted">
                    {cable}
                    {line?.cableDescription && more > 0 ? ` and ${more} more` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-end">
                  <Badge tone={look.badge}>{mapInquiryStatusLabel(inquiry.status)}</Badge>
                  <p className="mt-1 text-[12px] text-muted">{formatInquiryDate(inquiry.inquiryDate || inquiry.createdAt)}</p>
                </div>
              </Row>
            );
          })}
        </RowList>
      )}
    </Card>
  );
}
