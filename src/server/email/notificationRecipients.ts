/**
 * The one place that decides who receives notification e-mails (rc7).
 *
 * Every e-mail goes ONLY to the people the event is addressed to — the same users who get the in-app bell:
 *   - a role hand-off (e.g. Customer → Technical Office) e-mails the active members of that role,
 *   - an assignment e-mails the assigned engineer / rep,
 *   - a customer-facing event e-mails the customer's own portal users.
 * No fixed team list is added any more. An optional monitoring copy can be configured with
 * NOTIFICATION_EMAIL_CC (comma separated); NOTIFICATION_EMAIL_RECIPIENTS is read as the same copy list for
 * backwards compatibility. Test mode (MAIL_TEST_TO) still redirects everything in the outbox.
 */

/** rc7: there is no default team list; kept (empty) for callers that still import it. */
export const DEFAULT_NOTIFICATION_EMAIL_RECIPIENTS: readonly string[] = [];

const ADDRESS_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export function normalizeEmailAddress(value: string | null | undefined): string | null {
  const address = String(value ?? '').trim().toLowerCase();
  return ADDRESS_PATTERN.test(address) ? address : null;
}

/** Optional monitoring copy (NOTIFICATION_EMAIL_CC, or the legacy NOTIFICATION_EMAIL_RECIPIENTS). */
export function notificationCopyAddresses(env: NodeJS.ProcessEnv): string[] {
  const raw = String(env.NOTIFICATION_EMAIL_CC ?? env.NOTIFICATION_EMAIL_RECIPIENTS ?? '');
  return raw
    .split(/[,;]/)
    .map((entry) => normalizeEmailAddress(entry))
    .filter((a): a is string => Boolean(a));
}

/**
 * The addresses of one notification: the event's own recipients first, then the optional monitoring copy,
 * de-duplicated (case-insensitive). With no recipients and no copy list the result is empty (nothing is sent).
 */
export function resolveNotificationEmailRecipients(
  env: NodeJS.ProcessEnv,
  audience: ReadonlyArray<string | null | undefined> = []
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of [...audience, ...notificationCopyAddresses(env)]) {
    const address = normalizeEmailAddress(candidate);
    if (address && !seen.has(address)) {
      seen.add(address);
      result.push(address);
    }
  }
  return result;
}
