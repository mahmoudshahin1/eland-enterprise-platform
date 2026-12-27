import { getPrisma } from '../db';
import { PASSWORD_MAIL_EVENT, PASSWORD_MAIL_HIDDEN } from './passwordMail';
import { readEmailAttachments, type DeliveryStore, type OutboxRow } from './emailDelivery';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) {
    const err = new Error('Database is not configured.') as Error & { code: string };
    err.code = 'DB_UNAVAILABLE';
    throw err;
  }
  return prisma;
}

const toRow = (r: {
  id: string;
  toAddress: string;
  subject: string;
  bodyText: string;
  bodyHtml: string | null;
  attempts: number;
  status: string;
  intendedAddress: string | null;
  createdAt: Date;
  attachments?: unknown;
}): OutboxRow => ({
  id: r.id,
  toAddress: r.toAddress,
  subject: r.subject,
  bodyText: r.bodyText,
  bodyHtml: r.bodyHtml,
  attempts: r.attempts,
  status: r.status,
  intendedAddress: r.intendedAddress,
  createdAt: r.createdAt,
  attachments: readEmailAttachments(r.attachments),
});

/**
 * rc8: only mails queued while a transport was configured are delivered. Mails stored while e-mail was off stay in the
 * outbox as a record and are never sent later — switching e-mail on must not flush weeks of old (test) notifications.
 */
const dueWhere = (now: Date) => ({
  OR: [
    { status: 'QUEUED' as const, providerConfigured: true, nextAttemptAt: null },
    { status: 'QUEUED' as const, providerConfigured: true, nextAttemptAt: { lte: now } },
  ],
});

/** Prisma-backed outbox store used by the SMTP drain and the Outlook bridge. */
export const prismaDeliveryStore: DeliveryStore = {
  async findDue(limit, now) {
    const rows = await requirePrisma().emailOutbox.findMany({ where: dueWhere(now), orderBy: { createdAt: 'asc' }, take: limit });
    return rows.map(toRow);
  },
  async markSent(id, data) {
    const prisma = requirePrisma();
    // The code of a password mail is kept only until the mail has left.
    await prisma.emailOutbox.updateMany({ where: { id, eventCode: PASSWORD_MAIL_EVENT }, data: { bodyText: PASSWORD_MAIL_HIDDEN, bodyHtml: null } });
    await prisma.emailOutbox.update({
      where: { id },
      data: { status: 'SENT', attempts: data.attempts, sentAt: data.sentAt, transport: data.transport, lastError: null, leaseUntil: null, nextAttemptAt: null },
    });
  },
  async markRetry(id, data) {
    await requirePrisma().emailOutbox.update({
      where: { id },
      data: { status: 'QUEUED', attempts: data.attempts, nextAttemptAt: data.nextAttemptAt, lastError: data.lastError, leaseUntil: null },
    });
  },
  async markFailed(id, data) {
    await requirePrisma().emailOutbox.update({
      where: { id },
      data: { status: 'FAILED', attempts: data.attempts, lastError: data.lastError, leaseUntil: null, nextAttemptAt: null },
    });
  },
  async leaseNext(now, leaseUntil) {
    const prisma = requirePrisma();
    const candidate = await prisma.emailOutbox.findFirst({
      where: { OR: [...dueWhere(now).OR, { status: 'SENDING', leaseUntil: { lt: now } }] },
      orderBy: { createdAt: 'asc' },
    });
    if (!candidate) return null;
    // Claim it atomically: only one bridge call can win the row.
    const claimed = await prisma.emailOutbox.updateMany({
      where: { id: candidate.id, status: candidate.status, attempts: candidate.attempts },
      data: { status: 'SENDING', leaseUntil, attempts: { increment: 1 }, transport: 'outlook' },
    });
    if (claimed.count !== 1) return null;
    return toRow({ ...candidate, status: 'SENDING', attempts: candidate.attempts + 1 });
  },
  async findLeased(id) {
    const row = await requirePrisma().emailOutbox.findFirst({ where: { id, status: 'SENDING' } });
    return row ? toRow(row) : null;
  },
};
