import React, { useState } from 'react';
import { departmentAnswers, salesPathResults, type SalesPathResult } from '../../domain/salesQuotationPage';
import { flowErrorMessage, quotationFlowApi, type QuotationFile, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { Card } from '../ui/Card';
import { FlowTracker } from '../quotation-flow/FlowTracker';
import { FlowHistory } from '../quotation-flow/FlowHistory';
import { ReadOnlyBanner } from '../quotation-flow/ReadOnlyBanner';
import { DEPARTMENT_LABEL } from '../quotation-flow/FlowTrackerModel';
import { TechQuoteChat } from '../quotation-flow/TechQuotePanels';
import { ClarificationPanel } from '../quotation-flow/ClarificationPanel';
import { cairoDateTime } from '../../domain/cairoDateTime';

/** Who added a file on the quotation (the server only sends Sales the files marked for Sales and the customer). */
const FILE_SOURCE_LABEL: Record<string, string> = { TECHNICAL_OFFICE: 'the Technical Office', COSTING: 'Costing', ADMIN: 'the Administrator' };

const when = (iso: string | null | undefined) => cairoDateTime(iso);

const RESULT_TONE: Record<string, string> = {
  released: 'text-success-600',
  done: 'text-success-600',
  returned: 'text-returned',
  rejected: 'text-error-600',
};

/** One result line: the state in words, who took the step and when (shown with or without a comment). */
const ResultRow: React.FC<{ title: string; result: SalesPathResult<string>; testId: string }> = ({ title, result, testId }) => (
  <div className="min-w-0 break-words" data-testid={testId} data-state={result.state}>
    <dt className="text-[13px] text-muted">{title}</dt>
    <dd className="mt-0.5 text-[14px]">
      <span className={`font-semibold ${RESULT_TONE[result.state] ?? 'text-ink'}`}>{result.label}</span>
      {result.by && (
        <span className="text-muted">
          {' · '}
          {result.byVerb} {result.by}
        </span>
      )}
      {result.at && <span className="text-muted"> · {when(result.at)}</span>}
    </dd>
  </div>
);

/**
 * Replies & progress: first the results stated plainly (the Technical Office's and Costing's, by whom and
 * when), then what they answered and said (returns, rejections, release notes, Costing replies),
 * the quotation's files, the chat with them, and the progress tracker.
 */
export const SalesTechnicalCostingSection: React.FC<{
  token: string;
  flow: QuotationFlowDetail;
  files: QuotationFile[] | null;
  filesError: string | null;
  onOpenVersion: (inquiryId: string) => void;
}> = ({ token, flow, files, filesError, onOpenVersion }) => {
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const answers = departmentAnswers(flow.events);
  const results = salesPathResults(flow);

  const download = async (file: QuotationFile) => {
    setDownloadError(null);
    try {
      await quotationFlowApi.downloadFile(token, flow.inquiryId, file);
    } catch (e) {
      setDownloadError(flowErrorMessage(e, `${file.fileName} could not be downloaded.`));
    }
  };

  return (
    <div className="space-y-4" data-testid="sales-technical-section">
      <ReadOnlyBanner text={flow.readOnlyBanner} />
      {flow.isCurrent && flow.toStatus === 'RETURNED_TO_SALES' && (
        <div className="break-words rounded-panel border border-returned/30 bg-returned-tint px-[18px] py-3.5 text-[14px] text-ink" role="note">
          <span className="font-semibold text-returned">Returned by the Technical Office. </span>
          {flow.lastComment ?? 'No comment was given.'}
          <span className="mt-1 block text-[13px] text-muted">Send it again, or copy it to a new version to change its lines.</span>
        </div>
      )}
      <Card title={`Results · V${flow.versionNo}`} data-testid="sales-path-results">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <ResultRow title="Technical Office" result={results.technicalOffice} testId="sales-result-technical-office" />
          <ResultRow title="Costing" result={results.costing} testId="sales-result-costing" />
        </dl>
      </Card>
      {/* What they answered and gave on the left, what Sales writes on the right; one under the other on a small screen. */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <Card title="Answers">
            {answers.length === 0 ? (
              <p className="text-[14px] text-muted">No answer from the Technical Office or Costing yet.</p>
            ) : (
              <ul className="divide-y divide-line text-[14px]" data-testid="sales-answers">
                {answers.map((a) => (
                  <li key={a.id} className="min-w-0 break-words py-2.5 first:pt-0 last:pb-0">
                    <p className="font-semibold text-ink">
                      {DEPARTMENT_LABEL[a.department] ?? a.department} · {a.actionLabel} · V{a.versionNo}
                    </p>
                    {a.answer && <p className="mt-0.5 font-semibold text-ink">{a.answer === 'AVAILABLE' ? 'Available' : 'Not available'}</p>}
                    <p className="mt-0.5 text-[13px] text-muted">
                      {a.actorName ?? 'System'} · {when(a.createdAt)}
                    </p>
                    {a.comment && <p className="mt-1 whitespace-pre-wrap text-ink">{a.comment}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Files">
            {filesError && <p className="text-[14px] text-error-600" role="alert">{filesError}</p>}
            {downloadError && <p className="text-[14px] text-error-600" role="alert">{downloadError}</p>}
            {files && files.length === 0 && <p className="text-[14px] text-muted">No files are saved on this quotation.</p>}
            {files && files.length > 0 && (
              <ul className="divide-y divide-line text-[14px]">
                {files.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 first:pt-0 last:pb-0" data-testid="sales-file-row">
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="break-words font-semibold text-ink">{f.fileName}</p>
                      <p className="text-[13px] text-muted">
                        {f.uploadedByDepartment && FILE_SOURCE_LABEL[f.uploadedByDepartment] && (
                          <span data-testid="sales-file-source">Added by {FILE_SOURCE_LABEL[f.uploadedByDepartment]}</span>
                        )}
                        {f.uploadedByDepartment && FILE_SOURCE_LABEL[f.uploadedByDepartment] && f.createdAt ? ' · ' : ''}
                        {f.createdAt ? when(f.createdAt) : ''}
                      </p>
                    </div>
                    <button type="button" className="eq-btn2" onClick={() => void download(f)} data-testid="sales-file-download" aria-label={`Download ${f.fileName}`}>Download</button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <TechQuoteChat token={token} inquiryId={flow.inquiryId} placeholder="Ask the Technical Office or Costing…" />
          <ClarificationPanel token={token} inquiryId={flow.inquiryId} mode="sales" />
        </div>
      </div>
      <FlowTracker flow={flow} onOpenVersion={onOpenVersion} />
      <Card title="History" aria-label="History" data-testid="sales-flow-history">
        <FlowHistory events={flow.events} />
      </Card>
    </div>
  );
};
