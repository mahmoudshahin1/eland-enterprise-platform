import { csvSafeText } from '../../domain/csvCell';
import React, { useCallback, useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { Button, Card, EmptyState, ErrorState, Field, Input, LoadingState, PageHeader, Select, Table, TBody, Td, Th, THead, Tr } from '../ui';
import { fetchAudit, type AuditRow } from '../../services/orderReleaseApiService';

const csvCell = (v: string | null) => `"${csvSafeText(v).replace(/"/g, '""')}"`;

/** /internal/audit — read-only search over the server audit log (who did what, when, on which record). */
export default function AuditTrailPage() {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  // Deep links: ?entity=<Entity|Costing>&q=<text> (the Costing workspace opens ?entity=Costing).
  const [searchParams] = useSearchParams();
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [entity, setEntity] = useState(searchParams.get('entity') || '');
  const [actorId, setActorId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 50;
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [entities, setEntities] = useState<Array<{ entity: string; count: number }>>([]);
  const [total, setTotal] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAudit(jwtToken, q.trim(), entity, { actorId: actorId.trim(), from, to, page, pageSize });
      setRows(res.events);
      setEntities(res.entities);
      setTotal(res.total);
      setHasNext(res.hasNext);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [jwtToken, q, entity, actorId, from, to, page]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jwtToken, entity, page]);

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

  const costingOnly = entity === 'Costing';
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumbs={[{ label: 'Home', onClick: () => navigate('/internal') }, { label: costingOnly ? 'Costing audit trail' : 'Audit trail' }]}
        title={costingOnly ? 'Costing audit trail' : 'Audit trail'}
        description={costingOnly ? 'Every recorded change to costing: quotations costed, prices, rates and rules. Read-only.' : 'Every recorded change: quotations, approvals, order release, master data and users. Read-only.'}
        actions={<Button variant="secondary" leadingIcon={Download} onClick={exportCsv} disabled={rows.length === 0}>Export CSV</Button>}
        className="mb-0"
      />
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            void load();
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Search (record number, action, user, text)" htmlFor="audit-search" className="lg:col-span-2"><Input id="audit-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. SO-2026, APPROVE, sales.manager" /></Field>
            <Field label="Record type" htmlFor="audit-entity">
              <Select id="audit-entity" value={entity} onChange={(e) => setEntity(e.target.value)}>
                <option value="">All types</option>
                <option value="Costing">Costing (all costing records)</option>
                {entities.map((x) => <option key={x.entity} value={x.entity}>{x.entity} ({x.count})</option>)}
              </Select>
            </Field>
            <Field label="Actor ID" htmlFor="audit-actor"><Input id="audit-actor" value={actorId} onChange={(e) => setActorId(e.target.value)} placeholder="user id" /></Field>
            <Field label="From" htmlFor="audit-from"><Input id="audit-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To" htmlFor="audit-to"><Input id="audit-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
          <div className="mt-4 flex justify-end"><Button type="submit" leadingIcon={Search}>Search</Button></div>
        </form>
      </Card>
      {error ? <ErrorState title={error} /> : null}
      {rows.length === 0 ? (
        loading ? <LoadingState text="Loading…" /> : <EmptyState title="No matching events." />
      ) : (
        <Table minWidth={860}>
          <THead><Tr><Th>Time</Th><Th>User</Th><Th>Record type</Th><Th>Record</Th><Th>Action</Th><Th>Details</Th></Tr></THead>
          <TBody>
            {rows.map((r) => (
              <Tr key={r.id}>
                <Td className="whitespace-nowrap">{new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</Td>
                <Td>{r.actorName || 'system'}</Td>
                <Td>{r.entity}</Td>
                <Td>{/* A record number stays whole; only a long database id may break. */}<span className={String(r.entityId).length > 20 ? 'block w-[150px] break-all' : 'whitespace-nowrap'}>{r.entityId}</span></Td>
                <Td className="font-semibold">{r.action.split('_').map((part, i) => <React.Fragment key={i}>{i > 0 ? <>_<wbr /></> : null}{part}</React.Fragment>)}</Td>
                <Td className="min-w-[260px]">{r.message || '—'}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="eq-muted">Showing {rows.length} of {total} events · page {page} of {pages}</p>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button>
          <Button variant="secondary" disabled={!hasNext || loading} onClick={() => setPage((value) => value + 1)}>Next</Button>
        </div>
      </div>
    </div>
  );
}
