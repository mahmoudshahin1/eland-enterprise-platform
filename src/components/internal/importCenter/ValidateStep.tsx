import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Select, Td, TBody, Th, THead, Tr } from '../../ui';
import { downloadReport, getIssues, startValidate, type IssuesPage } from '../../../services/importCenterApiService';
import { isBatchEditable } from './importCenterLogic';
import { CardTable, Note } from '../masterData/MasterParts';
import { sentence } from '../masterData/masterDataWords';
import { JobStatus, Pager, Stat, errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

const PAGE_SIZE = 50;
const SEVERITY_TONE = { ERROR: 'error', WARNING: 'warning', INFO: 'info' } as const;

export const ValidateStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, caps, watchJob, activeJob, goTo } = props;
  const [data, setData] = useState<IssuesPage | null>(null);
  const [page, setPage] = useState(1);
  const [severity, setSeverity] = useState('');
  const [code, setCode] = useState('');
  const [sheetId, setSheetId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const status = detail.batch.lifecycleStatus;
  const staged = status !== 'DRAFT';
  const editable = isBatchEditable(status) && caps.canCreate;
  const running = activeJob?.type === 'IMPORT_STAGE_SHEETS' && (activeJob.status === 'QUEUED' || activeJob.status === 'RUNNING');

  const load = useCallback(async () => {
    if (!staged) return;
    try {
      setData(await getIssues(token, batchId, { page, pageSize: PAGE_SIZE, severity, code, sheetId }));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [token, batchId, page, severity, code, sheetId, staged]);

  useEffect(() => {
    void load();
  }, [load, status, detail.batch.rowCount]);

  const onValidate = async () => {
    setError(null);
    try {
      const { jobId } = await startValidate(token, batchId);
      watchJob(jobId);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const counts = data?.rowStatusCounts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const csv = (kind: 'validation' | 'rejected', label: string) => (
    <Button size="sm" variant="secondary" leadingIcon={Download} onClick={() => void downloadReport(token, batchId, kind).catch((e) => setError(errorMessage(e)))}>{label}</Button>
  );
  const pick = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLSelectElement>) => {
    set(e.target.value);
    setPage(1);
  };

  return (
    <WizardPage
      step="validate"
      props={props}
      error={error}
      hint="Stages every mapped sheet on the server and checks each row. Nothing is written to the masters."
      actions={
        <>
          {staged ? <Button onClick={() => goTo('dryrun')}>Continue to Dry Run</Button> : null}
          {editable ? <Button variant={staged ? 'secondary' : 'primary'} disabled={running} onClick={() => void onValidate()}>{staged ? 'Re-run validation' : 'Run validation'}</Button> : null}
        </>
      }
    >
      <JobStatus job={activeJob?.type === 'IMPORT_STAGE_SHEETS' ? activeJob : null} />
      {!staged && !running ? <EmptyState title="Not validated yet." hint="Save the mapping, then run validation." /> : null}
      {staged ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6" data-testid="row-status-counts">
          <Stat label="Source rows" value={total} />
          <Stat label="Valid" value={counts.VALID ?? 0} tone="success" />
          <Stat label="Warnings" value={counts.WARNING ?? 0} tone="warning" />
          <Stat label="Errors" value={counts.ERROR ?? 0} tone="error" />
          <Stat label="Duplicates" value={counts.DUPLICATE ?? 0} tone="warning" />
          <Stat label="Skipped" value={counts.SKIPPED ?? 0} />
        </div>
      ) : null}

      {staged ? (
        <Card
          title="Validation issues"
          flushBody
          className="overflow-hidden"
          action={
            <div className="flex flex-wrap gap-2">
              {csv('validation', 'Validation CSV')}
              {csv('rejected', 'Rejected rows CSV')}
            </div>
          }
        >
          <div className="eq-panel-pad flex flex-wrap gap-2 pb-3.5">
            <Select className="!w-auto" aria-label="Filter by sheet" value={sheetId} onChange={pick(setSheetId)}>
              <option value="">All sheets</option>
              {detail.sheets.filter((s) => s.action === 'IMPORT').map((s) => (
                <option key={s.id} value={s.id}>{s.sheetName}</option>
              ))}
            </Select>
            <Select className="!w-auto" aria-label="Filter by severity" value={severity} onChange={pick(setSeverity)}>
              <option value="">All severities</option>
              {['ERROR', 'WARNING', 'INFO'].map((s) => (
                <option key={s} value={s}>{sentence(s)} ({data?.bySeverity[s] ?? 0})</option>
              ))}
            </Select>
            <Select className="!w-auto" aria-label="Filter by code" value={code} onChange={pick(setCode)}>
              <option value="">All reasons</option>
              {(data?.byCode ?? []).map((c) => (
                <option key={c.code} value={c.code}>{sentence(c.code)} ({c.count})</option>
              ))}
            </Select>
          </div>
          {data && data.issues.length === 0 ? (
            <div className="eq-panel-pad pt-0"><Note>No issues match these filters.</Note></div>
          ) : (
            <CardTable minWidth={960}>
              <THead>
                <Tr>
                  <Th>Severity</Th>
                  <Th>Sheet / Row</Th>
                  <Th>Reason</Th>
                  <Th>Field / Value</Th>
                  <Th>Message</Th>
                </Tr>
              </THead>
              <TBody>
                {(data?.issues ?? []).map((i) => (
                  <Tr key={i.id}>
                    <Td><Badge tone={SEVERITY_TONE[i.severity] ?? 'neutral'}>{sentence(i.severity)}</Badge></Td>
                    <Td>
                      {i.sheetName}
                      <span className="eq-muted block">Row {i.rowNumber ?? '-'}</span>
                    </Td>
                    <Td>{sentence(i.code)}</Td>
                    <Td className="max-w-[14rem] break-words">
                      {i.field ?? i.sourceColumn ?? '-'}
                      {i.value ? <span className="eq-muted block">{i.value}</span> : null}
                    </Td>
                    <Td>{i.message}</Td>
                  </Tr>
                ))}
              </TBody>
            </CardTable>
          )}
          {data ? (
            <div className="border-t border-line px-[18px] py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </div>
          ) : null}
        </Card>
      ) : null}
    </WizardPage>
  );
};
