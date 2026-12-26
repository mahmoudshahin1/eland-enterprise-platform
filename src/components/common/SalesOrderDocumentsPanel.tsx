import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import { listSalesOrdersApi, type EpcSalesOrderDto } from '../../services/commercialFulfillmentApiService';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

/**
 * Inquiry Documents / Quotation tabs: the Sales Order PDF for this inquiry. Customers see it only once Sales approved
 * the document; internal users also see preliminary orders, marked as such.
 */
export const SalesOrderDocumentsPanel: React.FC<{
  inquiryId: string;
  quotationIds?: ReadonlyArray<string>;
  isCustomer: boolean;
  jwtToken: string | null;
}> = ({ inquiryId, quotationIds = [], isCustomer, jwtToken }) => {
  const [orders, setOrders] = useState<EpcSalesOrderDto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const quotationKey = quotationIds.join(',');

  useEffect(() => {
    if (!jwtToken) return;
    let cancelled = false;
    const quotations = new Set(quotationKey ? quotationKey.split(',') : []);
    listSalesOrdersApi(jwtToken)
      .then((rows) => {
        if (cancelled) return;
        setOrders(
          rows.filter((so) => {
            const forInquiry =
              so.inquiryId === inquiryId || so.quotation?.inquiryId === inquiryId || (so.quotationId ? quotations.has(so.quotationId) : false);
            const live = so.status !== 'CANCELLED' && so.status !== 'SUPERSEDED';
            return forInquiry && live && (!isCustomer || Boolean(so.documentApprovedAt));
          })
        );
      })
      .catch(() => {
        if (!cancelled) setOrders([]);
      });
    return () => {
      cancelled = true;
    };
  }, [jwtToken, inquiryId, quotationKey, isCustomer]);

  if (orders.length === 0) return null;

  const download = async (order: EpcSalesOrderDto) => {
    if (!jwtToken) return;
    setBusy(order.id);
    setError(null);
    try {
      const res = await fetch(`/api/sales-orders/${encodeURIComponent(order.id)}/pdf`, { headers: { Authorization: `Bearer ${jwtToken}` } });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Request failed (${res.status})`);
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${order.salesOrderNumber}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The Sales Order PDF could not be downloaded.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title="Sales orders" role="region" aria-label="Sales orders" data-testid="sales-order-documents-panel">
      <ul className="m-0 list-none divide-y divide-line p-0">
        {orders.map((order) => {
          const approved = Boolean(order.documentApprovedAt);
          const from = [
            order.quotation ? `${order.quotation.quotationNumber} V${order.quotation.versionNo}` : null,
            order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : null,
          ].filter(Boolean);
          return (
            <li key={order.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm">
              <FileText className="h-5 w-5 shrink-0 text-brand-500" aria-hidden />
              <span className="min-w-0 break-words font-semibold text-ink">Sales Order {order.salesOrderNumber}</span>
              <Badge tone={approved ? 'success' : 'near'}>{approved ? 'Approved by Sales' : 'Preliminary'}</Badge>
              <span className="min-w-0 flex-1 text-[12px] text-muted">{from.join(' · ')}</span>
              <Button variant="secondary" data-testid="sales-order-document-download" onClick={() => void download(order)} disabled={busy !== null}>
                {busy === order.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
                Download Sales Order (PDF)
              </Button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-error-600">
          {error}
        </p>
      )}
    </Card>
  );
};
