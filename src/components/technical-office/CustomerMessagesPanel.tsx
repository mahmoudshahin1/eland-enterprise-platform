import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  listStaffCustomerMessagesApi,
  replyToCustomerApi,
  type StaffCustomerMessageDto,
} from '../../services/customerCableRequestApiService';
import { staffRoleLabel } from '../../domain/staffRoleLabel';
import { UserIdentityText } from '../common/UserIdentityText';
import { CUSTOMER_MESSAGE_MAX_LENGTH } from '../../domain/customerCableRequestView';

function relativeTime(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
}

/**
 * The customer's own messages on a request (a thread separate from the internal comments). The department leader
 * reads them and replies; the reply is visible to the customer, so nothing internal belongs here.
 */
export const CustomerMessagesPanel: React.FC<{ requestId: string; token: string | null }> = ({ requestId, token }) => {
  const [messages, setMessages] = useState<StaffCustomerMessageDto[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setMessages(await listStaffCustomerMessagesApi(token, requestId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the customer messages.');
    }
  }, [token, requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  const reply = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await replyToCustomerApi(token, requestId, text.trim());
      setText('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the reply.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-none border border-slate-200 bg-white p-2.5" aria-label="Customer messages">
      <p className="text-[11px] text-slate-500">Visible to the customer. Do not include internal notes, costs or engineer names.</p>
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-[11px] text-red-700">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          {error}
        </p>
      )}
      {messages.length === 0 && !error && <p className="text-[11px] text-slate-500">The customer has not written on this request.</p>}
      <ul className="space-y-1.5">
        {messages.map((m) => (
          <li key={m.id} className={`rounded-none px-2 py-1.5 text-xs ${m.from === 'customer' ? 'bg-amber-50' : 'bg-slate-50'}`}>
            <div className="flex items-start justify-between gap-2 text-[10px] text-slate-500">
              <UserIdentityText
                fullName={m.from === 'customer' ? `${m.authorName} (customer)` : m.authorName}
                role={m.from === 'customer' ? 'CUSTOMER_USER' : m.authorRole}
                nameClassName="text-xs font-semibold text-slate-800"
                titleClassName="text-[10px] font-medium text-slate-500"
                suffix={
                  m.from === 'staff' ? (
                    <span className="rounded-none border border-slate-200 bg-white px-1 text-[10px] font-semibold text-slate-600">
                      {staffRoleLabel(m.authorRole)}
                    </span>
                  ) : null
                }
              />
              <span className="shrink-0 tabular-nums">{relativeTime(m.createdAt)}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-slate-800">{m.body}</p>
          </li>
        ))}
      </ul>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        maxLength={CUSTOMER_MESSAGE_MAX_LENGTH}
        placeholder="Reply to the customer"
        aria-label="Reply to the customer"
        className="w-full rounded-none border border-slate-300 p-1.5 text-xs"
      />
      <button
        type="button"
        disabled={busy || !text.trim()}
        onClick={() => void reply()}
        className="h-9 rounded-none border border-brand-600 bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Send reply
      </button>
    </div>
  );
};
