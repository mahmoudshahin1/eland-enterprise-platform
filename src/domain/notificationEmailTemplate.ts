import { TDS_PALETTE as P } from './tds/tdsPalette';

/**
 * Notification e-mail format: a short event summary, the document references, the status and the next action,
 * as plain text and as a small inline-styled HTML mail. Pure; every interpolated value is escaped.
 */

export interface NotificationEmailInput {
  subject: string;
  greetingName?: string | null;
  lines: string[];
  /** Document reference shown as a badge, for example TCR-2026-000001 or SO26-00001. */
  reference?: string | null;
  actionUrl?: string | null;
  actionLabel?: string | null;
}

export interface NotificationEmail {
  subject: string;
  text: string;
  html: string;
}

export const EMAIL_SIGNATURE = 'Energya Connect (automatic message)';

const esc = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const REFERENCE_BADGES: Array<[RegExp, string]> = [
  [/^TCR-/i, 'Cable request'],
  [/^SO\d/i, 'Sales Order'],
  // Item 6: a Sales quotation is numbered QUO26-00019 (like a commercial offer); customers' inquiries stay INQ.
  [/^QUO/i, 'Quotation'],
  [/^INQ-?\d/i, 'Inquiry'],
];

export function referenceBadge(reference: string | null | undefined): string | null {
  const ref = String(reference ?? '').trim();
  if (!ref) return null;
  return REFERENCE_BADGES.find(([pattern]) => pattern.test(ref))?.[1] ?? 'Reference';
}

/** First document reference found in a text (used to badge mails that only carry a plain body). */
export function firstReferenceIn(text: string): string | null {
  const match = /\b(TCR-[A-Z0-9-]+|SO\d{2}-\d{3,}|QUO\d{2}-\d{3,}|INQ-\d{2}-\d{2}-\d{3,}|INQ\d{2}-\d{3,})\b/i.exec(text);
  return match ? match[1] : null;
}

export function buildNotificationEmail(input: NotificationEmailInput): NotificationEmail {
  const greeting = input.greetingName ? `Hello ${input.greetingName},` : null;
  const textParts = [greeting, input.lines.join('\n'), input.actionUrl ? `Open: ${input.actionUrl}` : null, `— ${EMAIL_SIGNATURE}`];
  const text = textParts.filter((part): part is string => Boolean(part)).join('\n\n');

  const badge = referenceBadge(input.reference);
  const badgeHtml = badge
    ? `<div style="margin:0 0 12px"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${P.rowShade};border:1px solid ${P.panel};color:${P.navy};font-size:11px;font-weight:700">${esc(badge)}${input.reference ? ` · ${esc(input.reference)}` : ''}</span></div>`
    : '';
  const linesHtml = input.lines.map((line) => `<p style="margin:0 0 6px;font-size:13px;line-height:1.5;color:${P.text}">${esc(line)}</p>`).join('');
  const action = input.actionUrl
    ? `<p style="margin:16px 0 0"><a href="${esc(input.actionUrl)}" style="display:inline-block;padding:8px 16px;border-radius:6px;background:${P.navy};color:#ffffff;font-size:13px;font-weight:700;text-decoration:none">${esc(input.actionLabel || 'Open in Energya Connect')}</a></p>`
    : '';
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:${P.rowShade};font-family:Segoe UI,Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${P.panel};border-radius:8px"><tr><td style="background:${P.navy};padding:12px 20px;border-radius:8px 8px 0 0;border-bottom:3px solid ${P.accent};color:#ffffff;font-size:14px;font-weight:700">Energya Connect</td></tr><tr><td style="padding:20px"><h1 style="margin:0 0 12px;font-size:16px;color:${P.navy}">${esc(input.subject)}</h1>${badgeHtml}${greeting ? `<p style="margin:0 0 10px;font-size:13px;color:${P.text}">${esc(greeting)}</p>` : ''}${linesHtml}${action}</td></tr><tr><td style="padding:10px 20px;border-top:1px solid ${P.rule};color:${P.muted};font-size:11px">${esc(EMAIL_SIGNATURE)}</td></tr></table></td></tr></table></body></html>`;
  return { subject: input.subject, text, html };
}

/** HTML version of a mail that was queued with a plain-text body only. */
export function plainTextToEmailHtml(subject: string, bodyText: string): string {
  const lines = bodyText.split(/\r?\n/).filter((line, index, all) => line.trim() !== '' || (index > 0 && all[index - 1].trim() !== ''));
  return buildNotificationEmail({ subject, lines, reference: firstReferenceIn(`${subject} ${bodyText}`) }).html;
}
