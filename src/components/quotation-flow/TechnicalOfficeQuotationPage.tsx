import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import { useNavigate } from 'react-router-dom';
import { Download, Lock, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { PageHeader } from '../ui/PageHeader';
import { Tabs } from '../ui/Tabs';
import { Modal } from '../ui/Modal';
import { ErrorState } from '../ui/ErrorState';
import { LoadingState } from '../ui/LoadingState';
import {
  ACTION_LABEL,
  flowErrorMessage,
  quotationFlowApi,
  quotationFlowLinks,
  type FlowAction,
  type QuotationFile,
  type QuotationFlowDetail,
  type TechnicalLine,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import { FlowCountersPanel, PriorityBadge, StatusText, toStatusTone } from './FlowBits';
import { FlowTracker } from './FlowTracker';
import { TechQuoteCableGrid } from './TechQuoteCableGrid';
import { TechQuoteCuttingDialog } from './TechQuoteCuttingDialog';
import { TechQuoteAddCable } from './TechQuoteAddCable';
import { TechQuoteDecisions } from './TechQuoteDecisions';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';
import { currentVersionOf, tdsProgress } from './TechQuoteHelpers';

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void>;
}

const fileSize = (bytes?: number | null) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * The Technical Office page for one quotation on the Technical Office path: the cables (technical fields
 * only, no prices), their drums and cutting lengths, the technical offer (TDS) per cable, the files Sales
 * attached, the container study, and the decisions. Read-only until the engineer takes it.
 */
export const TechnicalOfficeQuotationPage: React.FC<{ inquiryId: string }> = ({ inquiryId }) => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<QuotationFlowDetail | null>(null);
  const [technical, setTechnical] = useState<TechnicalQuotation | null>(null);
  const [files, setFiles] = useState<QuotationFile[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<'cables' | 'progress'>('cables');
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  const [cuttingLineId, setCuttingLineId] = useState<string | null>(null);
  const [addingCable, setAddingCable] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const loadSeq = useRef(0);

  const load = useCallback(
    async (initial: boolean) => {
      if (!jwtToken) return;
      const seq = ++loadSeq.current;
      if (initial) setLoading(true);
      try {
        const [d, t] = await Promise.all([quotationFlowApi.detail(jwtToken, inquiryId), quotationFlowApi.technical(jwtToken, inquiryId)]);
        if (seq !== loadSeq.current) return;
        setDetail(d);
        setTechnical(t);
        setLoadError(null);
      } catch (e) {
        if (seq !== loadSeq.current) return;
        setLoadError(flowErrorMessage(e, 'The quotation could not be opened.'));
      } finally {
        if (seq === loadSeq.current && initial) setLoading(false);
      }
      quotationFlowApi
        .files(jwtToken, inquiryId)
        .then((f) => {
          if (seq !== loadSeq.current) return;
          setFiles(f);
          setFilesError(null);
        })
        .catch((e) => {
          if (seq === loadSeq.current) setFilesError(flowErrorMessage(e, 'The Sales files could not be listed.'));
        });
    },
    [inquiryId, jwtToken]
  );

  useEffect(() => {
    setDetail(null);
    setTechnical(null);
    setFiles(null);
    setNotice(null);
    setOpError(null);
    setAddingCable(false);
    setCuttingLineId(null);
    void load(true);
  }, [load]);

  if (!jwtToken) {
    return <ErrorState title="Sign in required" message="Sign in to open this quotation." />;
  }
  if (loading && !detail) return <LoadingState text="Opening the quotation…" />;
  if (!detail || !technical) {
    return (
      <ErrorState
        title="The quotation could not be opened"
        message={loadError ?? 'Something went wrong.'}
        next={
          <button type="button" className="eq-btn2" onClick={() => void load(true)}>
            Try again
          </button>
        }
      />
    );
  }

  const token = jwtToken;
  const canEdit = technical.canEdit;
  const tds = tdsProgress(technical.lines);
  const currentVersion = currentVersionOf(detail);
  const cuttingLine = cuttingLineId ? technical.lines.find((l) => l.id === cuttingLineId) ?? null : null;

  /** Runs a change on one cable; on success the server's new technical view replaces ours. */
  const lineOp = async (line: TechnicalLine, op: () => Promise<TechnicalQuotation>, done: string) => {
    setBusyLineId(line.id);
    setOpError(null);
    setNotice(null);
    try {
      const next = await op();
      setTechnical(next);
      setNotice(done);
    } catch (e) {
      setOpError(flowErrorMessage(e, 'That change was not saved.'));
      // The quotation may have moved on (taken by someone else, released...): show the latest.
      void load(false);
    } finally {
      setBusyLineId(null);
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      await confirm.run();
    } finally {
      setConfirmBusy(false);
      setConfirm(null);
    }
  };

  const onDecision = (action: FlowAction | null) => {
    setOpError(null);
    setNotice(action ? `${ACTION_DONE_LABEL[action]}.` : null);
    void load(false);
  };

  const download = (fn: () => Promise<void>) => {
    setOpError(null);
    fn().catch((e) => setOpError(flowErrorMessage(e, 'The file could not be downloaded.')));
  };

  return (
    <div className="space-y-4" data-testid="techquote-page">
      <PageHeader
        breadcrumbs={[
          { label: 'Technical Office', onClick: () => navigate('/internal/technical-office') },
          { label: detail.inquiryNumber },
        ]}
        title={
          <span>
            {detail.inquiryNumber} <span className="text-slate-500">· V{detail.versionNo}</span>
          </span>
        }
        description={[detail.customerName, detail.projectName].filter(Boolean).join(' · ') || undefined}
        actions={
          <>
            <PriorityBadge priority={detail.priority} />
            {detail.marketRegionLabel && <span className="border border-[#ccdcec] px-2 py-0.5 text-[12px]">{detail.marketRegionLabel}</span>}
            <StatusText label={detail.whereNow} tone={toStatusTone(detail.toStatus)} />
          </>
        }
      />

      <div className="eq-card space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4 lg:grid-cols-6">
          <div>
            <div className="text-[11px] uppercase text-slate-500">Customer</div>
            <div className="font-semibold text-[#002f60]">{detail.customerName ?? '—'}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Project</div>
            <div className="font-semibold text-[#002f60]">{detail.projectName ?? '—'}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Region</div>
            <div className="font-semibold text-[#002f60]">{detail.marketRegionLabel ?? '—'}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Where now</div>
            <div className="font-semibold text-[#002f60]">{detail.whereNow}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Engineer</div>
            <div className="font-semibold text-[#002f60]">{detail.holderName ?? 'Not taken yet'}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-slate-500">Sales</div>
            <div className="font-semibold text-[#002f60]">{detail.salesUserName ?? '—'}</div>
          </div>
          {technical.customerReference && (
            <div>
              <div className="text-[11px] uppercase text-slate-500">Customer reference</div>
              <div className="font-semibold text-[#002f60]">{technical.customerReference}</div>
            </div>
          )}
        </div>
        {detail.lastComment && (
          <div className="border-l-4 border-[#f05335] bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
            <span className="font-semibold">Last comment: </span>
            {detail.lastComment}
          </div>
        )}
        <FlowCountersPanel counters={detail.counters} />
      </div>

      {!detail.isCurrent && (
        <div className="flex flex-wrap items-center gap-3 border border-[#f05335] bg-orange-50 px-4 py-3 text-[13px] text-[#002f60]" role="status" data-testid="techquote-earlier-version">
          <Lock className="h-4 w-4 text-[#f05335]" />
          <span>This is an earlier version (V{detail.versionNo}) and is read-only.</span>
          {currentVersion && (
            <button type="button" className="eq-btn2" onClick={() => navigate(quotationFlowLinks.technicalOffice(currentVersion.id))}>
              Open the current version (V{currentVersion.versionNo})
            </button>
          )}
        </div>
      )}
      {detail.isCurrent && !canEdit && technical.lockedReason && (
        <div className="flex items-center gap-2 border border-[#ccdcec] bg-[#f2f6fb] px-4 py-3 text-[13px] text-[#002f60]" role="status" data-testid="techquote-locked">
          <Lock className="h-4 w-4 text-[#0050a2]" />
          <span>{technical.lockedReason}</span>
        </div>
      )}

      {loadError && (
        <ErrorState
          title="The latest state could not be loaded"
          message={loadError}
          next={
            <button type="button" className="eq-btn2" onClick={() => void load(false)}>
              Reload
            </button>
          }
        />
      )}
      {opError && <ErrorState title="That did not go through" message={opError} />}
      {notice && !opError && (
        <p className="border border-green-600 bg-green-50 px-3 py-2 text-[13px] text-green-800" role="status">
          {notice}
        </p>
      )}

      <Tabs
        items={[
          { id: 'cables', label: `Cables (${technical.lines.length})` },
          { id: 'progress', label: 'Progress' },
        ]}
        activeId={tab}
        onChange={(id) => setTab(id === 'progress' ? 'progress' : 'cables')}
      />

      {tab === 'progress' ? (
        <FlowTracker flow={detail} onOpenVersion={(id) => navigate(quotationFlowLinks.technicalOffice(id))} />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <h2 className="font-bold text-[#002f60]">Cables</h2>
                <span
                  className={`border px-2 py-0.5 text-[12px] font-semibold tabular-nums ${tds.complete ? 'border-green-600 text-green-700' : 'border-[#f05335] text-[#f05335]'}`}
                  data-testid="techquote-tds-counter"
                  title="Every cable needs its technical offer (TDS) file before release"
                >
                  TDS {tds.done} of {tds.total}
                </span>
              </div>
              {canEdit && !addingCable && (
                <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setAddingCable(true)} data-testid="techquote-open-add-cable">
                  <Plus className="h-3.5 w-3.5" /> Add cable
                </button>
              )}
            </div>

            {canEdit && addingCable && (
              <TechQuoteAddCable
                token={token}
                inquiryId={detail.inquiryId}
                adverseConnected={technical.adverseConnected}
                onClose={() => setAddingCable(false)}
                onAdded={(next) => {
                  setTechnical(next);
                  setNotice('Cable added.');
                  setOpError(null);
                }}
              />
            )}

            <TechQuoteCableGrid
              lines={technical.lines}
              canEdit={canEdit}
              busyLineId={busyLineId}
              onSaveDescription2={(line, value) =>
                void lineOp(line, () => quotationFlowApi.updateLine(token, detail.inquiryId, line.id, { description2: value }), 'Description 2 saved.')
              }
              onSaveRequiredLength={(line, metres) =>
                void lineOp(line, () => quotationFlowApi.updateLine(token, detail.inquiryId, line.id, { requestedLengthMeters: metres }), 'Required length saved.')
              }
              onOpenCutting={(line) => setCuttingLineId(line.id)}
              onUploadTds={(line, file) =>
                void lineOp(line, () => quotationFlowApi.uploadTechnicalOffer(token, detail.inquiryId, line.id, file), `Technical offer uploaded for line ${line.lineNumber}.`)
              }
              onDownloadTds={(line) => {
                const offer = line.technicalOffer;
                if (offer) download(() => quotationFlowApi.downloadTechnicalOffer(token, detail.inquiryId, line.id, offer));
              }}
              onRemoveTds={(line) => {
                const offer = line.technicalOffer;
                if (!offer) return;
                setConfirm({
                  title: 'Remove the technical offer?',
                  message: `The TDS file “${offer.fileName}” is removed from line ${line.lineNumber}. The quotation cannot be released until this cable has one again.`,
                  confirmLabel: 'Remove TDS',
                  danger: true,
                  run: () => lineOp(line, () => quotationFlowApi.removeTechnicalOffer(token, detail.inquiryId, line.id, offer.id), 'Technical offer removed.'),
                });
              }}
              onDelete={(line) =>
                setConfirm({
                  title: 'Delete this cable?',
                  message: `Line ${line.lineNumber} (${line.itemCode ?? line.materialNumber ?? 'cable'}) is removed from the quotation with its drums and technical offer.`,
                  confirmLabel: 'Delete cable',
                  danger: true,
                  run: () => lineOp(line, () => quotationFlowApi.deleteLine(token, detail.inquiryId, line.id), 'Cable deleted.'),
                })
              }
            />
          </div>

          <aside className="space-y-4">
            <TechQuoteDecisions token={token} detail={detail} tds={tds} onChanged={onDecision} />

            <div className="eq-card space-y-2 p-4" data-testid="techquote-sales-files">
              <h3 className="font-bold text-[#002f60]">Files from Sales</h3>
              {filesError ? (
                <p className="text-[12px] text-red-700">{filesError}</p>
              ) : files === null ? (
                <p className="text-[12px] text-slate-500">Loading…</p>
              ) : files.length === 0 ? (
                <p className="text-[12px] text-slate-500">Sales attached no files.</p>
              ) : (
                <ul className="space-y-1.5">
                  {files.map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-2 border border-[#ccdcec] px-2 py-1.5 text-[12px]">
                      <span className="min-w-0 truncate" title={f.fileName}>
                        {f.fileName}
                        {f.byteSize ? <span className="ml-1 text-slate-500">{fileSize(f.byteSize)}</span> : null}
                      </span>
                      <button
                        type="button"
                        className="eq-btn2 shrink-0"
                        aria-label={`Download ${f.fileName}`}
                        title="Download"
                        onClick={() => download(() => quotationFlowApi.downloadFile(token, detail.inquiryId, f))}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <TechQuoteContainerStudy
              inquiryId={detail.inquiryId}
              shownByDefault={detail.containerStudyShownByDefault}
              regionLabel={detail.marketRegionLabel}
            />
          </aside>
        </div>
      )}

      <TechQuoteCuttingDialog
        token={token}
        inquiryId={detail.inquiryId}
        line={cuttingLine}
        canEdit={canEdit}
        onClose={() => setCuttingLineId(null)}
        onUpdated={(next) => {
          setTechnical(next);
          setOpError(null);
          setNotice('Cutting lengths saved.');
        }}
      />

      {confirm && (
        <Modal
          open
          onClose={confirmBusy ? () => undefined : () => setConfirm(null)}
          title={confirm.title}
          footer={
            <>
              <button type="button" className="eq-btn2" onClick={() => setConfirm(null)} disabled={confirmBusy}>
                Cancel
              </button>
              <button
                type="button"
                className={confirm.danger ? 'eq-btn border-red-700 bg-red-700 hover:bg-red-800' : 'eq-btn'}
                onClick={() => void runConfirm()}
                disabled={confirmBusy}
                data-testid="techquote-confirm"
              >
                {confirmBusy ? 'Working…' : confirm.confirmLabel}
              </button>
            </>
          }
        >
          <p className="text-[13px] text-slate-700">{confirm.message}</p>
        </Modal>
      )}
    </div>
  );
};

export default TechnicalOfficeQuotationPage;
