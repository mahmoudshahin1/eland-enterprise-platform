import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge, Button, Select, Table, Td, TBody, Th, THead, Tr } from '../../ui';
import { listBatches, type BatchSummary, type Capabilities } from '../../../services/importCenterApiService';
import { LIFECYCLE_LABEL, lifecycleTone } from './importCenterLogic';
import { ErrorBanner, Pager, errorMessage, useInterval } from './shared';

const PAGE_SIZE = 20;
const dt = (v: string | null) => (v ? new Date(v).toLocaleString() : '-');

export const BatchTable: React.FC<{ batches: BatchSummary[]; onOpen: (id: string) => void }> = ({ batches, onOpen }) => (
  <Table>
    <THead>
      <Tr>
        <Th>Batch</Th>
        <Th>Status</Th>
        <Th>File</Th>
        <Th>Uploaded by</Th>
        <Th>Approved by</Th>
        <Th>Created</Th>
        <Th>Completed</Th>
        <Th>Master database</Th>
        <Th>Open</Th>
      </Tr>
    </THead>
    <TBody>
      {batches.map((b) => (
        <Tr key={b.id}>
          <Td className="font-semibold">{b.batchNumber}</Td>
          <Td>
            <Badge tone={lifecycleTone(b.lifecycleStatus)}>{LIFECYCLE_LABEL[b.lifecycleStatus]}</Badge>
            {b.failureMessage ? <div className="max-w-xs truncate text-[11px] text-error-600">{b.failureMessage}</div> : null}
          </Td>
          <Td className="max-w-[14rem] truncate">{b.sourceFile}</Td>
          <Td>{b.importedBy}</Td>
          <Td>{b.approvedBy ?? '-'}</Td>
          <Td>{dt(b.importedDate)}</Td>
          <Td>{dt(b.completedAt)}</Td>
          <Td>{b.masterDatabase ? <code className="text-[12px]">{b.masterDatabase}</code> : <span className="text-slate-500">not staged</span>}</Td>
          <Td>
            <Button size="sm" variant="secondary" onClick={() => onOpen(b.id)}>
              Open
            </Button>
          </Td>
        </Tr>
      ))}
    </TBody>
  </Table>
);

export const BatchList: React.FC<{ token: string; caps: Capabilities | null; onOpen: (id: string) => void; onNew: () => void; creating: boolean }> = ({
  token,
  caps,
  onOpen,
  onNew,
  creating,
}) => {
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await listBatches(token, page, PAGE_SIZE, status || undefined);
      setBatches(r.batches);
      setTotal(r.total);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [token, page, status]);

  useEffect(() => {
    void load();
  }, [load]);
  useInterval(() => void load(), 5000, batches.some((b) => b.lifecycleStatus === 'QUEUED' || b.lifecycleStatus === 'PROCESSING'));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="max-w-xs">
          <option value="">All statuses</option>
          {Object.entries(LIFECYCLE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
        {caps?.canCreate ? (
          <Button size="sm" leadingIcon={Plus} disabled={creating} onClick={onNew}>
            New import
          </Button>
        ) : null}
      </div>
      <ErrorBanner message={error} />
      {batches.length === 0 && !error ? <p className="text-[13px] text-slate-600">No Import Center batches yet.</p> : <BatchTable batches={batches} onOpen={onOpen} />}
      <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
    </div>
  );
};
