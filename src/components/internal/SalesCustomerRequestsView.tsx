import React, { useEffect, useRef, useState } from 'react';
import { CustomCableQueue } from '../custom-cable/CustomCableQueue';
import { SalesWorkbench } from '../sales/SalesWorkbench';

interface SalesCustomerRequestsViewProps {
  focusRequestId: string | null;
  /** Start at the custom cables section (old ?tab=custom_cables links). */
  focusCustomCables: boolean;
  /** Everything waiting for Sales: requests plus custom cables, for the tab's count. */
  onCount: (count: number | null) => void;
  onOpenQuotation: (inquiryId: string) => void;
}

/**
 * Customer requests (feedback item 29): the requests that reached Sales and the custom cables Costing sent back,
 * one view. The two lists are the existing Sales workbench and custom cable queue, shown together.
 */
export const SalesCustomerRequestsView: React.FC<SalesCustomerRequestsViewProps> = ({ focusRequestId, focusCustomCables, onCount, onOpenQuotation }) => {
  const [requests, setRequests] = useState<number | null>(null);
  const [cables, setCables] = useState<number | null>(null);
  const cablesRef = useRef<HTMLElement>(null);

  useEffect(() => {
    onCount(requests === null && cables === null ? null : (requests ?? 0) + (cables ?? 0));
  }, [requests, cables, onCount]);

  useEffect(() => {
    if (focusCustomCables) cablesRef.current?.scrollIntoView?.({ block: 'start' });
  }, [focusCustomCables]);

  return (
    <div className="space-y-6" data-testid="sales-customer-requests">
      <section aria-labelledby="sales-requests-heading" className="space-y-2">
        <h2 id="sales-requests-heading" className="text-[15px] font-bold text-[#002f60]">
          Requests ready for Sales{requests !== null ? ` (${requests})` : ''}
        </h2>
        <SalesWorkbench focusRequestId={focusRequestId} onStatusCounts={(c) => setRequests(c.all)} onOpenQuotation={onOpenQuotation} />
      </section>
      <section ref={cablesRef} aria-labelledby="sales-custom-cables-heading" className="space-y-2" data-testid="sales-custom-cables">
        <h2 id="sales-custom-cables-heading" className="text-[15px] font-bold text-[#002f60]">
          Custom cables back from Costing{cables !== null ? ` (${cables})` : ''}
        </h2>
        <CustomCableQueue stage="sales" onStatusCounts={(c) => setCables(c.all)} />
      </section>
    </div>
  );
};
