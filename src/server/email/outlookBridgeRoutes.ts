import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { BRIDGE_LEASE_MS, MAX_TRIES, applyTestMode, blockedReason, nextAttemptAfter, type DeliveryStore } from './emailDelivery';
import { readMailConfig, type MailConfig } from './mailConfig';
import { prismaDeliveryStore } from './emailOutboxStore';

/**
 * Outlook bridge API. A small script on a Windows PC with Outlook signed in polls these routes and sends each
 * mail from the signed-in mailbox, so no mail password is stored anywhere.
 *
 * Authentication is the shared secret in the X-Bridge-Token header only (constant-time comparison). These routes
 * never read a user session or JWT, and they answer 404 unless MAIL_TRANSPORT=outlook.
 */

export interface BridgeDeps {
  config: () => MailConfig;
  store: DeliveryStore;
  now?: () => Date;
}

const defaultDeps: BridgeDeps = { config: () => readMailConfig(), store: prismaDeliveryStore };

function tokenMatches(supplied: string | undefined, expected: string | null): boolean {
  if (!expected || typeof supplied !== 'string') return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createOutlookBridgeRouter(deps: BridgeDeps = defaultDeps): Router {
  const router = Router();
  const now = () => (deps.now ?? (() => new Date()))();

  /** Returns the config when the caller is the bridge, otherwise answers the error and returns null. */
  const authorize = (req: Request, res: Response): MailConfig | null => {
    const config = deps.config();
    if (config.transport !== 'outlook') {
      res.status(404).json({ error: 'Not found.' });
      return null;
    }
    if (!tokenMatches(req.header('x-bridge-token'), config.bridgeToken)) {
      res.status(401).json({ error: 'Invalid bridge token.' });
      return null;
    }
    return config;
  };

  router.get('/next', async (req, res) => {
    const config = authorize(req, res);
    if (!config) return;
    try {
      const at = now();
      const lease = () => deps.store.leaseNext(at, new Date(at.getTime() + BRIDGE_LEASE_MS));
      let row = await lease();
      // Mails the trial settings hold back are closed with the reason; the bridge gets the next one.
      for (let held = 0; row && held < 200; held += 1) {
        const reason = blockedReason(row, config, at);
        if (!reason) break;
        await deps.store.markFailed(row.id, { attempts: row.attempts - 1, lastError: reason });
        row = await lease();
      }
      if (row && blockedReason(row, config, at)) row = null;
      if (!row) return res.status(204).end();
      const mode = applyTestMode(row, config);
      res.json({ id: row.id, to: mode.to, subject: mode.subject, text: row.bodyText, html: row.bodyHtml, attachments: row.attachments ?? [] });
    } catch {
      res.status(500).json({ error: 'The outbox is not available.' });
    }
  });

  router.post('/:id/done', async (req, res) => {
    if (!authorize(req, res)) return;
    try {
      const row = await deps.store.findLeased(req.params.id);
      if (!row) return res.status(404).json({ error: 'No leased mail with this id.' });
      await deps.store.markSent(row.id, { attempts: row.attempts, sentAt: now(), transport: 'outlook' });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'The outbox is not available.' });
    }
  });

  router.post('/:id/fail', async (req, res) => {
    if (!authorize(req, res)) return;
    try {
      const row = await deps.store.findLeased(req.params.id);
      if (!row) return res.status(404).json({ error: 'No leased mail with this id.' });
      const reason = String((req.body as { error?: unknown } | undefined)?.error ?? 'Outlook did not send the mail').slice(0, 240);
      if (row.attempts >= MAX_TRIES) await deps.store.markFailed(row.id, { attempts: row.attempts, lastError: reason });
      else await deps.store.markRetry(row.id, { attempts: row.attempts, nextAttemptAt: nextAttemptAfter(row.attempts, now()), lastError: reason });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'The outbox is not available.' });
    }
  });

  return router;
}

export const outlookBridgeRouter = createOutlookBridgeRouter();
