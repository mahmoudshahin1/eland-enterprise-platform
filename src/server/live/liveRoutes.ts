/**
 * GET /api/live/stream — the signed-in user's live-refresh stream (server-sent events, item 8).
 *
 * The browser opens it with fetch and its usual `Authorization: Bearer` header (no token in the URL).
 * The stream carries change notes (topics and kinds, never record content), a `ready` event when it opens
 * and a `ping` heartbeat; it ends when the session token expires, and when a re-check (every few heartbeats)
 * finds the session revoked or the user deactivated, so a signed-out or locked user stops hearing. A customer of an
 * INACTIVE company (A6) gets 403 and no stream, and an open stream ends at the next re-check after deactivation.
 */

import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { resolveRequestActor, type RequestActor } from '../auth';
import { LIVE_EVENT_READY, LIVE_HEARTBEAT_MS, LIVE_UNAVAILABLE_HEADER } from '../../domain/liveTopics';
import { liveHub, type LiveHub } from './liveHub';
import { actorCompanyIsInactive, COMPANY_INACTIVE_FORBIDDEN_BODY, type CompanyClosesAccess } from '../companyInactiveGuard';

/** Milliseconds until the bearer token expires (null when it carries no expiry). */
function tokenLifetimeMs(authorization: string | undefined): number | null {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  const decoded = token ? (jwt.decode(token) as { exp?: number } | null) : null;
  return decoded?.exp ? Math.max(0, decoded.exp * 1000 - Date.now()) : null;
}

export interface LiveRouterOptions {
  /** How often an open stream re-checks its session and user (default: every 4 heartbeats). */
  recheckMs?: number;
  resolveActor?: (authorization: string | undefined) => Promise<RequestActor>;
  /** A6: whether a customer user's company is INACTIVE (default: the database check). */
  companyClosesAccess?: CompanyClosesAccess;
}

export function createLiveRouter(hub: LiveHub = liveHub, options: LiveRouterOptions = {}) {
  const router = Router();
  const recheckMs = options.recheckMs ?? LIVE_HEARTBEAT_MS * 4;
  const resolveActor = options.resolveActor ?? resolveRequestActor;
  const companyClosed = (actor: RequestActor) => actorCompanyIsInactive(actor, options.companyClosesAccess);
  router.get('/stream', async (req: Request, res: Response) => {
    // Serverless hosting cannot hold a stream open: the browser falls back to polling (and retries only rarely).
    if (process.env.VERCEL) {
      res.setHeader(LIVE_UNAVAILABLE_HEADER, '1');
      res.status(503).json({ error: 'Live updates are not available on this hosting; pages refresh on a timer.', code: 'LIVE_UNAVAILABLE' });
      return;
    }
    const actor = await resolveActor(req.headers.authorization);
    if (!actor.id) {
      res.status(401).json({ error: 'Sign in to receive live updates.' });
      return;
    }
    // A6: a customer of an INACTIVE company does not open a stream.
    if (await companyClosed(actor)) {
      res.status(403).json({ ...COMPANY_INACTIVE_FORBIDDEN_BODY });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    // no-transform + X-Accel-Buffering: no proxy or compression layer may buffer the stream.
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    req.socket.setNoDelay(true);
    req.socket.setTimeout(0);
    res.write(`retry: 5000\nevent: ${LIVE_EVENT_READY}\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);

    const remove = hub.add(res, { userId: actor.id, userType: actor.userType || 'unknown', roles: actor.roles ?? [] });
    const lifetime = tokenLifetimeMs(req.headers.authorization);
    const expiry = lifetime === null ? null : setTimeout(() => res.end(), Math.min(lifetime, 2_147_000_000));
    expiry?.unref?.();
    // The token may outlive the session (sign-out elsewhere, an administrator locks the user): re-check it.
    let checking = false;
    const recheck = setInterval(() => {
      if (checking || res.writableEnded) return;
      checking = true;
      resolveActor(req.headers.authorization)
        .then(async (current) => {
          if (current.id !== actor.id) res.end();
          // A6: the company was deactivated while the stream was open. The check fails closed, so a passing database
          // error also ends a customer's stream; the browser reconnects on its own.
          else if (await companyClosed(current)) res.end();
        })
        .catch(() => undefined)
        .finally(() => {
          checking = false;
        });
    }, recheckMs);
    recheck.unref?.();
    const cleanup = () => {
      if (expiry) clearTimeout(expiry);
      clearInterval(recheck);
      remove();
    };
    res.on('close', cleanup);
  });
  return router;
}

export const liveRouter = createLiveRouter();
