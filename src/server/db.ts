import { PrismaClient } from '@prisma/client';
import { logPlatform } from '../platform/logging/logger';
import { withLivePublishing } from './live/livePublisher';

let prisma: PrismaClient | null | undefined;

/**
 * Normalizes a Neon database connection URL for serverless environments (Vercel, AWS Lambda).
 * Automatically injects the '-pooler' PgBouncer hostname if missing and ensures sslmode=require.
 */
export function normalizeDatabaseUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return rawUrl;
  let url = rawUrl.trim();

  // If pointing to Neon and missing the '-pooler' connection pooler endpoint
  if (url.includes('.neon.tech') && !url.includes('-pooler')) {
    // Matches @ep-xxx-xxx.c-6.us-east-2.aws.neon.tech and injects -pooler
    url = url.replace(/@(ep-[a-zA-Z0-9-]+)\.([a-zA-Z0-9-]+\.[a-zA-Z0-9-]+\.aws\.neon\.tech)/, '@$1-pooler.$2');
    if (!url.includes('-pooler')) {
      url = url.replace(/@(ep-[^.]+)\.([^/]+)/, '@$1-pooler.$2');
    }
  }

  // Local Docker/Postgres does not expose TLS; keep SSL enforcement for hosted databases.
  if (!url.includes('sslmode=')) {
    const isLocal = /@(127\.0\.0\.1|localhost)([:/]|$)/i.test(url);
    url += (url.includes('?') ? '&' : '?') + (isLocal ? 'sslmode=disable' : 'sslmode=require');
  }

  // Ensure connect_timeout=15 for serverless cold starts
  if (!url.includes('connect_timeout=')) {
    url += (url.includes('?') ? '&' : '?') + 'connect_timeout=15';
  }

  return url;
}

export function getPrisma(): PrismaClient | null {
  const configuredUrl = process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!configuredUrl) return null;
  if (prisma === undefined) {
    const normalizedUrl = normalizeDatabaseUrl(configuredUrl);
    if (normalizedUrl && normalizedUrl !== process.env.DATABASE_URL) {
      process.env.DATABASE_URL = normalizedUrl;
    }

    // Writes of quotations, requests, orders and notifications publish live-refresh change notes (item 8).
    prisma = withLivePublishing(
      new PrismaClient({
        datasources: normalizedUrl ? { db: { url: normalizedUrl } } : undefined,
        transactionOptions: {
          maxWait: 15000,
          timeout: 60000,
        },
      })
    );
  }
  return prisma;
}

export async function checkDatabase(): Promise<{
  ok: boolean;
  postgresql: boolean;
  prisma: boolean;
  error?: string;
}> {
  const client = getPrisma();
  if (!client) {
    return { ok: false, postgresql: false, prisma: false, error: 'DATABASE_URL is not set' };
  }
  let lastError = 'Database health check failed.';
  // A local PostgreSQL container can be briefly unavailable while the
  // connection pool is recovering from concurrent imports/tests. Keep the
  // health endpoint truthful, but give transient startup/pool failures a
  // bounded retry window before reporting the database as down.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await client.$queryRaw`SELECT 1`;
      return { ok: true, postgresql: true, prisma: true };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < 7) await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  logPlatform('error', 'postgresql.health_failed', { error: lastError });
  return { ok: false, postgresql: false, prisma: true, error: lastError };
}

export async function disconnectPrisma(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
    prisma = undefined;
  }
}
