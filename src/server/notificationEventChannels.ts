/**
 * The channels the Admin switched off for a workflow notification event. Kept apart from the Admin service so the
 * notification senders can read it without importing the flow service (which imports them).
 * A missing row means "as before" (on); MAIL_TRANSPORT=off is decided later, in the mail sender, and still wins.
 */

import { getPrisma } from './db';

export const NOTIFICATION_CHANNELS = ['EMAIL', 'WHATSAPP', 'BELL'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export function isNotificationChannel(value: unknown): value is NotificationChannel {
  return typeof value === 'string' && (NOTIFICATION_CHANNELS as readonly string[]).includes(value);
}

/** The channels switched off for an event (empty when nothing is set). */
export async function disabledChannelsFor(eventCode: string): Promise<Set<NotificationChannel>> {
  const prisma = getPrisma();
  if (!prisma) return new Set();
  const rows = await prisma.notificationEventSetting.findMany({ where: { eventCode, enabled: false }, select: { channel: true } });
  return new Set(rows.map((r) => r.channel).filter(isNotificationChannel));
}

