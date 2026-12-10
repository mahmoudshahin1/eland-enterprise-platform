import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Download, FileText, Loader2 } from 'lucide-react';
import { listSalesOrdersApi, type EpcSalesOrderDto } from '../../services/commercialFulfillmentApiService';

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
    <section data-testid="sales-order-documents-panel" className="rounded-none border border-slate-200 bg-white shadow-sm">
      {orders.map((order) => {
        const approved = Boolean(order.documentApprovedAt);
        return (
          <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3.5 last:border-b-0">
            <div className="flex min-h-10 flex-1 items-center gap-2 text-sm font-bold text-slate-800">
              <FileText className="h-4 w-4 text-brand-600" />
              <span>Sales Order {order.salesOrderNumber}</span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold ${
                  approved ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                }`}
              >
                {approved ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                {approved ? 'Approved by Sales' : 'Preliminary'}
              </span>
            </div>
            <button
              type="button"
              data-testid="sales-order-document-download"
              onClick={() => void download(order)}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-none border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {busy === order.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Download Sales Order (PDF)
            </button>
          </div>
        );
      })}
      {error && (
        <p role="alert" className="px-3.5 pb-3 text-xs text-red-700">
          {error}
        </p>
      )}
    </section>
  );
};
