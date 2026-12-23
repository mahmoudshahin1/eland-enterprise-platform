import React, { useState } from 'react';
import { departmentAnswers, salesPathResults, type SalesPathResult } from '../../domain/salesQuotationPage';
import { flowErrorMessage, quotationFlowApi, type QuotationFile, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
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
  released: 'text-green-800',
  done: 'text-green-800',
  returned: 'text-[#f05335]',
  rejected: 'text-red-700',
};

/** One result line: the state in words, who took the step and when (shown with or without a comment). */
const ResultRow: React.FC<{ title: string; result: SalesPathResult<string>; testId: string }> = ({ title, result, testId }) => (
  <div className="py-2" data-testid={testId} data-state={result.state}>
    <dt className="text-[12px] font-semibold uppercase tracking-wide text-[#3373b5]">{title}</dt>
    <dd className="text-[13px]">
      <span className={`font-bold ${RESULT_TONE[result.state] ?? 'text-[#002f60]'}`}>{result.label}</span>
      {result.by && (
        <span className="text-slate-600">
          {' · '}
          {result.byVerb} {result.by}
        </span>
      )}
      {result.at && <span className="text-slate-600"> · {when(result.at)}</span>}
    </dd>
  </div>
);

/**
 * Technical Office & Costing: first the results stated plainly (the Technical Office's and Costing's, by whom and
 * when), then what they answered and said (returns, rejections, release notes, Costing replies),
 * the drums and containers they planned, the quotation's files, the chat with them, and the progress tracker.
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
  const summary = flow.technicalSummary;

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
        <div className="border-l-4 border-[#f05335] bg-[#fdf0ed] px-3 py-2 text-[13px]" role="note">
          <span className="font-bold text-[#f05335]">Returned by the Technical Office. </span>
          {flow.lastComment ?? 'No comment was given.'}
          <span className="mt-1 block text-slate-600">Send it again, or copy it to a new version to change its lines.</span>
        </div>
      )}
      <section className="eq-card p-4" aria-labelledby="sales-results-title" data-testid="sales-path-results">
        <h3 id="sales-results-title" className="mb-1 font-bold text-[#002f60]">Results · V{flow.versionNo}</h3>
        <dl className="grid gap-x-6 divide-y divide-[#ccdcec] sm:grid-cols-2 sm:divide-y-0">
          <ResultRow title="Technical Office" result={results.technicalOffice} testId="sales-result-technical-office" />
          <ResultRow title="Costing" result={results.costing} testId="sales-result-costing" />
        </dl>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <section className="eq-card p-4" aria-labelledby="sales-answers-title">
            <h3 id="sales-answers-title" className="mb-2 font-bold text-[#002f60]">Answers</h3>
            {answers.length === 0 ? (
              <p className="text-[13px] text-slate-500">No answer from the Technical Office or Costing yet.</p>
            ) : (
              <ul className="divide-y divide-[#ccdcec] text-[13px]" data-testid="sales-answers">
                {answers.map((a) => (
                  <li key={a.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-slate-600">
                      <span className="font-semibold uppercase tracking-wide text-[#3373b5]">{DEPARTMENT_LABEL[a.department] ?? a.department}</span>
                      <span className="font-semibold text-[#002f60]">{a.actionLabel}</span>
                      <span>V{a.versionNo}</span>
                      <span>{a.actorName ?? 'System'}</span>
                      <span className="ml-auto whitespace-nowrap">{when(a.createdAt)}</span>
                    </div>
                    {a.answer && <p className="mt-0.5 font-semibold">{a.answer === 'AVAILABLE' ? 'Available' : 'Not available'}</p>}
                    {a.comment && <p className="mt-0.5 whitespace-pre-wrap text-slate-800">{a.comment}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {summary && (
            <section className="eq-card p-4" aria-label="Drums and containers">
              <h3 className="mb-2 font-bold text-[#002f60]">Drums and containers</h3>
              <p className="text-[13px] text-slate-700" data-testid="sales-technical-summary">
                {summary.cablesWithDrums} of {summary.cables} cables on drums · {summary.drums} drums
                {summary.containers != null ? ` · ${summary.containerMix || `${summary.containers} × ${summary.containerTypeCode ?? 'container'}`}` : ' · no container study yet'}
                {summary.containers != null && summary.containerState ? ` (${summary.containerState === 'FINAL' ? 'final' : summary.containerState === 'LEGACY' ? 'legacy plan, not verified' : 'preliminary'})` : ''}
              </p>
            </section>
          )}

          <section className="eq-card p-4" aria-labelledby="sales-files-title">
            <h3 id="sales-files-title" className="mb-2 font-bold text-[#002f60]">Files</h3>
            {filesError && <p className="text-[13px] text-red-700" role="alert">{filesError}</p>}
            {downloadError && <p className="text-[13px] text-red-700" role="alert">{downloadError}</p>}
            {files && files.length === 0 && <p className="text-[13px] text-slate-500">No files are saved on this quotation.</p>}
            {files && files.length > 0 && (
              <ul className="divide-y divide-[#ccdcec] text-[13px]">
                {files.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-1.5" data-testid="sales-file-row">
                    <span className="flex-1 break-all">{f.fileName}</span>
                    {f.uploadedByDepartment && FILE_SOURCE_LABEL[f.uploadedByDepartment] && (
                      <span className="text-[12px] text-slate-500" data-testid="sales-file-source">Added by {FILE_SOURCE_LABEL[f.uploadedByDepartment]}</span>
                    )}
                    {f.createdAt && <span className="text-[12px] text-slate-500">{when(f.createdAt)}</span>}
                    <button type="button" className="eq-btn2" onClick={() => void download(f)} data-testid="sales-file-download" aria-label={`Download ${f.fileName}`}>Download</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <TechQuoteChat token={token} inquiryId={flow.inquiryId} placeholder="Ask the Technical Office or Costing…" />
        <ClarificationPanel token={token} inquiryId={flow.inquiryId} mode="sales" />
      </div>
      <FlowTracker flow={flow} onOpenVersion={onOpenVersion} />
      <section className="eq-card space-y-2 p-4" aria-label="History" data-testid="sales-flow-history">
        <h3 className="font-bold text-[#002f60]">History</h3>
        <FlowHistory events={flow.events} />
      </section>
    </div>
  );
};
