import React, { useCallback, useEffect, useState } from 'react';
import { ACTION_LABEL, flowErrorMessage, quotationFlowApi, type NotificationSetting } from '../../services/quotationFlowApiService';
import { LATE_NOTIFICATION_EVENT, NOTIFICATION_CHANNEL_LABEL, NOTIFICATION_CHANNEL_ORDER, workflowNotificationEvents } from '../../domain/workflowNotificationEvents';

/**
 * Administration > Workflows: one switch per workflow notification event and channel (Bell, Email, WhatsApp).
 * A channel with no saved setting is on, as it always was; switching it off stops that channel for that event only.
 */
export const WorkflowNotificationSwitches: React.FC<{ token: string | null }> = ({ token }) => {
  const [settings, setSettings] = useState<NotificationSetting[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      setSettings(await quotationFlowApi.notificationSettings(token));
    } catch (err) {
      setError(flowErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const isOn = (eventCode: string, channel: NotificationSetting['channel']) => settings.find((s) => s.eventCode === eventCode && s.channel === channel)?.enabled ?? true;

  const toggle = async (eventCode: string, channel: NotificationSetting['channel'], enabled: boolean) => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await quotationFlowApi.setNotificationSetting(token, { eventCode, channel, enabled });
      await load();
    } catch (err) {
      setError(flowErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 p-4 space-y-3" data-testid="notification-switches">
      <div>
        <h2 className="font-extrabold text-sm">Workflow notifications</h2>
        <p className="text-[11px] text-slate-500">Choose which channels each step uses. Everything is on until you switch it off. The mail server setting still wins for Email.</p>
      </div>
      {error && <div role="alert" className="border border-red-200 bg-red-50 text-red-800 px-3 py-2 text-xs font-semibold">{error}</div>}
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="text-[11px] uppercase text-slate-500">
            <th className="py-1">Step</th>
            {NOTIFICATION_CHANNEL_ORDER.map((c) => (
              <th key={c}>{NOTIFICATION_CHANNEL_LABEL[c]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {workflowNotificationEvents().map(({ action, eventCode }) => (
            <tr key={eventCode} className="border-t border-slate-100" data-testid={`notification-event-${eventCode}`}>
              <td className="py-1.5">{ACTION_LABEL[action]}</td>
              {NOTIFICATION_CHANNEL_ORDER.map((channel) => (
                <td key={channel}>
                  <input
                    type="checkbox"
                    aria-label={`${ACTION_LABEL[action]}: ${NOTIFICATION_CHANNEL_LABEL[channel]}`}
                    checked={isOn(eventCode, channel)}
                    disabled={busy}
                    onChange={(e) => void toggle(eventCode, channel, e.target.checked)}
                  />
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-slate-100" data-testid={`notification-event-${LATE_NOTIFICATION_EVENT.eventCode}`}>
            <td className="py-1.5">{LATE_NOTIFICATION_EVENT.label}</td>
            {NOTIFICATION_CHANNEL_ORDER.map((channel) => (
              <td key={channel}>
                {channel === 'WHATSAPP' ? (
                  // A late notice goes to the bell and by email only, so there is no WhatsApp switch to turn.
                  <span className="text-slate-400" title="Late notices are not sent by WhatsApp" data-testid="late-whatsapp-none">—</span>
                ) : (
                  <input
                    type="checkbox"
                    aria-label={`${LATE_NOTIFICATION_EVENT.label}: ${NOTIFICATION_CHANNEL_LABEL[channel]}`}
                    checked={isOn(LATE_NOTIFICATION_EVENT.eventCode, channel)}
                    disabled={busy}
                    onChange={(e) => void toggle(LATE_NOTIFICATION_EVENT.eventCode, channel, e.target.checked)}
                  />
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </section>
  );
};
