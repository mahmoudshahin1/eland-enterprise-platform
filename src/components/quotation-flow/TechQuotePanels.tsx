import React, { useEffect, useState } from 'react';
import { Download, Check } from 'lucide-react';
import {
  flowErrorMessage,
  quotationFlowApi,
  type FlowEvent,
  type QuotationFile,
  type TechnicalActivityItem,
  type TechnicalLine,
  type TechnicalOfferFile,
} from '../../services/quotationFlowApiService';
import { staffRoleLabel } from '../../domain/staffRoleLabel';
import { cairoDateTime } from '../../domain/cairoDateTime';
import { flowStageSteps, type StageStep } from './TechQuoteHelpers';

/** "22 Dec" or "22 Dec, 09:20", Cairo time, as the route writes its dates. */
const shortDay = (iso: string, withTime = false) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}), timeZone: 'Africa/Cairo' });

const STEP_CLASS: Record<StageStep['state'], { dot: string; text: string }> = {
  done: { dot: 'border-brand-500 bg-brand-500', text: 'font-bold text-ink' },
  current: { dot: 'border-accent-500 bg-white ring-2 ring-accent-500/30', text: 'font-bold text-accent-700' },
  todo: { dot: 'border-line bg-white', text: 'text-slate-400' },
  stopped: { dot: 'border-red-700 bg-red-700', text: 'font-bold text-red-700' },
};

/** Sales ● Technical Office ● Costing ● Sales, with the current stage lit. */
export const TechQuoteStageStrip: React.FC<{ stage: string; toStatus: string; wide?: boolean; since?: string | null; sent?: string | null }> = ({ stage, toStatus, wide = false, since, sent }) => {
  const steps = flowStageSteps({ stage, toStatus });
  if (wide) {
    // The design's route: a line across the card, each step under its mark; the current one says since when.
    return (
      <ol className="flex text-[12px] max-sm:flex-col" aria-label="Where the quotation is" data-testid="techquote-stage-strip">
        {steps.map((s, i) => (
          <li key={s.key} className={`min-w-0 max-sm:grid max-sm:grid-cols-[16px_1fr_auto] max-sm:items-start max-sm:gap-x-3 ${i < steps.length - 1 ? 'sm:flex-1' : ''}`} aria-current={s.state === 'current' ? 'step' : undefined} data-state={s.state}>
            <div className="flex items-center max-sm:row-span-2 max-sm:flex-col max-sm:self-stretch">
              <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 ${STEP_CLASS[s.state].dot}`} aria-hidden>
                {s.state === 'done' && <Check className="h-2.5 w-2.5 text-white" strokeWidth={4} />}
              </span>
              {i < steps.length - 1 && <span className={`h-0.5 flex-1 max-sm:h-auto max-sm:min-h-3 max-sm:w-0.5 ${steps[i + 1].state === 'todo' ? 'bg-line' : 'bg-brand-500'}`} aria-hidden />}
            </div>
            <div className={`mt-1 whitespace-nowrap max-sm:mt-0 ${STEP_CLASS[s.state].text}`}>
              {s.label}
              {s.state === 'stopped' ? ' (rejected)' : ''}
            </div>
            {i === 0 && s.state === 'done' && sent && <div className="text-muted max-sm:col-start-3 max-sm:row-start-1">{shortDay(sent)}</div>}
            {s.state === 'current' && since && <div className="text-muted max-sm:col-start-3 max-sm:row-start-1">since {shortDay(since, true)}</div>}
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[12px]" aria-label="Where the quotation is" data-testid="techquote-stage-strip">
      {steps.map((s, i) => (
        <li key={s.key} className="flex items-center gap-1" aria-current={s.state === 'current' ? 'step' : undefined} data-state={s.state}>
          {i > 0 && <span className={`mx-1 h-px w-6 ${s.state === 'todo' ? 'bg-line' : 'bg-brand-500'}`} aria-hidden />}
          <span className={`inline-block h-2.5 w-2.5 rounded-full border ${STEP_CLASS[s.state].dot}`} aria-hidden />
          <span className={STEP_CLASS[s.state].text}>
            {s.label}
            {s.state === 'stopped' ? ' (rejected)' : ''}
          </span>
        </li>
      ))}
    </ol>
  );
};

const fileSize = (bytes?: number | null) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const FileRow: React.FC<{ name: string; size?: number | null; note?: string; onDownload: () => void }> = ({ name, size, note, onDownload }) => (
  <li className="flex items-center justify-between gap-2 border border-line px-2 py-1.5 text-[12px]">
    <span className="min-w-0 truncate" title={name}>
      {note && <span className="mr-1 font-semibold text-ink">{note}</span>}
      {name}
      {size ? <span className="ml-1 text-slate-500">{fileSize(size)}</span> : null}
    </span>
    <button type="button" className="eq-btn2 shrink-0" aria-label={`Download ${name}`} title="Download" onClick={onDownload}>
      <Download className="h-3.5 w-3.5" />
    </button>
  </li>
);

/** The files Sales attached, and the engineer's technical files (TDS and design files) per cable. */
export const TechQuoteAttachments: React.FC<{
  files: QuotationFile[] | null;
  filesError: string | null;
  lines: TechnicalLine[];
  onDownloadSalesFile: (file: QuotationFile) => void;
  onDownloadLineFile: (line: TechnicalLine, file: TechnicalOfferFile) => void;
}> = ({ files, filesError, lines, onDownloadSalesFile, onDownloadLineFile }) => {
  const technical = lines.flatMap((l) => [
    ...(l.technicalOffer ? [{ line: l, file: l.technicalOffer, note: `Line ${l.lineNumber} TDS` }] : []),
    ...(l.designFile ? [{ line: l, file: l.designFile, note: `Line ${l.lineNumber} design` }] : []),
  ]);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" data-testid="techquote-attachments">
      <div className="eq-card space-y-2 p-4" data-testid="techquote-sales-files">
        <h3 className="font-bold text-ink">Files from Sales</h3>
        {filesError ? (
          <p className="text-[12px] text-red-700">{filesError}</p>
        ) : files === null ? (
          <p className="text-[12px] text-slate-500">Loading…</p>
        ) : files.length === 0 ? (
          <p className="text-[12px] text-slate-500">Sales attached no files.</p>
        ) : (
          <ul className="space-y-1.5">
            {files.map((f) => (
              <FileRow key={f.id} name={f.fileName} size={f.byteSize} onDownload={() => onDownloadSalesFile(f)} />
            ))}
          </ul>
        )}
      </div>
      <div className="eq-card space-y-2 p-4" data-testid="techquote-technical-files">
        <h3 className="font-bold text-ink">Technical files</h3>
        {technical.length === 0 ? (
          <p className="text-[12px] text-slate-500">No TDS or design file yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {technical.map((t) => (
              <FileRow key={t.file.id} name={t.file.fileName} size={t.file.byteSize} note={t.note} onDownload={() => onDownloadLineFile(t.line, t.file)} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

/** Chat and activity times in Cairo time ('' when not a date), as the tracker and the Sales list. */
const when = (iso: string) => cairoDateTime(iso);

export { TechQuoteChat } from './QuotationChat';

const TECHNICAL_ACTION_LABEL: Record<string, string> = {
  CABLE_ADDED: 'Cable added',
  CABLE_DELETED: 'Cable deleted',
  LINE_CHANGED: 'Cable changed',
  DRUMS_SAVED: 'Drums saved',
  DRUMS_RECALCULATED: 'Drums recalculated',
  TDS_UPLOADED: 'TDS uploaded',
  TDS_REMOVED: 'TDS removed',
  CONTAINERS_CALCULATED: 'Containers calculated',
};

export interface ActivityRow {
  id: string;
  at: string;
  versionNo: number | null;
  who: string | null;
  what: string;
  detail: string | null;
  kind: 'flow' | 'technical';
}

/** The path steps and the technical changes in one list, newest first. */
export function activityRows(events: FlowEvent[], technical: TechnicalActivityItem[]): ActivityRow[] {
  const rows: ActivityRow[] = [
    ...events.map((e) => ({
      id: `f-${e.id}`,
      at: e.createdAt,
      versionNo: e.versionNo,
      who: e.actorName,
      what: e.actionLabel,
      detail: [e.targetName ? `To ${e.targetName}` : null, e.comment].filter(Boolean).join(' · ') || null,
      kind: 'flow' as const,
    })),
    ...technical.map((t) => ({
      id: `t-${t.id}`,
      at: t.at,
      versionNo: t.versionNo,
      who: t.actorName,
      what: TECHNICAL_ACTION_LABEL[t.action] ?? t.action,
      detail: t.message,
      kind: 'technical' as const,
    })),
  ];
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

export const TechQuoteActivity: React.FC<{ token: string; inquiryId: string; events: FlowEvent[]; refreshKey?: number }> = ({ token, inquiryId, events, refreshKey = 0 }) => {
  const [items, setItems] = useState<TechnicalActivityItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    quotationFlowApi
      .activity(token, inquiryId)
      .then((list) => {
        if (!cancelled) {
          setItems(list);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(flowErrorMessage(e, 'The activity could not be loaded.'));
      });
    return () => {
      cancelled = true;
    };
  }, [token, inquiryId, refreshKey]);

  const rows = activityRows(events, items ?? []);
  return (
    <div className="eq-card space-y-2 p-4" data-testid="techquote-activity">
      <h3 className="font-bold text-ink">Activity</h3>
      {error && <p className="text-[12px] text-red-700">{error}</p>}
      {items === null && !error && <p className="text-[12px] text-slate-500">Loading…</p>}
      {rows.length === 0 && items !== null ? (
        <p className="text-[12px] text-slate-500">Nothing yet.</p>
      ) : (
        <div className="overflow-x-auto border border-line">
          <table className="eq-table w-full text-[12px]">
            <thead>
              <tr>
                <th className="text-left">When</th>
                <th className="text-left">Version</th>
                <th className="text-left">Who</th>
                <th className="text-left">What</th>
                <th className="text-left">Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-kind={r.kind}>
                  <td className="whitespace-nowrap tabular-nums">{when(r.at)}</td>
                  <td>{r.versionNo ? `V${r.versionNo}` : '—'}</td>
                  <td className="whitespace-nowrap">{r.who ?? '—'}</td>
                  <td className={`whitespace-nowrap font-semibold ${r.kind === 'flow' ? 'text-brand-500' : 'text-ink'}`}>{r.what}</td>
                  <td className="min-w-[240px] text-slate-700">{r.detail ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
