/** Mail transport settings, read from the environment only. Never hard-code credentials. */

export type MailTransportKind = 'smtp' | 'outlook' | 'off';
export type SmtpSecurity = 'starttls' | 'tls' | 'none';

export interface MailConfig {
  transport: MailTransportKind;
  host: string | null;
  port: number;
  security: SmtpSecurity;
  user: string | null;
  pass: string | null;
  from: string | null;
  fromName: string;
  timeoutMs: number;
  publicUrl: string | null;
  /** Test mode: every mail is redirected to these addresses and its subject is prefixed. */
  testTo: string[];
  /** Shared secret of the Outlook bridge; ignored unless it has at least 32 characters. */
  bridgeToken: string | null;
  /** MAIL_MAX_AGE_HOURS: a queued mail older than this is not sent. Null (default): no limit. */
  maxAgeHours: number | null;
  /** MAIL_ALLOWED_RECIPIENTS (trials): addresses and domains ("@name") that may receive mail. Empty (default): anybody. */
  allowedRecipients: string[];
}

export const MIN_BRIDGE_TOKEN_LENGTH = 32;

function securityFrom(value: string | undefined): SmtpSecurity {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'tls' || v === 'true' || v === 'ssl') return 'tls';
  if (v === 'none') return 'none';
  return 'starttls';
}

export function readMailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const host = env.SMTP_HOST?.trim() || null;
  const from = (env.SMTP_FROM || env.SMTP_USER || '').trim() || null;
  const requested = (env.MAIL_TRANSPORT ?? '').trim().toLowerCase();
  const transport: MailTransportKind =
    requested === 'outlook' ? 'outlook' : requested === 'off' ? 'off' : host && from ? 'smtp' : 'off';
  const security = securityFrom(env.SMTP_SECURE);
  const token = env.MAIL_BRIDGE_TOKEN?.trim() ?? '';
  return {
    transport,
    host,
    port: Number(env.SMTP_PORT) || (security === 'tls' ? 465 : 587),
    security,
    user: env.SMTP_USER?.trim() || null,
    pass: env.SMTP_PASS || null,
    from,
    fromName: 'Energya Connect',
    timeoutMs: Number(env.SMTP_TIMEOUT_MS) || 15000,
    publicUrl: (env.APP_BASE_URL || env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '') || null,
    testTo: (env.MAIL_TEST_TO ?? '')
      .split(/[,;]/)
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
    bridgeToken: token.length >= MIN_BRIDGE_TOKEN_LENGTH ? token : null,
    maxAgeHours: Number(env.MAIL_MAX_AGE_HOURS) > 0 ? Number(env.MAIL_MAX_AGE_HOURS) : null,
    allowedRecipients: (env.MAIL_ALLOWED_RECIPIENTS ?? '')
      .split(/[,;]/)
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
      // "name.com" means the domain too.
      .map((entry) => (entry.includes('@') ? entry : `@${entry}`)),
  };
}
