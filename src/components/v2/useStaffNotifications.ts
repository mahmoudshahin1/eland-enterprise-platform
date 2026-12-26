import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { resolveNotificationTarget } from '../../domain/notificationNavigation';
import { createLiveRefresh } from '../../services/live/liveRefresh';
import { useLiveConnection } from '../../services/live/useLiveRefresh';
import type { SystemNotification } from '../../types';

/**
 * The bell of the header on the V2 pages: the signed-in person's own notifications, the same list and the same
 * steps as on the other staff pages (App.tsx).
 */
export function useStaffNotifications() {
  const { currentUser, jwtToken } = useAuth();
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  useLiveConnection(jwtToken);

  useEffect(() => {
    if (!jwtToken) return;
    let cancelled = false;
    const load = () => {
      void fetch('/api/notifications', { headers: { Authorization: `Bearer ${jwtToken}` } })
        .then((response) => response.json())
        .then((body) => {
          if (cancelled || !Array.isArray(body.notifications)) return;
          setNotifications((body.notifications as SystemNotification[]).map((n) => ({ ...n, type: n.type || 'system' })));
        })
        .catch(() => undefined);
    };
    load();
    const live = createLiveRefresh([liveTopics.notifications], load, { fallbackMs: 10000, resyncMs: 60000, debounceMs: 200, guardEditing: false });
    return () => {
      cancelled = true;
      live.dispose();
    };
  }, [jwtToken]);

  const post = (path: string) => {
    if (!jwtToken) return;
    void fetch(path, { method: 'POST', headers: { Authorization: `Bearer ${jwtToken}`, 'Content-Type': 'application/json' } }).catch(() => undefined);
  };

  const markAllRead = () => {
    setNotifications((all) => all.map((n) => ({ ...n, read: true })));
    post('/api/notifications/read-all');
  };

  const open = (notification: SystemNotification) => {
    post(`/api/notifications/${encodeURIComponent(notification.id)}/read`);
    setNotifications((all) => all.map((n) => (n.id === notification.id ? { ...n, read: true } : n)));
    const roles = [...(currentUser?.roles || []), currentUser?.role || ''].filter(Boolean);
    const target = resolveNotificationTarget(notification, 'internal', roles);
    if (target.kind === 'path') navigate(target.path, target.inquiryId ? { state: { inquiryId: target.inquiryId } } : undefined);
  };

  return { notifications, markAllRead, open };
}
