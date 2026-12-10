/**
 * Demo fallbacks (fake personas, empty lists when PostgreSQL is not configured).
 *
 * Project rule: no mock data, no hardcoded passwords, no silent fallbacks that hide a
 * database failure — the ONLY exception is an explicit DEMO_MODE=true, which is always
 * disabled when NODE_ENV=production.
 *
 * Without DEMO_MODE=true a missing database fails loudly, exactly like production.
 */
export function isDemoFallbackAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DEMO_MODE === 'true' && env.NODE_ENV !== 'production';
}
