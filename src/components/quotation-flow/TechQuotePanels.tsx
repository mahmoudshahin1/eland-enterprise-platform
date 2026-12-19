import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Send } from 'lucide-react';
import {
  flowErrorMessage,
  quotationFlowApi,
  type FlowEvent,
  type QuotationChatMessage,
  type QuotationFile,
  type TechnicalActivityItem,
  type TechnicalLine,
  type TechnicalOfferFile,
} from '../../services/quotationFlowApiService';
import { staffRoleLabel } from '../../domain/staffRoleLabel';
import { cairoDateTime } from '../../domain/cairoDateTime';
import { flowStageSteps, type StageStep } from './TechQuoteHelpers';

const STEP_CLASS: Record<StageStep['state'], { dot: string; text: string }> = {
  done: { dot: 'border-[#0050a2] bg-[#0050a2]', text: 'text-[#0050a2]' },
  current: { dot: 'border-[#f05335] bg-[#f05335] ring-2 ring-[#f05335]/30', text: 'font-bold text-[#002f60]' },
  todo: { dot: 'border-[#ccdcec] bg-white', text: 'text-slate-400' },
  stopped: { dot: 'border-red-700 bg-red-700', text: 'font-bold text-red-700' },
};

/** Sales ● Technical Office ● Costing ● Sales, with the current stage lit. */
export const TechQuoteStageStrip: React.FC<{ stage: string; toStatus: string }> = ({ stage, toStatus }) => {
  const steps = flowStageSteps({ stage, toStatus });
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[12px]" aria-label="Where the quotation is" data-testid="techquote-stage-strip">
      {steps.map((s, i) => (
        <li key={s.key} className="flex items-center gap-1" aria-current={s.state === 'current' ? 'step' : undefined} data-state={s.state}>
          {i > 0 && <span className={`mx-1 h-px w-6 ${s.state === 'todo' ? 'bg-[#ccdcec]' : 'bg-[#0050a2]'}`} aria-hidden />}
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
  <li className="flex items-center justify-between gap-2 border border-[#ccdcec] px-2 py-1.5 text-[12px]">
    <span className="min-w-0 truncate" title={name}>
      {note && <span className="mr-1 font-semibold text-[#002f60]">{note}</span>}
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
              <FileRow key={f.id} name={f.fileName} size={f.byteSize} onDownload={() => onDownloadSalesFile(f)} />
            ))}
          </ul>
        )}
      </div>
      <div className="eq-card space-y-2 p-4" data-testid="techquote-technical-files">
        <h3 className="font-bold text-[#002f60]">Technical files</h3>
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

/**
 * The inquiry chat: one internal thread for the quotation and all its versions, between Sales, the
 * Technical Office and the other departments. The customer never sees it. Open before Take as well.
 */
/** `title` follows the record type (item 6): "Quotation chat" for a Sales quotation, "Inquiry chat" for a VIP inquiry. */
export const TechQuoteChat: React.FC<{ token: string; inquiryId: string; title?: string; placeholder?: string; onCount?: (n: number) => void }> = ({
  token,
  inquiryId,
  title = 'Quotation chat',
  placeholder = 'Ask Sales or answer a question…',
  onCount,
}) => {
  const [messages, setMessages] = useState<QuotationChatMessage[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [reason, setReason] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onCountRef = useRef(onCount);
  onCountRef.current = onCount;

  const load = useCallback(async () => {
    try {
      const chat = await quotationFlowApi.chat(token, inquiryId);
      setMessages(chat.messages);
      setAvailable(chat.available);
      setReason(chat.reason);
      setError(null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The chat could not be loaded.'));
    }
  }, [token, inquiryId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Tell the page the message count after render, never from inside a state update (React warns when a
  // parent's state is set while this component renders).
  useEffect(() => {
    if (messages) onCountRef.current?.(messages.length);
  }, [messages]);

  const send = async () => {
    const content = text.trim();
    if (!content) return;
    setBusy(true);
    setError(null);
    try {
      const sent = await quotationFlowApi.postChat(token, inquiryId, content);
      setText('');
      setMessages((prev) => [...(prev ?? []), sent]);
    } catch (e) {
      setError(flowErrorMessage(e, 'The message was not sent.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="eq-card space-y-3 p-4" data-testid="techquote-chat">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-[#002f60]">{title}</h3>
        <button type="button" className="eq-btn2" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      <p className="text-[12px] text-slate-500">Internal: Sales, Technical Office, Procurement and Costing. The customer does not see it.</p>
      {messages === null && !error && <p className="text-[12px] text-slate-500">Loading…</p>}
      {messages && messages.length === 0 && <p className="text-[12px] text-slate-500">No messages yet.</p>}
      {messages && messages.length > 0 && (
        <ul className="max-h-[420px] space-y-2 overflow-y-auto">
          {messages.map((m) => (
            <li key={m.id} className={`border px-3 py-2 text-[13px] ${m.mine ? 'ml-8 border-[#0050a2] bg-[#f2f6fb]' : 'mr-8 border-[#ccdcec] bg-white'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>
                  <span className="font-semibold text-[#002f60]">{m.authorName}</span> · {staffRoleLabel(m.authorRole)}
                  {m.versionNo ? ` · V${m.versionNo}` : ''}
                </span>
                <span>{when(m.createdAt)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-slate-800">{m.content}</p>
            </li>
          ))}
        </ul>
      )}
      {available ? (
        <div className="space-y-2">
          <textarea
            rows={2}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send();
            }}
            placeholder={placeholder}
            aria-label="New chat message"
            className="w-full border border-[#ccdcec] px-2 py-1.5 text-[13px] focus:border-[#0050a2] focus:outline-none"
          />
          <button type="button" className="eq-btn inline-flex items-center gap-1" disabled={busy || !text.trim()} onClick={() => void send()} data-testid="techquote-chat-send">
            <Send className="h-3.5 w-3.5" /> {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
      ) : (
        <p className="text-[12px] text-slate-500">{reason}</p>
      )}
      {error && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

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
      <h3 className="font-bold text-[#002f60]">Activity</h3>
      {error && <p className="text-[12px] text-red-700">{error}</p>}
      {items === null && !error && <p className="text-[12px] text-slate-500">Loading…</p>}
      {rows.length === 0 && items !== null ? (
        <p className="text-[12px] text-slate-500">Nothing yet.</p>
      ) : (
        <div className="overflow-x-auto border border-[#ccdcec]">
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
                  <td className={`whitespace-nowrap font-semibold ${r.kind === 'flow' ? 'text-[#0050a2]' : 'text-[#002f60]'}`}>{r.what}</td>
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
