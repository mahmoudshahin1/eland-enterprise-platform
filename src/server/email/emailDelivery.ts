import type { MailConfig } from './mailConfig';

/**
 * Delivery rules of the e-mail outbox, free of Prisma and nodemailer so they can be tested directly.
 * A failed send never throws to the caller: the row is rescheduled (1, 5, 15, 60 minutes) and becomes FAILED
 * after five attempts. Business transactions are never rolled back by a mail problem.
 */

export const RETRY_MINUTES = [1, 5, 15, 60] as const;
export const MAX_TRIES = 5;
export const BRIDGE_LEASE_MS = 120_000;

export interface OutboxRow {
  id: string;
  toAddress: string;
  subject: string;
  bodyText: string;
  bodyHtml: string | null;
  attempts: number;
  status: string;
  intendedAddress?: string | null;
  createdAt?: Date;
  attachments?: EmailAttachment[];
}

/** A file sent with the mail; the content travels base64-encoded through the outbox. */
export interface EmailAttachment {
  filename: string;
  contentType: string;
  contentBase64: string;
}

/** Reads the outbox JSON column; malformed entries are dropped. */
export function readEmailAttachments(value: unknown): EmailAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (a): a is EmailAttachment =>
      !!a && typeof a === 'object' && typeof (a as EmailAttachment).filename === 'string' && typeof (a as EmailAttachment).contentBase64 === 'string'
  ).map((a) => ({ filename: a.filename, contentType: a.contentType || 'application/octet-stream', contentBase64: a.contentBase64 }));
}

export interface OutboundMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string | null;
  attachments?: EmailAttachment[];
}

export interface Mailer {
  send(message: OutboundMessage): Promise<void>;
}

export interface DeliveryStore {
  findDue(limit: number, now: Date): Promise<OutboxRow[]>;
  markSent(id: string, data: { attempts: number; sentAt: Date; transport: string }): Promise<void>;
  markRetry(id: string, data: { attempts: number; nextAttemptAt: Date; lastError: string }): Promise<void>;
  markFailed(id: string, data: { attempts: number; lastError: string }): Promise<void>;
  /** Claims the next due mail for the Outlook bridge (status SENDING, leased until `leaseUntil`). */
  leaseNext(now: Date, leaseUntil: Date): Promise<OutboxRow | null>;
  findLeased(id: string): Promise<OutboxRow | null>;
}

export interface DeliveryDeps {
  config: MailConfig;
  mailer: Mailer | null;
  store: DeliveryStore;
  now?: () => Date;
}

export function nextAttemptAfter(attempts: number, now: Date): Date {
  const minutes = RETRY_MINUTES[Math.min(Math.max(attempts, 1), RETRY_MINUTES.length) - 1];
  return new Date(now.getTime() + minutes * 60_000);
}

/** Test mode redirects every mail to MAIL_TEST_TO and marks the subject with the intended recipient. */
export function applyTestMode(row: Pick<OutboxRow, 'toAddress' | 'subject'>, config: MailConfig) {
  if (config.testTo.length === 0) return { to: [row.toAddress], subject: row.subject, intended: null as string | null };
  return { to: config.testTo, subject: `[TEST for ${row.toAddress}] ${row.subject}`, intended: row.toAddress };
}

/** Why this mail must stay unsent (MAIL_MAX_AGE_HOURS, MAIL_ALLOWED_RECIPIENTS); null when it may go. */
export function blockedReason(row: Pick<OutboxRow, 'toAddress' | 'subject' | 'createdAt'>, config: MailConfig, now: Date): string | null {
  if (config.maxAgeHours && row.createdAt && now.getTime() - row.createdAt.getTime() > config.maxAgeHours * 3_600_000) {
    return `Not sent: queued, but older than ${config.maxAgeHours} hours (MAIL_MAX_AGE_HOURS).`;
  }
  const allowed = config.allowedRecipients;
  if (allowed.length) {
    const refused = applyTestMode(row, config).to.filter((to) => {
      const address = to.trim().toLowerCase();
      return !allowed.some((entry) => (entry.startsWith('@') ? address.endsWith(entry) : address === entry));
    });
    if (refused.length) return 'Not sent: the recipient is not in the allowed list (MAIL_ALLOWED_RECIPIENTS).';
  }
  return null;
}

export type DeliveryOutcome = 'SENT' | 'RETRY' | 'FAILED' | 'SKIPPED';

/** Sends one row through the SMTP mailer and records the outcome. */
export async function deliverOutboxRow(row: OutboxRow, deps: DeliveryDeps): Promise<DeliveryOutcome> {
  const { config, mailer, store } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (config.transport !== 'smtp' || !mailer || !config.from) return 'SKIPPED';
  const blocked = blockedReason(row, config, now);
  if (blocked) {
    await store.markFailed(row.id, { attempts: row.attempts, lastError: blocked });
    return 'SKIPPED';
  }
  const attempts = row.attempts + 1;
  const mode = applyTestMode(row, config);
  try {
    await mailer.send({
      from: `${config.fromName} <${config.from}>`,
      to: mode.to,
      subject: mode.subject,
      text: row.bodyText,
      html: row.bodyHtml,
      attachments: row.attachments ?? [],
    });
    await store.markSent(row.id, { attempts, sentAt: now, transport: 'smtp' });
    return 'SENT';
  } catch (err) {
    const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 240);
    if (attempts >= MAX_TRIES) {
      await store.markFailed(row.id, { attempts, lastError });
      return 'FAILED';
    }
    await store.markRetry(row.id, { attempts, nextAttemptAt: nextAttemptAfter(attempts, now), lastError });
    return 'RETRY';
  }
}

/**
 * Sends every due mail. A no-op unless the transport is `smtp`: with the Outlook bridge the mails stay QUEUED for
 * the bridge to collect, and with no transport they stay QUEUED until one is configured. Never marks anything failed.
 */
export async function drainDueEmails(deps: DeliveryDeps, limit = 20): Promise<{ processed: number; sent: number }> {
  if (deps.config.transport !== 'smtp' || !deps.mailer) return { processed: 0, sent: 0 };
  const now = (deps.now ?? (() => new Date()))();
  const due = await deps.store.findDue(limit, now);
  let sent = 0;
  for (const row of due) {
    if ((await deliverOutboxRow(row, deps)) === 'SENT') sent += 1;
  }
  return { processed: due.length, sent };
}
