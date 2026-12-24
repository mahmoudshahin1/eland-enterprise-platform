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
  blue: 'bg-[#eef4fa] text-[#0050a2] border-[#99b9da]',
  navy: 'bg-[#002f60] text-white border-[#002f60]',
  orange: 'bg-[#fef1ee] text-[#c93a20] border-[#f69380]',
  green: 'bg-[#e6f4ea] text-[#0f5a24] border-[#c6e6c6]',
  grey: 'bg-white text-[#3373b5] border-[#ccdcec]',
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
        className="relative h-11 w-11 inline-flex items-center justify-center border border-[#ccdcec] bg-white text-[#0050a2] hover:bg-[#eef4fa]"
        title="Notifications"
        aria-label={`Notifications${counts.unread ? ` (${counts.unread} unread)` : ''}`}
        aria-expanded={open}
        data-testid="notification-bell"
      >
        <Bell className="h-[18px] w-[18px]" />
        {counts.unread > 0 && (
          <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 bg-[#f05335] text-black text-[11px] font-bold leading-[18px] text-center tabular-nums">
            {counts.unread > 99 ? '99+' : counts.unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notification center"
          data-testid="notification-center"
          className="absolute end-0 mt-2 w-[min(92vw,440px)] bg-white border border-[#99b9da] shadow-[0_12px_32px_rgba(0,47,96,0.18)] z-50"
        >
          <div className="flex items-center justify-between gap-2 bg-[#0050a2] px-4 py-3 text-white">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="h-4 w-4 shrink-0" />
              <span className="text-[14px] font-bold truncate">Notification center</span>
              {counts.action > 0 && (
                <span className="bg-[#f05335] px-1.5 text-[11px] font-bold text-black tabular-nums">{counts.action} to act</span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {counts.unread > 0 && onMarkAllRead && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 border border-white/40 px-2 py-1 text-[12px] font-semibold hover:bg-white/10"
                >
                  <CheckCheck className="h-3.5 w-3.5" /> Mark all read
                </button>
              )}
              <button type="button" aria-label="Close notifications" onClick={() => setOpen(false)} className="p-1 hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div role="tablist" aria-label="Notification filter" className="flex border-b border-[#ccdcec]">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`flex-1 border-b-[3px] px-2 py-2.5 text-[13px] ${
                  filter === f.id ? 'border-[#f05335] font-bold text-[#0050a2]' : 'border-transparent text-black hover:text-[#0050a2]'
                }`}
              >
                {f.label} <span className="tabular-nums">({counts[f.id]})</span>
              </button>
            ))}
          </div>

          <ul className="max-h-[60vh] overflow-y-auto divide-y divide-[#ccdcec]">
            {visible.length === 0 ? (
              <li className="px-4 py-6 text-center text-[13px] text-[#3373b5]">
                {filter === 'action' ? 'Nothing waits for you right now.' : filter === 'unread' ? 'You are all caught up.' : 'No notifications yet.'}
              </li>
            ) : (
              visible.map((n) => {
                const badge = notificationBadge(n, audience);
                const action = isActionRequired(n);
                return (
                  <li key={n.id} className={`px-4 py-3 ${n.read ? 'bg-white' : 'bg-[#f4f7fb]'}`} data-testid="notification-row">
                    <div className="flex items-start gap-2.5">
                      <span
                        aria-hidden
                        className={`mt-1.5 h-2 w-2 shrink-0 ${n.read ? 'bg-transparent' : 'bg-[#f05335]'}`}
                        title={n.read ? 'Read' : 'Unread'}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`border px-1.5 py-px text-[10px] font-bold uppercase tracking-wide ${BADGE_TONE[badge.tone]}`}>{badge.label}</span>
                          {action && <span className="border border-[#f05335] px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-[#c93a20]">Action required</span>}
                          <time dateTime={n.timestamp} className="ms-auto text-[11px] text-[#3373b5] tabular-nums whitespace-nowrap">
                            {formatNotificationTime(n.timestamp) || n.timestamp}
                          </time>
                        </div>
                        <p className={`mt-1 text-[13px] leading-snug text-black ${n.read ? '' : 'font-semibold'}`}>{n.title}</p>
                        {n.message && <p className="mt-0.5 text-[12px] leading-snug text-[#2b5a8a]">{n.message}</p>}
                        <div className="mt-2 flex justify-end">
                          <button
                            type="button"
                            onClick={() => act(n)}
                            className={`inline-flex items-center gap-1 border px-3 py-1.5 text-[12px] font-bold ${
                              action ? 'border-[#0050a2] bg-[#0050a2] text-white hover:bg-[#003d7c]' : 'border-[#0050a2] bg-white text-[#0050a2] hover:bg-[#eef4fa]'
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
