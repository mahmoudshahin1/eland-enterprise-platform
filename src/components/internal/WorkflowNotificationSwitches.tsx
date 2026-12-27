import React, { useCallback, useEffect, useState } from 'react';
import { ACTION_LABEL, flowErrorMessage, quotationFlowApi, type NotificationSetting } from '../../services/quotationFlowApiService';
import { ADMIN_COMPLETION_EVENT, LATE_NOTIFICATION_EVENT, NOTIFICATION_CHANNEL_LABEL, NOTIFICATION_CHANNEL_ORDER, workflowNotificationEvents } from '../../domain/workflowNotificationEvents';
import { Card, Table, TBody, Td, Th, THead } from '../ui';
import { Failure } from './admin/AdminParts';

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
    <Card
      title="Workflow notifications"
      subtitle="Choose which channels each step uses. Everything is on until you switch it off. The mail server setting still wins for Email."
      flushBody
      data-testid="notification-switches"
    >
      {error && (
        <div className="px-[18px] pt-3">
          <Failure message={error} />
        </div>
      )}
      <Table minWidth={520} className="mt-3 border-0 shadow-none">
        <THead>
          <tr>
            <Th>Step</Th>
            {NOTIFICATION_CHANNEL_ORDER.map((c) => (
              <Th key={c}>{NOTIFICATION_CHANNEL_LABEL[c]}</Th>
            ))}
          </tr>
        </THead>
        <TBody>
          {workflowNotificationEvents().map(({ action, eventCode }) => (
            <tr key={eventCode} data-testid={`notification-event-${eventCode}`}>
              <Td className="font-semibold">{ACTION_LABEL[action]}</Td>
              {NOTIFICATION_CHANNEL_ORDER.map((channel) => (
                <Td key={channel}>
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    aria-label={`${ACTION_LABEL[action]}: ${NOTIFICATION_CHANNEL_LABEL[channel]}`}
                    checked={isOn(eventCode, channel)}
                    disabled={busy}
                    onChange={(e) => void toggle(eventCode, channel, e.target.checked)}
                  />
                </Td>
              ))}
            </tr>
          ))}
          <tr data-testid={`notification-event-${LATE_NOTIFICATION_EVENT.eventCode}`}>
            <Td className="font-semibold">{LATE_NOTIFICATION_EVENT.label}</Td>
            {NOTIFICATION_CHANNEL_ORDER.map((channel) => (
              <Td key={channel}>
                {channel === 'WHATSAPP' ? (
                  // A late notice goes to the bell and by email only, so there is no WhatsApp switch to turn.
                  <span className="text-muted" title="Late notices are not sent by WhatsApp" data-testid="late-whatsapp-none">—</span>
                ) : (
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    aria-label={`${LATE_NOTIFICATION_EVENT.label}: ${NOTIFICATION_CHANNEL_LABEL[channel]}`}
                    checked={isOn(LATE_NOTIFICATION_EVENT.eventCode, channel)}
                    disabled={busy}
                    onChange={(e) => void toggle(LATE_NOTIFICATION_EVENT.eventCode, channel, e.target.checked)}
                  />
                )}
              </Td>
            ))}
          </tr>
          <tr data-testid={`notification-event-${ADMIN_COMPLETION_EVENT.eventCode}`}>
            <Td className="font-semibold">{ADMIN_COMPLETION_EVENT.label}</Td>
            {NOTIFICATION_CHANNEL_ORDER.map((channel) => (
              <Td key={channel}>
                {channel !== 'EMAIL' ? (
                  <span className="text-muted" title="The summary goes by email only">—</span>
                ) : (
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    aria-label={`${ADMIN_COMPLETION_EVENT.label}: ${NOTIFICATION_CHANNEL_LABEL[channel]}`}
                    checked={isOn(ADMIN_COMPLETION_EVENT.eventCode, channel)}
                    disabled={busy}
                    onChange={(e) => void toggle(ADMIN_COMPLETION_EVENT.eventCode, channel, e.target.checked)}
                  />
                )}
              </Td>
            ))}
          </tr>
        </TBody>
      </Table>
      <p className="eq-muted border-t border-line px-[18px] py-3">Late notices are not sent by WhatsApp</p>
    </Card>
  );
};
