import { useCallback, useMemo, useState } from 'react';
import { portalLifecycleFromInquiry } from '../../domain/inquiryPortalLifecycle';
import { CREATE_SALES_ORDER_LABEL, salesOrderReadiness, type SalesOrderReadiness } from '../../domain/salesOrderCreation';
import {
  createSalesOrderForInquiry,
  type CommercialInquiryDto,
  type CreatedSalesOrderDto,
} from '../../services/commercialInquiryApiService';

/**
 * State of the "Create Sales Order" action for the inquiry version that is open. One hook feeds both the header
 * button and the Quotation tab button, so they always show the same label, availability and result.
 */
export function useCreateSalesOrder(options: {
  inquiry: CommercialInquiryDto | null;
  jwtToken: string | null;
  isCustomer: boolean;
  onCreated: (order: CreatedSalesOrderDto) => void | Promise<void>;
}) {
  const { inquiry, jwtToken, isCustomer, onCreated } = options;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const readiness: SalesOrderReadiness | null = useMemo(() => {
    if (!inquiry) return null;
    const quotation = inquiry.quotations?.[0];
    const metadata = (inquiry.commercialMetadata || {}) as Record<string, unknown>;
    return salesOrderReadiness({
      quotationStatus: quotation?.status,
      portalLifecycle: portalLifecycleFromInquiry(inquiry),
      fulfillmentType: quotation?.fulfillmentType ?? (typeof metadata.requestedFulfillmentType === 'string' ? metadata.requestedFulfillmentType : null),
      inquiryMetadata: inquiry.commercialMetadata,
    });
  }, [inquiry]);

  const create = useCallback(async () => {
    if (!inquiry || !jwtToken) return;
    setBusy(true);
    setError(null);
    try {
      await onCreated(await createSalesOrderForInquiry(jwtToken, inquiry.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The Sales Order could not be created.');
    } finally {
      setBusy(false);
    }
  }, [inquiry, jwtToken, onCreated]);

  const metadata = (inquiry?.commercialMetadata || {}) as Record<string, unknown>;
  const existingNumber = typeof metadata.salesOrderNumber === 'string' ? metadata.salesOrderNumber : null;

  return {
    label: CREATE_SALES_ORDER_LABEL,
    /** Only internal users with a ready inquiry see the button. */
    canCreate: !isCustomer && readiness?.ready === true,
    existingNumber,
    busy,
    error,
    create,
  };
}
