import React, { useCallback, useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { PageHeader } from '../ui/PageHeader';
import { fetchAudit, type AuditRow } from '../../services/orderReleaseApiService';

const csvCell = (v: string | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** /internal/audit — read-only search over the server audit log (who did what, when, on which record). */
export default function AuditTrailPage() {
  const { jwtToken } = useAuth();
  // Deep links: ?entity=<Entity|Costing>&q=<text> (the Costing workspace opens ?entity=Costing).
  const [searchParams] = useSearchParams();
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [entity, setEntity] = useState(searchParams.get('entity') || '');
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [entities, setEntities] = useState<Array<{ entity: string; count: number }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAudit(jwtToken, q.trim(), entity);
      setRows(res.events);
      setEntities(res.entities);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [jwtToken, q, entity]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jwtToken, entity]);

  const exportCsv = () => {
    const head = ['Time', 'User', 'Record type', 'Record', 'Action', 'Details'];
    const body = rows.map((r) => [r.at, r.actorName, r.entity, r.entityId, r.action, r.message].map(csvCell).join(','));
    const blob = new Blob([[head.join(','), ...body].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Audit trail"
        description="Every recorded change: quotations, approvals, order release, master data and users. Read-only."
        actions={
          <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" onClick={exportCsv} disabled={rows.length === 0}>
            <Download size={14} aria-hidden /> Export CSV
          </button>
        }
        className="mb-0"
      />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="eq-label grow max-w-[420px]">
          Search (record number, action, user, text)
          <input className="eq-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. SO-2026, APPROVE, sales.manager" />
        </label>
        <label className="eq-label">
          Record type
          <select className="eq-input" value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="">All types</option>
            <option value="Costing">Costing (all costing records)</option>
            {entities.map((x) => (
              <option key={x.entity} value={x.entity}>{x.entity} ({x.count})</option>
            ))}
          </select>
        </label>
        <button type="submit" className="eq-btn inline-flex items-center gap-1.5"><Search size={14} aria-hidden /> Search</button>
      </form>
      {error ? <div role="alert" className="border border-[#f05335] bg-[#fdeeea] px-3 py-2 text-[14px]">{error}</div> : null}
      <section className="eq-card p-0 overflow-x-auto">
        <table className="eq-table min-w-[820px]">
          <thead>
            <tr><th>Time</th><th>User</th><th>Record type</th><th>Record</th><th>Action</th><th>Details</th></tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="eq-muted">{loading ? 'Loading…' : 'No matching events.'}</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id}>
                  <td className="tabular-nums whitespace-nowrap">{new Date(r.at).toLocaleString()}</td>
                  <td>{r.actorName || 'system'}</td>
                  <td>{r.entity}</td>
                  <td className="tabular-nums">{r.entityId}</td>
                  <td className="font-semibold">{r.action}</td>
                  <td className="max-w-[360px]">{r.message || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
      <p className="eq-muted">Showing the latest {rows.length} events (up to 300). Narrow the search to go further back.</p>
    </div>
  );
}
