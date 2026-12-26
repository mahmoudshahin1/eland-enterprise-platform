import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import type { CustomerCableMessageDto } from '../../domain/customerCableRequestView';
import {
  listCustomerCableMessagesApi,
  sendCustomerCableMessageApi,
  type CustomerCableRequestDto,
} from '../../services/customerCableRequestApiService';
import { Badge, Button, Card, KeyFacts, Steps, type StepItem } from '../ui';
import { day, requestLook } from './customerCableRequestLook';

const HOLDER_TEAM: Record<string, string> = {
  TECHNICAL_OFFICE: 'Technical Office',
  COSTING: 'Costing',
  SALES: 'Sales',
  SALES_ORDER: 'Sales',
  CLOSED: 'Technical Office',
};

const stepItems = (r: CustomerCableRequestDto): StepItem[] =>
  r.lifecycle.steps.map((s, i) => ({
    title: `${i + 1} · ${s.label}`,
    note: s.status === 'rejected' ? r.lifecycle.customerLabel : undefined,
    state: s.status === 'done' ? 'done' : s.status === 'current' || s.status === 'rejected' ? 'now' : 'todo',
  }));

/** The selected request beside the list: its facts, its steps and the messages with the team that holds it. */
export function CustomerCableRequestPanel({ request, token, onSent }: { request: CustomerCableRequestDto | null; token: string | null; onSent: () => void }) {
  const [messages, setMessages] = useState<CustomerCableMessageDto[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = request?.id;

  const load = useCallback(async () => {
    if (!requestId || !token) return setMessages([]);
    try {
      setMessages(await listCustomerCableMessagesApi(token, requestId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Messages could not be loaded.');
    }
  }, [requestId, token]);

  useEffect(() => {
    setText('');
    void load();
  }, [load]);

  if (!request) {
    return (
      <aside className="eq-panel eq-panel-pad eq-muted" aria-label="Selected request">
        Select a request to see its track and messages.
      </aside>
    );
  }

  const team = HOLDER_TEAM[request.lifecycle.holderDepartment] || 'Technical Office';
  const look = requestLook(request);
  const send = async () => {
    if (!text.trim() || !token) return;
    setBusy(true);
    try {
      await sendCustomerCableMessageApi(token, request.id, text.trim());
      setText('');
      await load();
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your message could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside id="cable-request-panel" className="min-w-0 scroll-mt-24 space-y-[18px]" aria-label="Selected request" data-testid="cable-request-panel">
      <Card
        title={request.requestNumber}
        subtitle={<span className="break-words">{request.construction}</span>}
        action={<Badge tone={look.badge}>{request.lifecycle.customerLabel}</Badge>}
      >
        <KeyFacts
          label="Request facts"
          className="[&_dl]:!grid-cols-2"
          facts={[
            {
              label: 'Inquiry',
              value: request.inquiryId ? (
                <Link className="eq-link" to={customerInquiryDetailPath(request.inquiryId)}>
                  {request.inquiryNumber || 'Open inquiry'}
                </Link>
              ) : (
                request.inquiryNumber || '—'
              ),
            },
            { label: 'Line', value: request.lineNumber ?? '—' },
            { label: 'Now with', value: team },
          ]}
        />
      </Card>
      <Card title="Request progress">
        <Steps label="Request progress" items={stepItems(request)} />
      </Card>
      <Card title={`Messages to ${team}`}>
        <div className="space-y-3">
          <div className="max-h-[320px] space-y-2 overflow-y-auto">
            {messages.length === 0 && (
              <p className="eq-muted">No messages yet. Your message goes to the team currently handling this request.</p>
            )}
            {messages.map((m) => {
              const mine = m.from === 'customer';
              return (
                <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] break-words rounded-field px-3 py-2 text-[13px] text-ink ${mine ? 'bg-tint' : 'bg-brand-50'}`}>
                    <div className="text-[12px] text-muted">
                      <strong className="text-ink">{m.senderLabel}</strong> · {day(m.createdAt)}
                    </div>
                    {m.body}
                  </div>
                </div>
              );
            })}
          </div>
          {error && <p role="alert" className="text-[13px] text-error-600">{error}</p>}
          <label className="eq-label">
            New message
            <textarea className="eq-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message about this request" />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy || !text.trim()} onClick={() => void send()}>
              {busy ? 'Sending…' : 'Send'}
            </Button>
            <Link to="/customer/support" className="eq-link text-[13px]">
              Open a support case
            </Link>
          </div>
        </div>
      </Card>
    </aside>
  );
}
