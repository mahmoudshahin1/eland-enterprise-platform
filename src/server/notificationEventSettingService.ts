/**
 * Admin's per-event, per-channel switch for workflow notifications. A missing row means "as before" (on), so a
 * fresh database behaves exactly as it did. MAIL_TRANSPORT=off is decided later, in the mail sender, and still wins.
 */

import type { RequestActor } from './auth';
import { flowActorRoles } from '../domain/quotationFlow';
import { QuotationFlowError, prismaOrThrow } from './quotationFlowService';

export { NOTIFICATION_CHANNELS, isNotificationChannel, disabledChannelsFor, type NotificationChannel } from './notificationEventChannels';
import { isNotificationChannel } from './notificationEventChannels';

export async function listNotificationEventSettings(actor: RequestActor) {
  requireAdmin(actor);
  const rows = await prismaOrThrow().notificationEventSetting.findMany({ orderBy: [{ eventCode: 'asc' }, { channel: 'asc' }] });
  return rows.map((r) => ({ eventCode: r.eventCode, channel: r.channel, enabled: r.enabled }));
}

export async function setNotificationEventSetting(input: { eventCode?: unknown; channel?: unknown; enabled?: unknown }, actor: RequestActor) {
  requireAdmin(actor);
  const eventCode = typeof input.eventCode === 'string' ? input.eventCode.trim() : '';
  if (!/^[A-Z0-9_]{3,80}$/.test(eventCode)) throw new QuotationFlowError('Name the notification event.', 'VALIDATION_FAILED');
  if (!isNotificationChannel(input.channel)) throw new QuotationFlowError('Choose Email, WhatsApp or Bell.', 'VALIDATION_FAILED');
  if (typeof input.enabled !== 'boolean') throw new QuotationFlowError('Say whether the channel is on or off.', 'VALIDATION_FAILED');
  const row = await prismaOrThrow().notificationEventSetting.upsert({
    where: { eventCode_channel: { eventCode, channel: input.channel } },
    create: { eventCode, channel: input.channel, enabled: input.enabled, updatedBy: actor.id ?? null },
    update: { enabled: input.enabled, updatedBy: actor.id ?? null },
  });
  return { eventCode: row.eventCode, channel: row.channel, enabled: row.enabled };
}

function requireAdmin(actor: RequestActor) {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (actor.userType === 'customer' || !flowActorRoles(actor).admin) {
    throw new QuotationFlowError('Only the system administrator changes notification settings.', 'FORBIDDEN');
  }
}
