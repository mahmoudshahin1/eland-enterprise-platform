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
import { enqueueJob } from './jobs/jobQueue';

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

/** Enqueue a durable worker job for the next SMTP drain. */
export async function scheduleEmailOutboxDrain(runAfter = new Date(), trigger?: string) {
  // One drain job per minute is enough; the worker drains a batch.
  const inMinute = (minute: number, at: Date) =>
    enqueueJob({
      type: 'EMAIL_OUTBOX_DRAIN',
      payload: { limit: 20, trigger: trigger ?? 'scheduler' },
      runAfter: at,
      maxAttempts: 3,
      idempotencyKey: `EMAIL_OUTBOX_DRAIN:${minute}`,
    });
  const at = new Date(Math.max(runAfter.getTime(), Date.now()));
  const minute = Math.floor(at.getTime() / 60_000);
  const job = await inMinute(minute, at);
  if (job.status === 'QUEUED') return job;
  // The minute's job already ran (or is running) and may not see this mail: without the next minute's job it would wait
  // until some other mail is queued.
  return inMinute(minute + 1, new Date((minute + 1) * 60_000));
}

/** The job for the mails a batch left: one due now goes before a retry that waits. None when mail does not go by SMTP. */
export async function scheduleNextEmailOutboxDrain(transport = readMailConfig().transport) {
  const prisma = getPrisma();
  if (!prisma || transport !== 'smtp') return null;
  const next = await prisma.emailOutbox.findFirst({
    where: { status: 'QUEUED', providerConfigured: true },
    orderBy: [{ nextAttemptAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    select: { nextAttemptAt: true },
  });
  return next && scheduleEmailOutboxDrain(next.nextAttemptAt ?? new Date(), 'worker-follow-up');
}

/** Injectable collaborators (defaults are the real ones) so the enqueue/drain contract can be unit-tested. */
export interface EmailOutboxDeps {
  getPrisma: typeof getPrisma;
  readMailConfig: typeof readMailConfig;
  drain: (limit?: number) => Promise<unknown>;
  enqueueDrainJob: (trigger?: string) => Promise<unknown>;
}

const defaultDeps: EmailOutboxDeps = {
  getPrisma,
  readMailConfig,
  drain: drainEmailOutbox,
  enqueueDrainJob: (trigger) => scheduleEmailOutboxDrain(new Date(), trigger),
};

/**
 * Durable scheduling for the SMTP transport. The web request only stores the outbox row and queues a BackgroundJob;
 * the worker performs the send. A queueing failure never rolls back the business operation.
 */
let drainChain: Promise<void> = Promise.resolve();
function scheduleEmailDrain(outboxId: string, enqueueDrainJob: EmailOutboxDeps['enqueueDrainJob']): void {
  drainChain = drainChain.then(async () => {
    try {
      await enqueueDrainJob(outboxId);
    } catch (err) {
      console.error('[email] durable drain job enqueue failed — mail stays queued for retry', { outboxId }, err);
    }
  });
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
    scheduleEmailDrain(row.id, deps.enqueueDrainJob);
    return row;
  }

  // `outlook`: the bridge picks QUEUED mails up; no web-process delivery work is needed.
  return row;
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
  await scheduleEmailOutboxDrain(new Date(), `retry:${id}`);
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
