import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { flowErrorMessage, quotationFlowApi, quotationFlowLinks, type FlowCounter, type FlowCountCards, type FlowListQuery, type FlowListRow } from '../../services/quotationFlowApiService';
import { ToFlowTable } from './ToFlowParts';

/**
 * R13-4 rule 6: New inquiries, Updates, Clarifications waiting, Return requests open. Each number is the total of
 * the list it opens, so a click opens exactly that many rows (`onOpen` gets the list and its filter).
 */
export const FlowCounters: React.FC<{
  token: string;
  audience?: 'SALES' | 'TECHNICAL_OFFICE';
  onOpen?: (counter: FlowCounter) => void;
  /** Bump to reload (after a step). */
  reloadKey?: number;
}> = ({ token, audience, onOpen, reloadKey = 0 }) => {
  const [data, setData] = useState<FlowCountCards | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    quotationFlowApi
      .counters(token, audience)
      .then((d) => {
        if (!cancelled) {
          setData(d);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(flowErrorMessage(e, 'The counters could not be loaded.'));
      });
    return () => {
      cancelled = true;
    };
  }, [token, audience, reloadKey]);

  if (error) return <p className="text-[12px] text-red-700" role="alert">{error}</p>;
  if (!data) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="flow-counters">
      {data.counters.map((c) => (
        <button
          key={c.key}
          type="button"
          className="eq-card flex flex-col items-start p-3 text-left hover:border-[#0050a2]"
          onClick={() => onOpen?.(c)}
          data-testid={`flow-counter-${c.key}`}
        >
          <span className="text-[22px] font-semibold tabular-nums text-[#002f60]">{c.count}</span>
          <span className="text-[12px] text-slate-600">{c.label}</span>
        </button>
      ))}
    </div>
  );
};

/**
 * The counters with the list a click opens right under them: the rows are the list's own rows (same filter, same
 * reader scope), so the number on the card is the number of rows shown.
 */
export const FlowCountersPanel: React.FC<{ token: string; audience: 'SALES' | 'TECHNICAL_OFFICE'; reloadKey?: number }> = ({ token, audience, reloadKey = 0 }) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState<FlowCounter | null>(null);
  const [rows, setRows] = useState<FlowListRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setRows(null);
    const query = { ...open.open.query, pageSize: 50 } as FlowListQuery;
    const read = open.open.list === 'sales' ? quotationFlowApi.salesList(token, query) : quotationFlowApi.technicalOfficeList(token, query);
    read
      .then((page) => {
        if (cancelled) return;
        setRows(page.rows);
        setTotal(page.total);
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(flowErrorMessage(e, 'The list could not be loaded.'));
      });
    return () => {
      cancelled = true;
    };
  }, [open, token, reloadKey]);

  const link = audience === 'SALES' ? quotationFlowLinks.sales : quotationFlowLinks.technicalOffice;
  return (
    <div className="space-y-3" data-testid="flow-counters-panel">
      <FlowCounters token={token} audience={audience} reloadKey={reloadKey} onOpen={(c) => setOpen((cur) => (cur?.key === c.key ? null : c))} />
      {open && (
        <div className="eq-panel p-0" data-testid="flow-counter-list">
          <div className="flex items-center justify-between border-b border-[#ccdcec] px-4 py-2">
            <h3 className="font-bold text-[#002f60]">
              {open.label} <span className="tabular-nums text-slate-500">({rows ? total : '…'})</span>
            </h3>
            <button type="button" className="eq-btn2" onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
          {error && <p className="px-4 py-2 text-[12px] text-red-700" role="alert">{error}</p>}
          <ToFlowTable
            caption={open.label}
            columns={['quotation', 'customer', 'region', 'status', 'owner', 'engineer']}
            rows={rows ?? []}
            loading={rows === null && !error}
            emptyText="Nothing here."
            onOpen={(row) => navigate(link(row.inquiryId))}
          />
        </div>
      )}
    </div>
  );
};
