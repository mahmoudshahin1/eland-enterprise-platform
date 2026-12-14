import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  addRequestCommentApi,
  listRequestCommentsApi,
  type RequestCommentDto,
} from '../../services/customCableRequestApiService';
import { staffRoleLabel } from '../../domain/staffRoleLabel';
import { UserIdentityText } from '../common/UserIdentityText';

function relativeTime(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** Internal comments on a request (staff only; the customer never sees them). Newest last. */
export const RequestCommentsPanel: React.FC<{ requestId: string; token: string | null; onCountChange?: (count: number) => void }> = ({
  requestId,
  token,
  onCountChange,
}) => {
  const [comments, setComments] = useState<RequestCommentDto[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await listRequestCommentsApi(token, requestId);
      setComments(list);
      onCountChange?.(list.length);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load comments.');
    }
  }, [token, requestId, onCountChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await addRequestCommentApi(token, requestId, text.trim());
      setText('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the comment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-none border border-slate-200 bg-white p-2.5" aria-label="Internal comments">
      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Internal comments</p>
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-[11px] text-red-700">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          {error}
        </p>
      )}
      {comments.length === 0 && !error && <p className="text-[11px] text-slate-500">No comments yet.</p>}
      <ul className="space-y-1.5">
        {comments.map((c) => (
          <li key={c.id} className="rounded-none bg-slate-50 px-2 py-1.5 text-xs">
            <div className="flex items-start justify-between gap-2 text-[10px] text-slate-500">
              <UserIdentityText
                fullName={c.authorName}
                role={c.authorRole}
                nameClassName="text-xs font-semibold text-slate-800"
                titleClassName="text-[10px] font-medium text-slate-500"
                suffix={
                  <span className="rounded-none border border-slate-200 bg-white px-1 text-[10px] font-semibold text-slate-600">
                    {staffRoleLabel(c.authorRole)}
                  </span>
                }
              />
              <span className="shrink-0">{relativeTime(c.createdAt)}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-slate-800">{c.content}</p>
          </li>
        ))}
      </ul>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        maxLength={2000}
        placeholder="Write an internal comment…"
        aria-label="New internal comment"
        className="w-full rounded-none border border-slate-300 p-1.5 text-xs"
      />
      <button
        type="button"
        disabled={busy || !text.trim()}
        onClick={() => void add()}
        className="h-9 rounded-none border border-brand-600 bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Add comment
      </button>
    </div>
  );
};
