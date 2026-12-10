import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { RELEASE_STAGE_LABEL, formatDuration, type ReleaseStage } from '../../domain/salesOrderRelease';
import { fetchReleaseQueue, type ReleaseQueueRow } from '../../services/orderReleaseApiService';

/** Live list of sales orders waiting in one release stage, for the Finance and Production pages. */
export function ReleaseQueuePanel({ stage, title }: { stage: ReleaseStage; title: string }) {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState<ReleaseQueueRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!jwtToken) return;
    fetchReleaseQueue(jwtToken)
      .then((q) => setRows(q.rows.filter((r) => r.stage === stage)))
      .catch((e) => setError((e as Error).message));
  }, [jwtToken, stage]);

  const open = () => navigate(`/internal/order-release?stage=${stage}`);
  return (
    <section className="eq-card p-0" aria-label={title}>
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#ccdcec]">
        <div>
          <h2 className="eq-h2">{title}</h2>
          <p className="text-[13px] text-[#3373b5]">Live from Order release · stage “{RELEASE_STAGE_LABEL[stage]}”</p>
        </div>
        <button type="button" className="eq-btn" onClick={open}>Open Order release</button>
      </header>
      {error ? (
        <p className="eq-muted px-4 py-3">{error}</p>
      ) : !rows ? (
        <p className="eq-muted px-4 py-3">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="eq-muted px-4 py-3">Nothing waiting in this stage.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="eq-table min-w-[640px]">
            <thead><tr><th>Sales order</th><th>Customer</th><th>Value</th><th>In stage</th></tr></thead>
            <tbody>
              {rows.slice(0, 8).map((r) => (
                <tr
                  key={r.salesOrderId}
                  className="cursor-pointer hover:bg-[#f4f7fb]"
                  onClick={() => navigate(`/internal/order-release?stage=${stage}&order=${encodeURIComponent(r.salesOrderId)}`)}
                >
                  <td className="font-semibold">{r.salesOrderNumber}</td>
                  <td>{r.customerName}</td>
                  <td className="tabular-nums">{r.totalValue == null ? '—' : `${r.currency} ${r.totalValue.toLocaleString('en-US', { maximumFractionDigits: 0 })}`}</td>
                  <td><span className={`eq-chip ${r.late ? 'bg-[#f05335] text-black' : 'bg-[#eef4fa] text-[#002f60]'}`}>{formatDuration(r.hoursInStage)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
