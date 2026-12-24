import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import {
  flowErrorMessage,
  quotationFlowApi,
  type CommentDepartment,
  type QuotationChat,
  type QuotationChatMessage,
} from '../../services/quotationFlowApiService';
import { staffRoleLabel } from '../../domain/staffRoleLabel';
import { cairoDateTime } from '../../domain/cairoDateTime';
import { DEPARTMENT_LABEL, COMMENT_DEPARTMENTS } from '../../domain/quotationComments';

const when = (iso: string) => cairoDateTime(iso);

const STATUS_TEXT = { OPEN: 'Open', ACCEPTED: 'Accepted', DECLINED: 'Declined' } as const;

/**
 * The inquiry chat: one internal thread for the quotation and all its versions, between Sales, the Technical
 * Office and the other departments, Planning included. The customer never sees it. A comment is general or
 * directed to one department; a department in the flow can ask the owner for a return (the request changes
 * nothing; the owner accepts it by running the step, or declines it with a reason).
 * `title` follows the record type: "Quotation chat" for a Sales quotation, "Inquiry chat" for a VIP inquiry.
 */
export const TechQuoteChat: React.FC<{
  token: string;
  inquiryId: string;
  title?: string;
  placeholder?: string;
  onCount?: (n: number) => void;
  /** After a request was accepted (the quotation moved), so the page can reload. */
  onChanged?: () => void;
}> = ({ token, inquiryId, title = 'Quotation chat', placeholder = 'Ask Sales or answer a question…', onCount, onChanged }) => {
  const [chat, setChat] = useState<QuotationChat | null>(null);
  const [text, setText] = useState('');
  const [to, setTo] = useState<CommentDepartment | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [reason, setReason] = useState('');
  const [declining, setDeclining] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const onCountRef = useRef(onCount);
  onCountRef.current = onCount;

  const load = useCallback(async () => {
    try {
      setChat(await quotationFlowApi.chat(token, inquiryId));
      setError(null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The chat could not be loaded.'));
    }
  }, [token, inquiryId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Tell the page the message count after render, never from inside a state update.
  useEffect(() => {
    if (chat) onCountRef.current?.(chat.messages.length);
  }, [chat]);

  const run = async (work: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
      return true;
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const content = text.trim();
    if (!content) return;
    if (await run(() => quotationFlowApi.postChat(token, inquiryId, { content, toDepartment: to || null }), 'The message was not sent.')) setText('');
  };
  const sendRequest = async () => {
    const why = reason.trim();
    if (!why) return;
    if (await run(() => quotationFlowApi.postChat(token, inquiryId, { type: 'RETURN_REQUEST', reason: why }), 'The request was not sent.')) {
      setReason('');
      setRequesting(false);
    }
  };
  const accept = async (requestId: string) => {
    if (await run(() => quotationFlowApi.acceptReturnRequest(token, inquiryId, requestId), 'The request could not be accepted.')) onChanged?.();
  };
  const decline = async (requestId: string) => {
    const why = declineReason.trim();
    if (!why) return;
    if (await run(() => quotationFlowApi.declineReturnRequest(token, inquiryId, requestId, why), 'The request could not be declined.')) {
      setDeclining(null);
      setDeclineReason('');
    }
  };

  const messages = chat?.messages ?? null;
  const owner = chat?.ownerDepartment ? DEPARTMENT_LABEL[chat.ownerDepartment] : null;

  return (
    <div className="eq-card space-y-3 p-4" data-testid="techquote-chat">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-[#002f60]">{title}</h3>
        <button type="button" className="eq-btn2" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      <p className="text-[12px] text-slate-500">Internal: Sales, Technical Office, Procurement, Costing and Planning. The customer does not see it.</p>
      {messages === null && !error && <p className="text-[12px] text-slate-500">Loading…</p>}
      {messages && messages.length === 0 && <p className="text-[12px] text-slate-500">No messages yet.</p>}
      {messages && messages.length > 0 && (
        <ul className="max-h-[420px] space-y-2 overflow-y-auto">
          {messages.map((m) => (
            <ChatLine
              key={m.id}
              message={m}
              canResolve={Boolean(chat?.canResolve)}
              busy={busy}
              declining={declining === m.returnRequest?.id}
              declineReason={declineReason}
              onDeclineReason={setDeclineReason}
              onAccept={accept}
              onAskDecline={(id) => {
                setDeclining(id);
                setDeclineReason('');
              }}
              onCancelDecline={() => setDeclining(null)}
              onDecline={decline}
            />
          ))}
        </ul>
      )}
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
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-[12px] text-slate-600">
            To
            <select
              value={to}
              onChange={(e) => setTo(e.target.value as CommentDepartment | '')}
              aria-label="Send the comment to"
              data-testid="chat-to-department"
              className="border border-[#ccdcec] bg-white px-1.5 py-1 text-[12px]"
            >
              <option value="">Everyone</option>
              {COMMENT_DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {DEPARTMENT_LABEL[d]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="eq-btn inline-flex items-center gap-1" disabled={busy || !text.trim()} onClick={() => void send()} data-testid="techquote-chat-send">
            <Send className="h-3.5 w-3.5" /> {busy ? 'Sending…' : 'Send'}
          </button>
          {chat?.canRequestReturn && !requesting && (
            <button type="button" className="eq-btn2" onClick={() => setRequesting(true)} data-testid="chat-request-return">
              Request return
            </button>
          )}
        </div>
        {chat?.canRequestReturn && requesting && (
          <div className="space-y-2 border border-[#ccdcec] bg-[#f7fafd] p-2" data-testid="chat-request-return-form">
            <p className="text-[12px] text-slate-600">
              Ask {owner} to return the quotation. Nothing changes until {owner} accepts: it runs its own return step.
            </p>
            <textarea
              rows={2}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why should it come back? (required)"
              aria-label="Reason for the return request"
              className="w-full border border-[#ccdcec] px-2 py-1.5 text-[13px] focus:border-[#0050a2] focus:outline-none"
            />
            <div className="flex gap-2">
              <button type="button" className="eq-btn" disabled={busy || !reason.trim()} onClick={() => void sendRequest()} data-testid="chat-request-return-send">
                Send request
              </button>
              <button type="button" className="eq-btn2" onClick={() => setRequesting(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
      {error && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

const ChatLine: React.FC<{
  message: QuotationChatMessage;
  canResolve: boolean;
  busy: boolean;
  declining: boolean;
  declineReason: string;
  onDeclineReason: (value: string) => void;
  onAccept: (requestId: string) => void;
  onAskDecline: (requestId: string) => void;
  onCancelDecline: () => void;
  onDecline: (requestId: string) => void;
}> = ({ message: m, canResolve, busy, declining, declineReason, onDeclineReason, onAccept, onAskDecline, onCancelDecline, onDecline }) => {
  const rr = m.returnRequest;
  return (
    <li className={`border px-3 py-2 text-[13px] ${m.mine ? 'ml-8 border-[#0050a2] bg-[#f2f6fb]' : 'mr-8 border-[#ccdcec] bg-white'}`} data-testid={rr ? 'chat-return-request' : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>
          <span className="font-semibold text-[#002f60]">{m.authorName}</span> · {staffRoleLabel(m.authorRole)}
          {m.versionNo ? ` · V${m.versionNo}` : ''}
          {m.toDepartment && !rr ? ` · to ${DEPARTMENT_LABEL[m.toDepartment]}` : ''}
        </span>
        <span>{when(m.createdAt)}</span>
      </div>
      {rr && (
        <p className="mt-1 text-[12px] font-semibold text-[#002f60]" data-testid="chat-return-status">
          Return request to {DEPARTMENT_LABEL[rr.toDepartment]} · {STATUS_TEXT[rr.status]}
        </p>
      )}
      {m.contentHidden ? (
        <p className="mt-1 text-[12px] italic text-slate-500">Costing's message is not shown to Planning.</p>
      ) : (
        <p className="mt-1 whitespace-pre-wrap text-slate-800">{m.content}</p>
      )}
      {rr && rr.status !== 'OPEN' && (
        <p className="mt-1 text-[12px] text-slate-600">
          {rr.status === 'ACCEPTED' ? 'Accepted' : 'Declined'} by {rr.resolvedByName || 'the owner'}
          {rr.resolutionReason ? `: ${rr.resolutionReason}` : ''}
        </p>
      )}
      {rr && rr.status === 'OPEN' && canResolve && (
        <div className="mt-2 space-y-2">
          {!declining ? (
            <div className="flex gap-2">
              <button type="button" className="eq-btn" disabled={busy} onClick={() => onAccept(rr.id)} data-testid="chat-return-accept">
                Accept
              </button>
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => onAskDecline(rr.id)} data-testid="chat-return-decline">
                Decline
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <textarea
                rows={2}
                maxLength={2000}
                value={declineReason}
                onChange={(e) => onDeclineReason(e.target.value)}
                placeholder="Why is it declined? (required)"
                aria-label="Reason for declining"
                className="w-full border border-[#ccdcec] px-2 py-1.5 text-[13px]"
              />
              <div className="flex gap-2">
                <button type="button" className="eq-btn" disabled={busy || !declineReason.trim()} onClick={() => onDecline(rr.id)} data-testid="chat-return-decline-send">
                  Decline request
                </button>
                <button type="button" className="eq-btn2" onClick={onCancelDecline}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
};
