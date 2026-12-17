import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import { useNavigate } from 'react-router-dom';
import { Lock, Paperclip, Plus, RefreshCw } from 'lucide-react';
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
  type RecalculateLineResult,
  type TechnicalLine,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import { FlowCountersPanel, PriorityBadge, StatusText, toStatusTone } from './FlowBits';
import { FlowTracker } from './FlowTracker';
import { TechQuoteCableGrid } from './TechQuoteCableGrid';
import { TechQuoteCuttingDialog } from './TechQuoteCuttingDialog';
import { TechQuoteAddCable } from './TechQuoteAddCable';
import { TechQuoteRematchAll } from './TechQuoteRematchAll';
import { TechQuoteLineCablePanel } from './TechQuoteLineCablePanel';
import { TechQuoteDecisions } from './TechQuoteDecisions';
import { TechQuoteContainerStudy } from './TechQuoteContainerStudy';
import { TechQuoteActivity, TechQuoteAttachments, TechQuoteChat, TechQuoteStageStrip } from './TechQuotePanels';
import { currentVersionOf, tdsProgress } from './TechQuoteHelpers';

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void>;
}

type PageTab = 'cables' | 'attachments' | 'chat' | 'tracker' | 'activity';
const PAGE_TABS: PageTab[] = ['cables', 'attachments', 'chat', 'tracker', 'activity'];

const RESULT_TONE: Record<RecalculateLineResult['status'], string> = {
  UPDATED: 'text-green-700',
  KEPT: 'text-[#0050a2]',
  SKIPPED: 'text-slate-500',
  FAILED: 'text-red-700',
};

/** Files Sales attached plus the TDS and design files on the cables. */
export function attachmentCount(files: QuotationFile[] | null, lines: TechnicalLine[]): number {
  return (files?.length ?? 0) + lines.reduce((n, l) => n + (l.technicalOffer ? 1 : 0) + (l.designFile ? 1 : 0), 0);
}

/**
 * The Technical Office page for one quotation on the Technical Office path. Header with the stage strip and
 * attachment count; tabs Cables (default) · Attachments · Inquiry chat · Tracker · Activity. The Cables tab
 * holds the cable grid (technical fields only, no prices) with drums, cutting and TDS, one Recalculate for
 * all drums, and the container study under the grid. Read-only until the engineer takes it.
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
  const [tab, setTab] = useState<PageTab>('cables');
  const [chatCount, setChatCount] = useState<number | null>(null);
  const [activityKey, setActivityKey] = useState(0);
  const [recalcResults, setRecalcResults] = useState<RecalculateLineResult[] | null>(null);
  const [recalcBusy, setRecalcBusy] = useState(false);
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
    setRecalcResults(null);
    setChatCount(null);
    setTab('cables');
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
      setActivityKey((k) => k + 1);
    } catch (e) {
      setOpError(flowErrorMessage(e, 'That change was not saved.'));
      // The quotation may have moved on (taken by someone else, released...): show the latest.
      void load(false);
    } finally {
      setBusyLineId(null);
    }
  };

  /** A cable changed from the cable library (specs saved, a rematch used): the server's view replaces ours. */
  const onCableChanged = (next: TechnicalQuotation, message: string) => {
    setTechnical(next);
    setNotice(message);
    setOpError(null);
    setActivityKey((k) => k + 1);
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

  /** One Recalculate for the whole quotation: drums set by hand are kept, the rest are suggested again. */
  const recalculateAll = async () => {
    setRecalcBusy(true);
    setOpError(null);
    setNotice(null);
    try {
      const { results, technical: next } = await quotationFlowApi.recalculateQuotation(token, detail.inquiryId);
      setTechnical(next);
      setRecalcResults(results);
      setActivityKey((k) => k + 1);
      const updated = results.filter((r) => r.status === 'UPDATED').length;
      setNotice(`Drums recalculated: ${updated} of ${results.length} cables updated.`);
    } catch (e) {
      setOpError(flowErrorMessage(e, 'The drums were not recalculated.'));
      void load(false);
    } finally {
      setRecalcBusy(false);
    }
  };

  const onContainersCalculated = () => {
    quotationFlowApi
      .stampContainerStudy(token, detail.inquiryId)
      .then((next) => {
        setTechnical(next);
        setActivityKey((k) => k + 1);
      })
      .catch((e) => setOpError(flowErrorMessage(e, 'The container result was not recorded.')));
  };

  const attachments = attachmentCount(files, technical.lines);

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
            <button
              type="button"
              className="inline-flex items-center gap-1 border border-[#ccdcec] px-2 py-0.5 text-[12px] text-[#002f60] hover:border-[#0050a2]"
              onClick={() => setTab('attachments')}
              title="Open the attachments"
              data-testid="techquote-attachment-count"
            >
              <Paperclip className="h-3.5 w-3.5" /> {files === null ? '…' : attachments} {attachments === 1 ? 'attachment' : 'attachments'}
            </button>
            <PriorityBadge priority={detail.priority} />
            {detail.marketRegionLabel && <span className="border border-[#ccdcec] px-2 py-0.5 text-[12px]">{detail.marketRegionLabel}</span>}
            <StatusText label={detail.whereNow} tone={toStatusTone(detail.toStatus)} />
          </>
        }
      />

      <div className="eq-card space-y-3 p-4">
        <TechQuoteStageStrip stage={detail.stage} toStatus={detail.toStatus} />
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

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-3">
          <Tabs
            items={[
              { id: 'cables', label: `Cables (${technical.lines.length})` },
              { id: 'attachments', label: files === null ? 'Attachments' : `Attachments (${attachments})` },
              { id: 'chat', label: chatCount ? `Inquiry chat (${chatCount})` : 'Inquiry chat' },
              { id: 'tracker', label: 'Tracker' },
              { id: 'activity', label: 'Activity' },
            ]}
            activeId={tab}
            onChange={(id) => setTab(PAGE_TABS.includes(id as PageTab) ? (id as PageTab) : 'cables')}
          />

          {tab === 'attachments' && (
            <TechQuoteAttachments
              files={files}
              filesError={filesError}
              lines={technical.lines}
              onDownloadSalesFile={(f) => download(() => quotationFlowApi.downloadFile(token, detail.inquiryId, f))}
              onDownloadLineFile={(line, f) => download(() => quotationFlowApi.downloadLineFile(token, detail.inquiryId, line.id, f))}
            />
          )}
          {tab === 'chat' && <TechQuoteChat token={token} inquiryId={detail.inquiryId} onCount={setChatCount} />}
          {tab === 'tracker' && <FlowTracker flow={detail} onOpenVersion={(id) => navigate(quotationFlowLinks.technicalOffice(id))} />}
          {tab === 'activity' && <TechQuoteActivity token={token} inquiryId={detail.inquiryId} events={detail.events} refreshKey={activityKey} />}

          {tab === 'cables' && (
            <>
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
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="eq-btn2 inline-flex items-center gap-1"
                      disabled={recalcBusy || technical.lines.length === 0}
                      title="Suggest drums again for every cable. Drums you set by hand are kept."
                      data-testid="techquote-recalculate-all"
                      onClick={() =>
                        setConfirm({
                          title: 'Recalculate drums?',
                          message:
                            'Drums are suggested again for every cable from its required length and tolerance. Cables whose drums you set by hand keep them. The container study may need a new calculation after this.',
                          confirmLabel: 'Recalculate drums',
                          run: recalculateAll,
                        })
                      }
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${recalcBusy ? 'animate-spin' : ''}`} /> {recalcBusy ? 'Recalculating…' : 'Recalculate drums'}
                    </button>
                    <TechQuoteRematchAll token={token} inquiryId={detail.inquiryId} canEdit={canEdit} disabled={technical.lines.length === 0} onChanged={onCableChanged} />
                    {!addingCable && (
                      <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setAddingCable(true)} data-testid="techquote-open-add-cable">
                        <Plus className="h-3.5 w-3.5" /> Add cable
                      </button>
                    )}
                  </div>
                )}
              </div>

              {recalcResults && recalcResults.length > 0 && (
                <div className="border border-[#ccdcec] bg-white px-3 py-2 text-[12px]" role="status" data-testid="techquote-recalc-results">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#002f60]">Recalculate result</span>
                    <button type="button" className="text-[#0050a2] underline" onClick={() => setRecalcResults(null)}>
                      Hide
                    </button>
                  </div>
                  <ul className="mt-1 space-y-0.5">
                    {recalcResults.map((r) => (
                      <li key={r.lineId}>
                        <span className="font-semibold">Line {r.lineNumber}: </span>
                        <span className={RESULT_TONE[r.status]}>{r.message}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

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
                    setActivityKey((k) => k + 1);
                  }}
                />
              )}

              <TechQuoteCableGrid
                lines={technical.lines}
                canEdit={canEdit}
                renderLineExtra={(line) => <TechQuoteLineCablePanel token={token} inquiryId={detail.inquiryId} line={line} canEdit={canEdit} onChanged={onCableChanged} />}
                busyLineId={busyLineId}
                drums={technical.drums}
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
                onDownloadDesign={(line) => {
                  const f = line.designFile;
                  if (f) download(() => quotationFlowApi.downloadLineFile(token, detail.inquiryId, line.id, f));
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

              <TechQuoteContainerStudy
                inquiryId={detail.inquiryId}
                shownByDefault={technical.containerStudyShownByDefault ?? detail.containerStudyShownByDefault}
                hiddenReason={technical.containerStudyHiddenReason ?? null}
                marketRegion={technical.marketRegion}
                canEdit={canEdit}
                stamp={technical.containerStudy}
                lines={technical.lines}
                drums={technical.drums}
                onCalculated={onContainersCalculated}
              />
            </>
          )}
        </div>

        <aside className="space-y-4">
          <TechQuoteDecisions token={token} detail={detail} tds={tds} onChanged={onDecision} />
        </aside>
      </div>

      <TechQuoteCuttingDialog
        token={token}
        inquiryId={detail.inquiryId}
        line={cuttingLine}
        canEdit={canEdit}
        onClose={() => setCuttingLineId(null)}
        onUpdated={(next) => {
          setTechnical(next);
          setOpError(null);
          setNotice('Cutting and drums saved.');
          setActivityKey((k) => k + 1);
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
