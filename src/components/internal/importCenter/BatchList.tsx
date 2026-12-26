import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge, Button, Card, EmptyState, LoadingState, Select, Td, TBody, Th, THead, Tr } from '../../ui';
import { listBatches, type BatchSummary, type Capabilities } from '../../../services/importCenterApiService';
import { LIFECYCLE_LABEL, lifecycleTone } from './importCenterLogic';
import { CardTable } from '../masterData/MasterParts';
import { ErrorBanner, Pager, errorMessage, useInterval } from './shared';

const PAGE_SIZE = 20;
const dt = (v: string | null) => (v ? new Date(v).toLocaleString() : '-');

export const BatchTable: React.FC<{ batches: BatchSummary[]; onOpen: (id: string) => void }> = ({ batches, onOpen }) => (
  <CardTable minWidth={1080}>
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
            {b.failureMessage ? <div className="mt-0.5 max-w-xs text-[13px] text-error-600">{b.failureMessage}</div> : null}
          </Td>
          <Td className="max-w-[14rem] break-words">{b.sourceFile}</Td>
          <Td>{b.importedBy}</Td>
          <Td>{b.approvedBy ?? '-'}</Td>
          <Td>{dt(b.importedDate)}</Td>
          <Td>{dt(b.completedAt)}</Td>
          <Td>{b.masterDatabase ? b.masterDatabase : <span className="text-muted">not staged</span>}</Td>
          <Td>
            <Button size="sm" variant="secondary" onClick={() => onOpen(b.id)}>
              Open
            </Button>
          </Td>
        </Tr>
      ))}
    </TBody>
  </CardTable>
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
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await listBatches(token, page, PAGE_SIZE, status || undefined);
      setBatches(r.batches);
      setTotal(r.total);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoaded(true);
    }
  }, [token, page, status]);

  useEffect(() => {
    void load();
  }, [load]);
  useInterval(() => void load(), 5000, batches.some((b) => b.lifecycleStatus === 'QUEUED' || b.lifecycleStatus === 'PROCESSING'));

  return (
    <Card
      title="Import batches"
      flushBody
      className="overflow-hidden"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="!w-auto">
            <option value="">All statuses</option>
            {Object.entries(LIFECYCLE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
          {caps?.canCreate ? (
            <Button leadingIcon={Plus} disabled={creating} onClick={onNew}>New import</Button>
          ) : null}
        </div>
      }
    >
      <div className="mt-3.5">
        {error || !loaded || batches.length === 0 ? (
          <div className="eq-panel-pad pt-0">
            <ErrorBanner message={error} />
            {!error && !loaded ? <LoadingState inline text="Loading the batches…" /> : null}
            {!error && loaded ? <EmptyState title="No Import Center batches yet." hint={status ? 'None has this status.' : 'Start with a workbook.'} /> : null}
          </div>
        ) : null}
        {batches.length > 0 ? <BatchTable batches={batches} onOpen={onOpen} /> : null}
        <div className="border-t border-line px-[18px] py-3">
          <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
        </div>
      </div>
    </Card>
  );
};
