import React, { useCallback, useEffect, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type ClarificationThreadView, type QuotationClarifications } from '../../services/quotationFlowApiService';
import { cairoDateTime } from '../../domain/cairoDateTime';

/**
 * R13-4 rule 5. Sales asks the customer on the same quotation (no new version, price or stage). The Technical
 * Office drafts a question for Sales here; only Sales sends it to the customer.
 */
export const ClarificationPanel: React.FC<{ token: string; inquiryId: string; mode: 'sales' | 'technical-office'; onChanged?: () => void }> = ({
  token,
  inquiryId,
  mode,
  onChanged,
}) => {
  const [data, setData] = useState<QuotationClarifications | null>(null);
  const [topic, setTopic] = useState('');
  const [message, setMessage] = useState('');
  const [draftId, setDraftId] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      setData(await quotationFlowApi.clarifications(token, inquiryId));
      setError(null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The clarifications could not be loaded.'));
    }
  }, [token, inquiryId]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (work: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
      onChanged?.();
      return true;
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const ask = async () => {
    if (!topic.trim() || !message.trim()) return;
    const ok = await run(
      () => quotationFlowApi.openClarification(token, inquiryId, { topic: topic.trim(), message: message.trim(), ...(draftId ? { draftId } : {}) }),
      'The question was not sent.'
    );
    if (ok) {
      setTopic('');
      setMessage('');
      setDraftId(null);
    }
  };
  const draft = async () => {
    if (!question.trim()) return;
    if (await run(() => quotationFlowApi.draftClarification(token, inquiryId, question.trim()), 'The draft was not saved.')) setQuestion('');
  };

  const customerThreads = (data?.threads ?? []).filter((t) => t.kind === 'CUSTOMER');
  const drafts = (data?.threads ?? []).filter((t) => t.kind === 'TO_DRAFT');
  const openDrafts = drafts.filter((t) => t.status === 'OPEN');

  const thread = (t: ClarificationThreadView) => (
    <li key={t.id} className="min-w-0 break-words rounded-field border border-line bg-white px-3.5 py-2.5 text-[14px]" data-testid={t.kind === 'CUSTOMER' ? 'clarification-thread' : 'clarification-draft'}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
        <span className="font-semibold text-ink">{t.kind === 'CUSTOMER' ? t.topic : 'Draft for the customer'}</span>
        <span>
          {t.versionNo ? `V${t.versionNo} · ` : ''}
          {t.status === 'OPEN' ? (t.waitingForSales ? 'The customer answered' : 'Open') : 'Closed'} · {cairoDateTime(t.updatedAt)}
        </span>
      </div>
      <ul className="mt-1 space-y-1">
        {t.messages.map((m) => (
          <li key={m.id} className="text-ink">
            <span className="text-[12px] text-muted">{m.authorName}: </span>
            {m.content}
          </li>
        ))}
      </ul>
      {mode === 'sales' && t.kind === 'TO_DRAFT' && t.status === 'OPEN' && (
        <button
          type="button"
          className="eq-btn2 mt-2"
          onClick={() => {
            setDraftId(t.id);
            setTopic('Question from the Technical Office');
            setMessage(t.messages[0]?.content ?? '');
          }}
          data-testid="clarification-use-draft"
        >
          Send to customer
        </button>
      )}
      {mode === 'sales' && t.kind === 'CUSTOMER' && t.status === 'OPEN' && (
        <div className="mt-2 flex gap-2">
          <input
            value={reply[t.id] ?? ''}
            onChange={(e) => setReply({ ...reply, [t.id]: e.target.value })}
            aria-label="Reply to the customer"
            className="eq-input min-w-0 flex-1"
          />
          <button
            type="button"
            className="eq-btn2"
            disabled={busy || !(reply[t.id] ?? '').trim()}
            onClick={() => void run(() => quotationFlowApi.replyClarification(token, inquiryId, t.id, (reply[t.id] ?? '').trim()), 'The reply was not sent.').then((ok) => ok && setReply({ ...reply, [t.id]: '' }))}
          >
            Reply
          </button>
        </div>
      )}
    </li>
  );

  return (
    <div className="eq-panel eq-panel-pad space-y-3" data-testid="clarification-panel">
      <div className="flex items-center justify-between gap-2">
        <h3 className="eq-h2">{mode === 'sales' ? 'Clarification to customer' : 'Question for the customer'}</h3>
        <button type="button" className="eq-btn2" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      <p className="text-[13px] text-muted">
        {mode === 'sales'
          ? 'A question to the customer on this quotation. The version, the prices and the stage stay the same.'
          : 'Write the question here. Sales reads it and decides whether to send it to the customer.'}
      </p>
      {mode === 'sales' && data?.customerHasNoAccount && (
        <p className="rounded-field border border-line bg-surface px-3.5 py-2.5 text-[13px] text-ink" role="note" data-testid="clarification-no-account">
          This customer has no portal account and will not see a question sent here. Send it to them yourself.
        </p>
      )}
      {data === null && !error && <p className="text-[13px] text-muted">Loading…</p>}
      {data && customerThreads.length === 0 && mode === 'sales' && <p className="text-[13px] text-muted">No questions sent to the customer yet.</p>}
      {mode === 'sales' && customerThreads.length > 0 && <ul className="space-y-2">{customerThreads.map(thread)}</ul>}
      {(mode === 'sales' ? openDrafts : drafts).length > 0 && (
        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-ink">{mode === 'sales' ? 'Drafted by the Technical Office' : 'Your drafts'}</p>
          <ul className="space-y-2">{(mode === 'sales' ? openDrafts : drafts).map(thread)}</ul>
        </div>
      )}
      {mode === 'sales' && data?.canSend && (
        <div className="space-y-2">
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Topic"
            aria-label="Clarification topic"
            className="eq-input w-full"
            data-testid="clarification-topic"
          />
          <textarea
            rows={2}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Your question to the customer"
            aria-label="Question to the customer"
            className="eq-input w-full"
            data-testid="clarification-message"
          />
          <button type="button" className="eq-btn" disabled={busy || !topic.trim() || !message.trim()} onClick={() => void ask()} data-testid="clarification-send">
            Send to customer
          </button>
        </div>
      )}
      {mode === 'technical-office' && data?.canDraft && (
        <div className="space-y-2">
          <textarea
            rows={2}
            maxLength={2000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="What should Sales ask the customer?"
            aria-label="Question for the customer"
            className="eq-input w-full"
            data-testid="clarification-draft-text"
          />
          <button type="button" className="eq-btn" disabled={busy || !question.trim()} onClick={() => void draft()} data-testid="clarification-draft-send">
            Send the draft to Sales
          </button>
        </div>
      )}
      {error && (
        <p className="rounded-field border border-red-200 bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};
