import { useCallback, useMemo, useState } from 'react';
import { portalLifecycleFromInquiry } from '../../domain/inquiryPortalLifecycle';
import { CREATE_SALES_ORDER_LABEL, salesOrderReadiness, type SalesOrderReadiness } from '../../domain/salesOrderCreation';
import {
  createSalesOrderForInquiry,
  type CommercialInquiryDto,
  type CreatedSalesOrderDto,
} from '../../services/commercialInquiryApiService';

/**
 * Item 14: the one "create a sales order from an inquiry" flow. The inquiry page (through
 * useCreateSalesOrder below) and the Sales Requests drawer both create orders through it.
 */
export function useSalesOrderCreate(options: {
  jwtToken: string | null;
  onCreated: (order: CreatedSalesOrderDto) => void | Promise<void>;
}) {
  const { jwtToken, onCreated } = options;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Creates (or returns the existing) sales order for the inquiry; throws so callers can show their own error. */
  const createFor = useCallback(
    async (inquiryId: string): Promise<CreatedSalesOrderDto> => {
      if (!jwtToken) throw new Error('You are signed out. Sign in again to create the Sales Order.');
      setBusy(true);
      setError(null);
      try {
        const order = await createSalesOrderForInquiry(jwtToken, inquiryId);
        await onCreated(order);
        return order;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The Sales Order could not be created.');
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [jwtToken, onCreated]
  );
  return { busy, error, createFor };
}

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
  const flow = useSalesOrderCreate({ jwtToken, onCreated });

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

  const { createFor } = flow;
  const create = useCallback(async () => {
    if (!inquiry || !jwtToken) return;
    await createFor(inquiry.id).catch(() => undefined);
  }, [inquiry, jwtToken, createFor]);

  const metadata = (inquiry?.commercialMetadata || {}) as Record<string, unknown>;
  const existingNumber = typeof metadata.salesOrderNumber === 'string' ? metadata.salesOrderNumber : null;

  return {
    label: CREATE_SALES_ORDER_LABEL,
    /** Only internal users with a ready inquiry see the button. */
    canCreate: !isCustomer && readiness?.ready === true,
    existingNumber,
    busy: flow.busy,
    error: flow.error,
    create,
  };
}
