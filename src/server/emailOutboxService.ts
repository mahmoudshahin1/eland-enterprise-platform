/**
 * Durable e-mail queue. Transport settings come from the environment only (see email/mailConfig); never commit secrets.
 * A mail problem must never roll back business (an ISSUED quotation stays issued): every send failure is recorded
 * on the outbox row and retried, and callers enqueue after their transaction has committed.
 *
 * Transports: `smtp` sends in the background right after enqueue (never inside the request) and on every drain;
 * `outlook` leaves mails QUEUED for the Outlook bridge (email/outlookBridgeRoutes); `off` keeps them QUEUED until a
 * transport is configured.
 */

import { getPrisma } from './db';
import { plainTextToEmailHtml } from '../domain/notificationEmailTemplate';
import { drainDueEmails, type EmailAttachment } from './email/emailDelivery';
import { prismaDeliveryStore } from './email/emailOutboxStore';
import { readMailConfig } from './email/mailConfig';
import { createSmtpMailer } from './email/smtpTransport';

export type EmailEventCode =
  | 'INQUIRY_SUBMITTED'
  | 'STANDARD_TO_REQUIRED'
  | 'STANDARD_QUOTATION_RETURNED'
  | 'STANDARD_QUOTATION_ISSUED'
  | 'QUOTATION_ISSUED'
  | 'STANDARD_CUSTOMER_DECISION'
  | 'STANDARD_CLARIFICATION_REQUESTED';

export interface EnqueueEmailInput {
  toAddress: string;
  subject: string;
  bodyText: string;
  /** Optional HTML alternative; built from the plain text when omitted. */
  bodyHtml?: string;
  eventCode: string;
  entityType?: string;
  entityId?: string;
  attachments?: EmailAttachment[];
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) {
    const err = new Error('Database is not configured.') as Error & { code: string };
    err.code = 'DB_UNAVAILABLE';
    throw err;
  }
  return prisma;
}

/** Sends every due mail over SMTP. A no-op for the `outlook` and `off` transports. */
export async function drainEmailOutbox(limit = 20) {
  const config = readMailConfig();
  return drainDueEmails({ config, mailer: createSmtpMailer(config), store: prismaDeliveryStore }, limit);
}

/** Injectable collaborators (defaults are the real ones) so the enqueue/drain contract can be unit-tested. */
export interface EmailOutboxDeps {
  getPrisma: typeof getPrisma;
  readMailConfig: typeof readMailConfig;
  drain: (limit?: number) => Promise<unknown>;
}

const defaultDeps: EmailOutboxDeps = { getPrisma, readMailConfig, drain: drainEmailOutbox };

/**
 * Background drain for the SMTP transport. A send (or an SMTP outage) can take seconds, so it never runs inside the
 * caller's request: `enqueueEmail` returns once the row is stored and the drain starts on the next tick. Drains run one
 * after another, rows enqueued in the meantime share the next run, and a failure is logged with the outbox ids it was
 * meant to send; the rows stay QUEUED and the retry/backoff of the delivery store takes over.
 */
let drainScheduled = false;
let drainChain: Promise<void> = Promise.resolve();
const pendingOutboxIds = new Set<string>();

function scheduleEmailDrain(outboxId: string, drain: EmailOutboxDeps['drain']): void {
  pendingOutboxIds.add(outboxId);
  if (drainScheduled) return;
  drainScheduled = true;
  drainChain = drainChain.then(
    () =>
      new Promise<void>((resolve) => {
        setImmediate(() => {
          drainScheduled = false;
          const ids = [...pendingOutboxIds];
          pendingOutboxIds.clear();
          Promise.resolve()
            .then(() => drain())
            .catch((err) => console.error('[email] background delivery failed — mail stays queued for retry', { outboxIds: ids }, err))
            .finally(resolve);
        });
      })
  );
}

/** Resolves when every drain scheduled so far has finished (tests and graceful shutdown); never rejects. */
export function flushEmailDrainForTests(): Promise<void> {
  return drainChain;
}

export async function enqueueEmail(input: EnqueueEmailInput, overrides: Partial<EmailOutboxDeps> = {}) {
  const deps: EmailOutboxDeps = { ...defaultDeps, ...overrides };
  const prisma = deps.getPrisma();
  if (!prisma) {
    const err = new Error('Database is not configured.') as Error & { code: string };
    err.code = 'DB_UNAVAILABLE';
    throw err;
  }
  const config = deps.readMailConfig();
  const row = await prisma.emailOutbox.create({
    data: {
      toAddress: input.toAddress,
      subject: input.subject,
      bodyText: input.bodyText,
      bodyHtml: input.bodyHtml ?? plainTextToEmailHtml(input.subject, input.bodyText),
      eventCode: input.eventCode,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      status: 'QUEUED',
      providerConfigured: config.transport !== 'off',
      transport: config.transport === 'off' ? null : config.transport,
      ...(input.attachments?.length ? { attachments: input.attachments as unknown as object } : {}),
    },
  });

  if (config.transport === 'off') {
    console.info('[email] Email queued / provider not configured', {
      id: row.id,
      to: input.toAddress,
      subject: input.subject,
      eventCode: input.eventCode,
    });
    return row;
  }

  if (config.transport === 'smtp') {
    scheduleEmailDrain(row.id, deps.drain);
    return row;
  }

  // `outlook`: the drain is a no-op (the bridge picks QUEUED mails up), so it stays inline as before.
  try {
    await deps.drain();
  } catch (err) {
    console.warn('[email] delivery run failed — mail stays queued for retry', err);
  }
  return (await prisma.emailOutbox.findUnique({ where: { id: row.id } })) ?? row;
}

export async function retryFailedEmail(id: string) {
  const prisma = requirePrisma();
  const row = await prisma.emailOutbox.findUnique({ where: { id } });
  if (!row) {
    const err = new Error(`Email ${id} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (row.status === 'SENT') return row;
  await prisma.emailOutbox.update({
    where: { id },
    data: { status: 'QUEUED', attempts: 0, lastError: null, nextAttemptAt: null, leaseUntil: null },
  });
  try {
    await drainEmailOutbox();
  } catch (err) {
    console.warn('[email] delivery run failed — mail stays queued for retry', err);
  }
  return (await prisma.emailOutbox.findUnique({ where: { id } })) ?? row;
}

export async function listEmailOutbox(filter?: { entityId?: string; status?: string }) {
  const prisma = requirePrisma();
  return prisma.emailOutbox.findMany({
    where: {
      ...(filter?.entityId ? { entityId: filter.entityId } : {}),
      ...(filter?.status ? { status: filter.status as 'QUEUED' | 'SENT' | 'FAILED' | 'SENDING' } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}
