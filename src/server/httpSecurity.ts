/**
 * HTTP security controls for the Express monolith.
 * Headers always on. CORS and login rate-limit apply in production (or when env flags are set).
 * Account lockout remains authoritative in identityService (LOGIN_LOCK_THRESHOLD).
 */

import type { NextFunction, Request, Response } from 'express';

/** The built app loads everything from its own address; styles are also written on elements. The dev server adds its own scripts, so production only. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'self' blob:",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function applySecurityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
}

export function applyCors(req: Request, res: Response, next: NextFunction) {
  const raw = process.env.CORS_ALLOWED_ORIGINS || '';
  const allowed = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  }
  if (req.method === 'OPTIONS' && origin && allowed.includes(origin)) {
    res.status(204).end();
    return;
  }
  next();
}

type Bucket = { count: number; resetAt: number };

/** Counts requests per key in one process. Finished windows are dropped, so names made up by a caller do not fill the memory. */
function createCounter() {
  const buckets = new Map<string, Bucket>();
  return {
    clear: () => buckets.clear(),
    /** True when this request is over `max` in the running window. */
    over(key: string, max: number, windowMs: number, now = Date.now()): boolean {
      const running = buckets.get(key);
      if (running && running.resetAt > now) {
        running.count += 1;
        return running.count > max;
      }
      if (buckets.size >= 10_000) for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return max < 1;
    },
  };
}

const loginCounter = createCounter();
const requestCounter = createCounter();

const addressOf = (req: Request) => String(req.ip || req.socket.remoteAddress || 'unknown');
const numberFrom = (value: string | undefined, fallback: number) => (Number(value) > 0 ? Number(value) : fallback);

function limitsOn(flag: string | undefined): boolean {
  if (flag === 'false') return false;
  return flag === 'true' || process.env.NODE_ENV === 'production';
}

export function isLoginRateLimitEnabled(): boolean {
  return limitsOn(process.env.LOGIN_RATE_LIMIT);
}

/**
 * Behind a proxy every person arrives from the proxy's address. TRUST_PROXY says how many proxies stand in front of the server (1 for one Nginx),
 * so that `req.ip` is the person's own. Never `true`: a caller could then write any address in the header.
 */
export function trustedProxyHops(value: string | undefined = process.env.TRUST_PROXY): number | false {
  const hops = Number(value);
  return Number.isInteger(hops) && hops > 0 && hops <= 5 ? hops : false;
}

/** Guessing passwords and reset codes: a few tries a minute per person and address, and ten times as many per address (an office shares one). */
export function loginRateLimit(req: Request, res: Response, next: NextFunction) {
  if (!isLoginRateLimitEnabled()) return next();
  const windowMs = numberFrom(process.env.LOGIN_RATE_WINDOW_MS, 60_000);
  const max = numberFrom(process.env.LOGIN_RATE_MAX, 20);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = String(body.email || body.username || body.userName || '').trim().toLowerCase().slice(0, 200);
  const address = addressOf(req);
  const personOver = loginCounter.over(`${req.path}|${address}|${name}`, max, windowMs);
  const addressOver = loginCounter.over(`${req.path}|${address}`, max * 10, windowMs);
  if (personOver || addressOver) {
    res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.', code: 'RATE_LIMITED' });
    return;
  }
  next();
}

/** A ceiling on everything one person (or, without a session, one address) may ask in a minute: far above what the pages do. */
export function createRequestRateLimit(sessionOf: (authorization?: string) => string | undefined) {
  return (req: Request, res: Response, next: NextFunction) => {
    // The pages and pictures of the app itself are not counted.
    if (!limitsOn(process.env.REQUEST_RATE_LIMIT) || !/^\/api(\/|$)/i.test(req.path)) return next();
    const person = sessionOf(req.headers.authorization);
    const max = person ? numberFrom(process.env.REQUEST_RATE_MAX, 1200) : numberFrom(process.env.REQUEST_RATE_MAX_SIGNED_OUT, 600);
    if (requestCounter.over(person ? `person|${person}` : `address|${addressOf(req)}`, max, 60_000)) {
      res.setHeader('Retry-After', '60');
      res.status(429).json({ error: 'Too many requests. Wait a minute and try again.', code: 'RATE_LIMITED' });
      return;
    }
    next();
  };
}

/** Test helper — does not change production lockout. */
export function resetLoginRateLimitForTests() {
  loginCounter.clear();
  requestCounter.clear();
}
