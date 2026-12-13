import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Select, Table, Td, TBody, Th, THead, Tr } from '../../ui';
import { downloadReport, getIssues, startValidate, type IssuesPage } from '../../../services/importCenterApiService';
import { isBatchEditable } from './importCenterLogic';
import { ErrorBanner, JobStatus, Pager, Section, Stat, errorMessage, type StepProps } from './shared';

const PAGE_SIZE = 50;
const SEVERITY_TONE = { ERROR: 'error', WARNING: 'warning', INFO: 'info' } as const;

export const ValidateStep: React.FC<StepProps> = ({ token, batchId, detail, caps, watchJob, activeJob, goTo }) => {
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

  return (
    <div className="space-y-4">
      <Section
        title="Validate"
        hint="Stages every mapped sheet on the server and checks each row. Nothing is written to the masters."
        actions={
          <>
            {editable ? (
              <Button size="sm" disabled={running} onClick={() => void onValidate()}>
                {staged ? 'Re-run validation' : 'Run validation'}
              </Button>
            ) : null}
            {staged ? (
              <Button size="sm" variant="secondary" onClick={() => goTo('dryrun')}>
                Continue to Dry Run
              </Button>
            ) : null}
          </>
        }
      >
        <ErrorBanner message={error} />
        <JobStatus job={activeJob?.type === 'IMPORT_STAGE_SHEETS' ? activeJob : null} />
        {!staged && !running ? <p className="text-[13px] text-slate-600">Not validated yet. Save the mapping, then run validation.</p> : null}
        {staged ? (
          <div className="grid grid-cols-2 gap-2 md:grid-cols-6" data-testid="row-status-counts">
            <Stat label="Source rows" value={total.toLocaleString('en-US')} />
            <Stat label="Valid" value={(counts.VALID ?? 0).toLocaleString('en-US')} tone="success" />
            <Stat label="Warnings" value={(counts.WARNING ?? 0).toLocaleString('en-US')} tone="warning" />
            <Stat label="Errors" value={(counts.ERROR ?? 0).toLocaleString('en-US')} tone="error" />
            <Stat label="Duplicates" value={(counts.DUPLICATE ?? 0).toLocaleString('en-US')} tone="warning" />
            <Stat label="Skipped" value={(counts.SKIPPED ?? 0).toLocaleString('en-US')} />
          </div>
        ) : null}
      </Section>

      {staged ? (
        <Section
          title="Validation issues"
          actions={
            <>
              <Button size="sm" variant="secondary" onClick={() => void downloadReport(token, batchId, 'validation').catch((e) => setError(errorMessage(e)))}>
                Validation CSV
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void downloadReport(token, batchId, 'rejected').catch((e) => setError(errorMessage(e)))}>
                Rejected rows CSV
              </Button>
            </>
          }
        >
          <div className="flex flex-wrap gap-2">
            <Select aria-label="Filter by sheet" value={sheetId} onChange={(e) => { setSheetId(e.target.value); setPage(1); }}>
              <option value="">All sheets</option>
              {detail.sheets.filter((s) => s.action === 'IMPORT').map((s) => (
                <option key={s.id} value={s.id}>{s.sheetName}</option>
              ))}
            </Select>
            <Select aria-label="Filter by severity" value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(1); }}>
              <option value="">All severities</option>
              {['ERROR', 'WARNING', 'INFO'].map((s) => (
                <option key={s} value={s}>{s} ({data?.bySeverity[s] ?? 0})</option>
              ))}
            </Select>
            <Select aria-label="Filter by code" value={code} onChange={(e) => { setCode(e.target.value); setPage(1); }}>
              <option value="">All codes</option>
              {(data?.byCode ?? []).map((c) => (
                <option key={c.code} value={c.code}>{c.code} ({c.count})</option>
              ))}
            </Select>
          </div>
          <Table>
            <THead>
              <Tr>
                <Th>Severity</Th>
                <Th>Sheet</Th>
                <Th>Row</Th>
                <Th>Code</Th>
                <Th>Field</Th>
                <Th>Value</Th>
                <Th>Message</Th>
              </Tr>
            </THead>
            <TBody>
              {(data?.issues ?? []).map((i) => (
                <Tr key={i.id}>
                  <Td><Badge tone={SEVERITY_TONE[i.severity] ?? 'neutral'}>{i.severity}</Badge></Td>
                  <Td>{i.sheetName}</Td>
                  <Td>{i.rowNumber ?? '-'}</Td>
                  <Td><code className="text-[11px]">{i.code}</code></Td>
                  <Td>{i.field ?? i.sourceColumn ?? '-'}</Td>
                  <Td className="max-w-[12rem] truncate">{i.value ?? ''}</Td>
                  <Td className="text-[12px]">{i.message}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          {data && data.issues.length === 0 ? <p className="text-[13px] text-slate-600">No issues match these filters.</p> : null}
          {data ? <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} /> : null}
        </Section>
      ) : null}
    </div>
  );
};
