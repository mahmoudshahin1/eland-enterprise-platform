import React, { useEffect, useState } from 'react';
import { Download, Paperclip } from 'lucide-react';
import { Modal } from '../ui/Modal';
import {
  flowErrorMessage,
  quotationFlowApi,
  type QuotationFile,
  type QuotationFlowDetail,
  type TechnicalLine,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import { TechQuoteCableGrid, TechQuoteDrumRows } from './TechQuoteCableGrid';
import { DownloadAllSheetsButton } from './DownloadAllSheetsButton';
import { latestEvent } from './DeptBoxModel';
import { UrgentPanel } from './UrgentPanel';
import { CombinedOfferPanel } from './CombinedOfferPanel';
import { QuotationFilesPanel } from './QuotationFilesPanel';

const noop = () => undefined;

export interface CostingTechnicalPanelProps {
  flow: QuotationFlowDetail;
  technical: TechnicalQuotation | null;
  files: QuotationFile[] | null;
  loading?: boolean;
  error?: string | null;
  /** The one button that downloads every cable's TDS and technical sheet. */
  downloadAll?: React.ReactNode;
  onDownloadTds?: (line: TechnicalLine) => void;
  onOpenApprovedTds?: (line: TechnicalLine) => void;
  onDownloadTechSheet?: (line: TechnicalLine) => void;
  onDownloadFile?: (file: QuotationFile) => void;
  /** R13-5: Costing owns the quotation and an approved Urgent request deferred the technical offer to it. */
  canUploadTds?: boolean;
  onUploadTds?: (line: TechnicalLine, file: File) => void;
  onRemoveTds?: (line: TechnicalLine) => void;
  /** Extra panels (Urgent state, combined offer, files) shown above the cables. */
  extra?: React.ReactNode;
}

const fileSize = (bytes: number | null | undefined) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * What Costing reads on a quotation, without opening another screen: the question from Sales (if that is
 * why it is here), the engineer's release comment, the drums and containers handed over, the cables with
 * their drums, and the files. Read-only; no prices are added here.
 */
export const CostingTechnicalPanel: React.FC<CostingTechnicalPanelProps> = ({ flow, technical, files, loading, error, onDownloadTds, onOpenApprovedTds, onDownloadTechSheet, onDownloadFile, canUploadTds, onUploadTds, onRemoveTds, extra, downloadAll }) => {
  const [drumLine, setDrumLine] = useState<TechnicalLine | null>(null);
  const question = flow.stage === 'COSTING_QUESTION' ? latestEvent(flow.events, 'send_to_costing') : null;
  const release = latestEvent(flow.events, 'release');
  const summary = flow.technicalSummary ?? null;

  return (
    <section className="eq-panel space-y-4 p-4" aria-label="Technical view" data-testid="costing-technical-view">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="eq-h2">Technical view</h3>
        <span className="text-[12px] text-slate-500">
          {flow.inquiryNumber} V{flow.versionNo}
          {flow.customerName ? ` · ${flow.customerName}` : ''}
          {flow.projectName ? ` · ${flow.projectName}` : ''}
        </span>
      </div>

      {question?.comment && (
        <div className="border-l-4 border-accent-500 bg-accent-50 px-3 py-2 text-[13px]" data-testid="costing-question">
          <div className="font-semibold text-ink">Question from Sales{question.actorName ? ` (${question.actorName})` : ''}</div>
          <p className="whitespace-pre-wrap text-slate-700">{question.comment}</p>
          <p className="mt-1 text-[12px] text-slate-500">Use Reply to Sales to answer. It goes back to Sales with your answer.</p>
        </div>
      )}

      {release && (
        <div className="border-l-4 border-brand-500 bg-brand-surface px-3 py-2 text-[13px]" data-testid="costing-engineer-comment">
          <div className="font-semibold text-ink">Engineer comment{release.actorName ? ` (${release.actorName})` : ''}</div>
          <p className="whitespace-pre-wrap text-slate-700">{release.comment || 'No comment on release.'}</p>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2" data-testid="costing-technical-summary">
        <div className="border border-line px-3 py-2">
          <div className="text-[11px] text-slate-500">Cables</div>
          <div className="text-lg font-bold tabular-nums text-ink">{summary ? summary.cables : technical ? technical.lines.length : '—'}</div>
        </div>
        <div className="border border-line px-3 py-2">
          <div className="text-[11px] text-slate-500">Drums</div>
          <div className="text-lg font-bold tabular-nums text-ink">{summary ? summary.drums : '—'}</div>
        </div>
        <div className="border border-line px-3 py-2">
          <div className="text-[11px] text-slate-500">Containers</div>
          <div className="text-lg font-bold tabular-nums text-ink">
            {summary && summary.containers !== null ? (summary.containerMix ? <span data-testid="costing-container-mix">{summary.containerMix}</span> : summary.containers) : '—'}
            {summary?.containerTypeCode && !summary.containerMix && <span className="ml-1 text-[12px] font-semibold text-slate-600">{summary.containerTypeCode}</span>}
          </div>
          {summary && summary.containers !== null && summary.containerState && (
            <div className="text-[11px] font-semibold text-slate-600" data-testid="costing-container-state">
              {summary.containerState === 'FINAL' ? 'Final: verified' : summary.containerState === 'LEGACY' ? 'Legacy plan, not verified' : 'Preliminary: not verified'}
            </div>
          )}
          {summary && summary.containers === null && <div className="text-[11px] text-slate-500">No container study</div>}
          {summary && summary.containers !== null && !summary.containerTypeSelected && <div className="text-[11px] text-slate-500">Recommended type</div>}
        </div>
      </div>

      {error && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">
          {error}
        </p>
      )}

      {extra}

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold text-ink">Cables and drums</h4>
          {downloadAll}
        </div>
        {technical ? (
          <TechQuoteCableGrid
            lines={technical.lines}
            canEdit={false}
            canEditTds={Boolean(canUploadTds)}
            busyLineId={null}
            onSaveDescription2={noop}
            onSaveRequiredLength={noop}
            onOpenCutting={(line) => setDrumLine(line)}
            onUploadTds={onUploadTds ?? noop}
            onDownloadTds={onDownloadTds ?? noop}
            onOpenApprovedTds={onOpenApprovedTds}
            onDownloadTechSheet={onDownloadTechSheet}
            onRemoveTds={onRemoveTds ?? noop}
            onDelete={noop}
          />
        ) : (
          <p className="text-[13px] text-slate-500">{loading ? 'Loading…' : 'The cables could not be loaded.'}</p>
        )}
      </div>

      <div>
        <h4 className="mb-2 font-semibold text-ink">Files from Sales</h4>
        {files === null ? (
          <p className="text-[13px] text-slate-500">{loading ? 'Loading…' : 'The files could not be loaded.'}</p>
        ) : files.length === 0 ? (
          <p className="text-[13px] text-slate-500">Sales attached no files. The engineer's TDS for each cable is in the TDS column above.</p>
        ) : (
          <ul className="divide-y divide-line border border-line" data-testid="costing-files">
            {files.map((f) => (
              <li key={f.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
                <Paperclip className="h-3.5 w-3.5 text-slate-500" aria-hidden />
                <span className="min-w-0 flex-1 truncate" title={f.fileName}>{f.fileName}</span>
                <span className="text-[12px] text-slate-500">{fileSize(f.byteSize)}</span>
                {onDownloadFile && (
                  <button type="button" className="eq-btn2" aria-label={`Download ${f.fileName}`} onClick={() => onDownloadFile(f)}>
                    <Download className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {drumLine && (
        <Modal open onClose={() => setDrumLine(null)} title={`Drums of line ${drumLine.lineNumber}`} widthClassName="max-w-3xl">
          <TechQuoteDrumRows line={drumLine} />
        </Modal>
      )}
    </section>
  );
};

/** Loads the technical view and files of the selected quotation for the Costing box. */
export const CostingTechnicalView: React.FC<{ token: string; flow: QuotationFlowDetail; reloadKey?: number }> = ({ token, flow, reloadKey }) => {
  const [technical, setTechnical] = useState<TechnicalQuotation | null>(null);
  const [files, setFiles] = useState<QuotationFile[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [urgentApproved, setUrgentApproved] = useState(false);
  const [version, setVersion] = useState(0);
  const [rejectedPrices, setRejectedPrices] = useState<string[]>([]);
  const inquiryId = flow.inquiryId;
  // Costing writes here only while it owns the quotation (R13-3) and an approved Urgent request deferred the technical offer.
  const costingOwns = flow.owner?.department === 'COSTING';
  const canWriteTds = costingOwns && urgentApproved;

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    setTechnical(null);
    setFiles(null);
    Promise.allSettled([quotationFlowApi.technical(token, inquiryId), quotationFlowApi.files(token, inquiryId), quotationFlowApi.urgentState(token, inquiryId)]).then(([t, f, u]) => {
      if (!live) return;
      if (t.status === 'fulfilled') setTechnical(t.value);
      if (f.status === 'fulfilled') setFiles(f.value);
      setUrgentApproved(u.status === 'fulfilled' && u.value.request?.status === 'APPROVED');
      const failed = t.status === 'rejected' ? t.reason : f.status === 'rejected' ? f.reason : null;
      setError(failed ? flowErrorMessage(failed, 'Part of the technical view could not be loaded.') : null);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [token, inquiryId, reloadKey, version]);

  // R13-14.5: once Costing finished this quotation, a price it typed there may have been rejected (before that, the cost preview says it).
  const costed = flow.events.some((e) => e.action === 'costing_complete') && !flow.availableActions.includes('costing_complete');
  useEffect(() => {
    let live = true;
    setRejectedPrices([]);
    if (costed) {
      quotationFlowApi
        .rejectedPrices(token, inquiryId)
        .then((r) => live && setRejectedPrices(r.notices ?? []))
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [token, inquiryId, reloadKey, costed]);

  const download = (run: () => Promise<void>) => {
    setDownloadError(null);
    run().catch((e) => setDownloadError(flowErrorMessage(e, 'The file could not be downloaded.')));
  };

  return (
    <CostingTechnicalPanel
      flow={flow}
      technical={technical}
      files={files}
      loading={loading}
      error={error ?? downloadError}
      onDownloadTds={(line) => {
        const file = line.technicalOffer;
        if (file) download(() => quotationFlowApi.downloadTechnicalOffer(token, inquiryId, line.id, file));
      }}
      onOpenApprovedTds={(line) => {
        const tds = line.approvedTds;
        if (tds) download(() => quotationFlowApi.downloadApprovedTds(token, inquiryId, line.id, tds));
      }}
      onDownloadTechSheet={(line) => {
        const sheet = line.technicalSheet;
        if (sheet) download(() => quotationFlowApi.downloadTechnicalSheet(token, inquiryId, line.id, sheet));
      }}
      onDownloadFile={(file) => download(() => quotationFlowApi.downloadFile(token, inquiryId, file))}
      canUploadTds={canWriteTds}
      downloadAll={<DownloadAllSheetsButton token={token} inquiryId={inquiryId} lines={technical?.lines ?? []} zipName={`${flow.inquiryNumber}-V${flow.versionNo}-TDS-and-sheets.zip`} onError={setDownloadError} />}
      onUploadTds={(line, file) =>
        download(async () => {
          setTechnical(await quotationFlowApi.uploadTechnicalOffer(token, inquiryId, line.id, file));
        })
      }
      onRemoveTds={(line) => {
        const offer = line.technicalOffer;
        if (offer) download(async () => setTechnical(await quotationFlowApi.removeTechnicalOffer(token, inquiryId, line.id, offer.id)));
      }}
      extra={
        <div className="space-y-3">
          {rejectedPrices.length > 0 && (
            <div className="border-l-4 border-accent-500 bg-accent-50 px-3 py-2 text-[13px] font-semibold text-accent-700" role="status" data-testid="costing-rejected-prices">
              {rejectedPrices.map((n) => (
                <p key={n}>{n}</p>
              ))}
            </div>
          )}
          <UrgentPanel token={token} inquiryId={inquiryId} reloadKey={reloadKey} />
          {canWriteTds && (technical?.lines ?? []).some((l) => !l.technicalOffer && !l.approvedTds) && (
            <p className="border-l-4 border-accent-500 bg-accent-50 px-3 py-2 text-[13px] font-semibold text-accent-700" role="status" data-testid="costing-urgent-tds">
              Urgent is approved: upload the technical offer (TDS) of every cable here before Costing done. The offer cannot be issued without it.
            </p>
          )}
          <CombinedOfferPanel token={token} inquiryId={inquiryId} lines={technical?.lines ?? []} canWrite={canWriteTds} reloadKey={version} onSaved={(next) => setTechnical(next)} />
          <QuotationFilesPanel token={token} inquiryId={inquiryId} canWrite={costingOwns} files={files} onChanged={() => setVersion((n) => n + 1)} />
        </div>
      }
    />
  );
};
