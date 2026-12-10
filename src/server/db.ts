import { PrismaClient } from '@prisma/client';
import { logPlatform } from '../platform/logging/logger';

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
  if (!process.env.DATABASE_URL) return null;
  if (prisma === undefined) {
    const normalizedUrl = normalizeDatabaseUrl(process.env.DATABASE_URL);
    if (normalizedUrl && normalizedUrl !== process.env.DATABASE_URL) {
      process.env.DATABASE_URL = normalizedUrl;
    }

    prisma = new PrismaClient({
      datasources: normalizedUrl ? { db: { url: normalizedUrl } } : undefined,
      transactionOptions: {
        maxWait: 15000,
        timeout: 60000,
      },
    });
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
  try {
    await client.$queryRaw`SELECT 1`;
    return { ok: true, postgresql: true, prisma: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logPlatform('error', 'postgresql.health_failed', { error });
    return { ok: false, postgresql: false, prisma: true, error };
  }
}

export async function disconnectPrisma(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
    prisma = undefined;
  }
}
