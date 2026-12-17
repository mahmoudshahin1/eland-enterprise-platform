/**
 * GET /api/live/stream — the signed-in user's live-refresh stream (server-sent events, item 8).
 *
 * The browser opens it with fetch and its usual `Authorization: Bearer` header (no token in the URL).
 * The stream carries change notes (topics and kinds, never record content), a `ready` event when it opens
 * and a `ping` heartbeat; it ends when the session token expires, so a signed-out tab stops hearing.
 */

import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { resolveRequestActor } from '../auth';
import { LIVE_EVENT_READY } from '../../domain/liveTopics';
import { liveHub, type LiveHub } from './liveHub';

/** Milliseconds until the bearer token expires (null when it carries no expiry). */
function tokenLifetimeMs(authorization: string | undefined): number | null {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  const decoded = token ? (jwt.decode(token) as { exp?: number } | null) : null;
  return decoded?.exp ? Math.max(0, decoded.exp * 1000 - Date.now()) : null;
}

export function createLiveRouter(hub: LiveHub = liveHub) {
  const router = Router();
  router.get('/stream', async (req: Request, res: Response) => {
    // Serverless hosting cannot hold a stream open: the browser falls back to polling.
    if (process.env.VERCEL) {
      res.status(503).json({ error: 'Live updates are not available on this hosting; pages refresh on a timer.' });
      return;
    }
    const actor = await resolveRequestActor(req.headers.authorization);
    if (!actor.id) {
      res.status(401).json({ error: 'Sign in to receive live updates.' });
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
    const cleanup = () => {
      if (expiry) clearTimeout(expiry);
      remove();
    };
    res.on('close', cleanup);
  });
  return router;
}

export const liveRouter = createLiveRouter();
