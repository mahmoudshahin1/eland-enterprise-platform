import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, Send } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { customerFirstName } from '../../app/customerPortalNav';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import {
  fetchSupportChatSession,
  postSupportChatMessage,
  requestSupportEngineer,
  type SupportChatSessionDto,
} from '../../services/customerServiceApiService';
import {
  SUPPORT_CHAT_CHIPS,
  engineerStatusLabel,
  supportChatGreeting,
} from '../../domain/supportChat';
import { Badge, Button, LoadingState, Tabs } from '../ui';

/** The server's two chat channels. AI_ASSISTANT is only its stored name: its answers are fixed texts, so no screen says AI. */
export type SupportChatChannel = 'AI_ASSISTANT' | 'ENGINEER';

const CHANNELS: Array<{ id: SupportChatChannel; label: string }> = [
  { id: 'AI_ASSISTANT', label: 'Support chat' },
  { id: 'ENGINEER', label: 'Talk to an engineer' },
];

type SupportChatPanelProps = {
  /** In a drawer, which has its own title. */
  compact?: boolean;
  initialChannel?: SupportChatChannel;
  onNewCase: () => void;
  onOpenCase?: (id: string) => void;
  onError?: (message: string) => void;
};

export function SupportChatPanel({ compact, initialChannel, onNewCase, onOpenCase, onError }: SupportChatPanelProps) {
  const { jwtToken, currentUser } = useAuth();
  const firstName = customerFirstName(currentUser?.fullName) || 'there';
  const [channel, setChannel] = useState<SupportChatChannel>(initialChannel || 'AI_ASSISTANT');
  const [aiSession, setAiSession] = useState<SupportChatSessionDto | null>(null);
  const [engineerSession, setEngineerSession] = useState<SupportChatSessionDto | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const session = channel === 'AI_ASSISTANT' ? aiSession : engineerSession;

  const greeting = useMemo(() => supportChatGreeting(firstName), [firstName]);

  useEffect(() => {
    if (initialChannel) setChannel(initialChannel);
  }, [initialChannel]);

  useEffect(() => {
    if (!jwtToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    Promise.all([
      fetchSupportChatSession(jwtToken, 'AI_ASSISTANT'),
      fetchSupportChatSession(jwtToken, 'ENGINEER'),
    ])
      .then(([ai, engineer]) => {
        setAiSession(ai);
        setEngineerSession(engineer);
      })
      .catch((err) => onError?.(err instanceof Error ? err.message : 'Unable to open support chat'))
      .finally(() => setLoading(false));
  }, [jwtToken, onError]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.messages.length, channel]);

  const applySession = (next: SupportChatSessionDto) => {
    if (next.channel === 'ENGINEER') setEngineerSession(next);
    else setAiSession(next);
    if (next.action === 'open_engineer') setChannel('ENGINEER');
    if (next.action === 'open_new_case') onNewCase();
  };

  const send = async (body: string, chipId?: string) => {
    if (!jwtToken || !body.trim() || sending) return;
    setSending(true);
    try {
      const next = await postSupportChatMessage(jwtToken, { channel, body: body.trim(), chipId });
      applySession(next);
      setDraft('');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Unable to send the message');
    } finally {
      setSending(false);
    }
  };

  const requestEngineer = async () => {
    if (!jwtToken || sending) return;
    setSending(true);
    try {
      const next = await requestSupportEngineer(jwtToken);
      applySession(next);
      setChannel('ENGINEER');
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Unable to request an engineer');
    } finally {
      setSending(false);
    }
  };

  const messages = session?.messages?.length
    ? session.messages
    : channel === 'AI_ASSISTANT'
      ? [{ id: 'greeting', role: 'ASSISTANT', visibility: 'CUSTOMER', body: greeting, createdAt: '' }]
      : [];

  return (
    <aside className={`flex h-full min-h-0 flex-col ${compact ? '' : 'eq-panel'}`} aria-label="Chat with our Support Team">
      {compact ? null : (
        <h2 className="eq-h2 flex items-center gap-2 px-4 pb-1 pt-4">
          <MessageCircle className="h-4 w-4 text-brand-500" aria-hidden />
          Chat with our Support Team
        </h2>
      )}
      <Tabs label="Who to talk to" items={CHANNELS} activeId={channel} onChange={(id) => setChannel(id as SupportChatChannel)} className={compact ? '' : 'px-2'} />

      <div ref={scroller} className={`min-h-[12rem] flex-1 space-y-3 overflow-y-auto py-3 ${compact ? '' : 'px-4'}`}>
        {loading ? (
          <LoadingState inline text="Opening chat…" />
        ) : (
          messages.map((item) => (
            <div
              key={item.id}
              className={`max-w-[90%] whitespace-pre-wrap break-words rounded-field px-3.5 py-2.5 text-[13px] leading-relaxed text-ink ${
                item.role === 'CUSTOMER' ? 'ms-auto bg-tint' : 'bg-brand-50'
              }`}
            >
              {item.body}
            </div>
          ))
        )}

        {channel === 'ENGINEER' && session && (
          <div className="space-y-2 rounded-field border border-line px-3 py-2.5 text-[13px] text-ink">
            <p className="flex flex-wrap items-center gap-2">
              Engineer status: <Badge tone={session.engineerStatus === 'WAITING' ? 'warning' : 'success'}>{engineerStatusLabel(session.engineerStatus)}</Badge>
            </p>
            {session.caseNumber && (
              <p>
                Linked case{' '}
                <button type="button" className="eq-link" onClick={() => (session.caseId ? onOpenCase?.(session.caseId) : onNewCase())}>
                  {session.caseNumber}
                </button>
              </p>
            )}
            {session.engineerStatus === 'AVAILABLE' && (
              <Button size="sm" onClick={() => void requestEngineer()} disabled={sending}>
                Request engineer
              </Button>
            )}
          </div>
        )}
      </div>

      <div className={`space-y-3 ${compact ? '' : 'px-4 pb-4'}`}>
        {channel === 'AI_ASSISTANT' && (
          <div className="flex flex-wrap gap-1.5">
            {SUPPORT_CHAT_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => void send(chip.label, chip.id)}
                className="min-h-8 rounded-btn border border-line-strong bg-white px-3 text-[12px] font-semibold text-brand-500 hover:bg-tint"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(draft);
              }
            }}
            placeholder="Type your message..."
            aria-label="Type your message"
            className="eq-input min-w-0 flex-1"
          />
          <Button onClick={() => void send(draft)} disabled={sending || !draft.trim()} aria-label="Send message" className="!px-3">
            <Send className="h-4 w-4" />
          </Button>
        </div>
        <p className="text-[12px] text-muted">
          For urgent issues, you can also{' '}
          <button type="button" className="eq-link" onClick={onNewCase}>
            raise a support request
          </button>
          .
          {session?.inquiryId ? (
            <>
              {' '}
              <Link className="eq-link" to={customerInquiryDetailPath(session.inquiryId)}>
                Open linked inquiry
              </Link>
            </>
          ) : null}
        </p>
      </div>
    </aside>
  );
}
