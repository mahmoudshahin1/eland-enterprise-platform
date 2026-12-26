import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CheckCheck, X } from 'lucide-react';
import type { SystemNotification } from '../../types';
import { formatNotificationTime } from '../../utils/formatNotificationTime';
import {
  filterNotifications,
  isActionRequired,
  notificationBadge,
  notificationCounts,
  type NotificationBadge,
  type NotificationFilter,
} from '../../domain/notificationCenter';

const BADGE_TONE: Record<NotificationBadge['tone'], string> = {
  blue: 'bg-brand-50 text-brand-500 border-line-strong',
  navy: 'bg-brand-900 text-white border-brand-900',
  orange: 'bg-accent-50 text-accent-700 border-accent-200',
  green: 'bg-success-50 text-success-700 border-success-100',
  grey: 'bg-white text-muted border-line',
};

const FILTERS: Array<{ id: NotificationFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'action', label: 'Action required' },
];

interface Props {
  notifications: SystemNotification[];
  audience: 'internal' | 'customer';
  onMarkAllRead?: () => void;
  /** Marks the notification read and navigates to its request / inquiry (the target opens its drawer). */
  onOpen?: (notification: SystemNotification) => void;
}

/**
 * Energya SaaS Notification Center ("1-Click Notice & Decision"): bell + square dropdown with
 * All / Unread / Action required filters, department badges and one explicit "Open & Act" button per row.
 */
export const NotificationCenter: React.FC<Props> = ({ notifications, audience, onMarkAllRead, onOpen }) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const ref = useRef<HTMLDivElement>(null);
  const counts = useMemo(() => notificationCounts(notifications), [notifications]);
  const visible = useMemo(() => filterNotifications(notifications, filter), [notifications, filter]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const act = (n: SystemNotification) => {
    setOpen(false);
    onOpen?.(n);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          // Open on the most useful list: pending work first.
          if (!open) setFilter(counts.action > 0 ? 'action' : 'all');
        }}
        className="relative grid h-11 w-11 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
        title="Notifications"
        aria-label={`Notifications${counts.unread ? ` (${counts.unread} unread)` : ''}`}
        aria-expanded={open}
        data-testid="notification-bell"
      >
        <Bell className="h-[18px] w-[18px]" />
        {counts.unread > 0 && (
          <span className="absolute end-0.5 top-0.5 h-[18px] min-w-[18px] rounded-chip bg-accent-700 px-1 text-[11px] font-semibold leading-[18px] text-white text-center tabular-nums">
            {counts.unread > 99 ? '99+' : counts.unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification center"
          data-testid="notification-center"
          className="absolute end-0 z-50 mt-2 w-[min(92vw,440px)] overflow-hidden rounded-panel border border-line bg-white shadow-overlay"
        >
          <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5 text-ink">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="h-4 w-4 shrink-0" />
              <span className="text-[14px] font-bold truncate">Notification center</span>
              {counts.action > 0 && (
                <span className="eq-chip !bg-accent-50 !text-accent-700 tabular-nums">{counts.action} to act</span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {counts.unread > 0 && onMarkAllRead && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 rounded-btn px-2.5 py-1 text-[13px] font-semibold text-brand-500 hover:bg-tint"
                >
                  <CheckCheck className="h-3.5 w-3.5" /> Mark all read
                </button>
              )}
              <button type="button" aria-label="Close notifications" onClick={() => setOpen(false)} className="grid h-8 w-8 place-items-center rounded-btn text-muted hover:bg-tint">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div role="tablist" aria-label="Notification filter" className="flex border-b border-line">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`flex-1 rounded-btn border-b-[3px] px-2 py-2.5 text-[13px] font-semibold ${
                  filter === f.id ? 'border-accent-500 font-bold text-brand-500' : 'border-transparent text-ink hover:text-brand-500'
                }`}
              >
                {f.label} <span className="tabular-nums">({counts[f.id]})</span>
              </button>
            ))}
          </div>

          <ul className="max-h-[60vh] overflow-y-auto divide-y divide-line">
            {visible.length === 0 ? (
              <li className="px-4 py-6 text-center text-[13px] text-muted">
                {filter === 'action' ? 'Nothing waits for you right now.' : filter === 'unread' ? 'You are all caught up.' : 'No notifications yet.'}
              </li>
            ) : (
              visible.map((n) => {
                const badge = notificationBadge(n, audience);
                const action = isActionRequired(n);
                return (
                  <li key={n.id} className={`px-4 py-3 ${n.read ? 'bg-white' : 'bg-brand-surface'}`} data-testid="notification-row">
                    <div className="flex items-start gap-2.5">
                      <span
                        aria-hidden
                        className={`mt-1.5 h-2 w-2 shrink-0 ${n.read ? 'bg-transparent' : 'bg-accent-500'}`}
                        title={n.read ? 'Read' : 'Unread'}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-chip px-2 py-px text-[11px] font-semibold ${BADGE_TONE[badge.tone]}`}>{badge.label}</span>
                          {action && <span className="rounded-chip bg-accent-50 px-2 py-px text-[11px] font-semibold text-accent-700">Action required</span>}
                          <time dateTime={n.timestamp} className="ms-auto text-[11px] text-muted tabular-nums whitespace-nowrap">
                            {formatNotificationTime(n.timestamp) || n.timestamp}
                          </time>
                        </div>
                        <p className={`mt-1 text-[13px] leading-snug text-ink ${n.read ? '' : 'font-semibold'}`}>{n.title}</p>
                        {n.message && <p className="mt-0.5 text-[12px] leading-snug text-muted">{n.message}</p>}
                        <div className="mt-2 flex justify-end">
                          <button
                            type="button"
                            onClick={() => act(n)}
                            className={`inline-flex items-center gap-1 rounded-btn border px-3 py-1.5 text-[13px] font-semibold ${
                              action ? 'border-brand-500 bg-brand-500 text-white hover:bg-brand-700' : 'border-brand-500 bg-white text-brand-500 hover:bg-brand-50'
                            }`}
                            data-testid="notification-open"
                          >
                            {action ? 'Open & Act →' : 'Open →'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
};
