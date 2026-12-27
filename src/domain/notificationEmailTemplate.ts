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

/** The approved look (docs/design/SHAPE_A.md) as inline styles: mail programs do not read the app's style sheet. */
const C = { page: '#eef4fa', card: '#ffffff', line: '#dbe6f1', blue: '#0050a2', navy: '#002f60', muted: '#466a8f', tint: '#eef4fa', urgentBg: '#fdece8', urgent: '#c93a20' };
const FONT = "Figtree,Arial,'Segoe UI',sans-serif";

const paragraph = (text: string, style = '') => `<p style="margin:0 0 8px;font-size:14px;line-height:1.55;color:${C.navy};${style}">${esc(text)}</p>`;

/** A button that Outlook draws too: the colour is on the table cell, not only on the link. */
const button = (url: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 4px"><tr><td bgcolor="${C.blue}" style="background:${C.blue};border-radius:10px"><a href="${esc(url)}" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:14px;font-weight:700;color:#ffffff;text-decoration:none">${esc(label)}</a></td></tr></table>`;

/** White card on a light page with the name in text; `body` is already escaped HTML. */
function mailShell(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><!--[if mso]><style>body,table,td,p,a,h1{font-family:Arial,sans-serif !important}</style><![endif]--></head><body style="margin:0;padding:0;background:${C.page};font-family:${FONT}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.page}" style="background:${C.page}"><tr><td align="center" style="padding:24px 10px"><!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.card}" style="max-width:600px;width:100%;background:${C.card};border:1px solid ${C.line};border-radius:16px;font-family:${FONT};text-align:left"><tr><td style="padding:20px 22px 0;font-size:18px;font-weight:800;color:${C.blue}">Energya <span style="font-weight:600;color:${C.navy}">Connect</span></td></tr><tr><td style="padding:16px 22px 20px">${body}</td></tr><tr><td style="padding:12px 22px 16px;border-top:1px solid ${C.line};color:${C.muted};font-size:12px">${esc(EMAIL_SIGNATURE)}</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}

const h1 = (text: string) => `<h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;color:${C.navy}">${esc(text)}</h1>`;

export function buildNotificationEmail(input: NotificationEmailInput): NotificationEmail {
  const greeting = input.greetingName ? `Hello ${input.greetingName},` : null;
  const textParts = [greeting, input.lines.join('\n'), input.actionUrl ? `Open: ${input.actionUrl}` : null, `— ${EMAIL_SIGNATURE}`];
  const text = textParts.filter((part): part is string => Boolean(part)).join('\n\n');

  const badge = referenceBadge(input.reference);
  const badgeHtml = badge
    ? `<p style="margin:0 0 12px"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${C.tint};border:1px solid ${C.line};color:${C.navy};font-size:12px;font-weight:700">${esc(badge)}${input.reference ? ` · ${esc(input.reference)}` : ''}</span></p>`
    : '';
  const linesHtml = input.lines.map((line) => paragraph(line)).join('');
  const action = input.actionUrl ? button(input.actionUrl, input.actionLabel || 'Open in Energya Connect') : '';
  const html = mailShell(input.subject, `${h1(input.subject)}${badgeHtml}${greeting ? paragraph(greeting) : ''}${linesHtml}${action}`);
  return { subject: input.subject, text, html };
}

/** The facts of a quotation mail. An empty fact is left out; the mail never carries a price, a cost or a material. */
export interface QuotationEmailInput {
  subject: string;
  /** What happened. */
  heading: string;
  lead: string;
  /** What the reader has to do. */
  todo: string;
  number: string;
  versionNo: number;
  urgent: boolean;
  facts: Array<[label: string, value: string | null | undefined]>;
  cables?: Array<{ line: number; description: string; length: string | null }>;
  /** How many cables the quotation has; above the listed ones the mail says "and n more". */
  cableCount?: number;
  timeline?: Array<{ step: string; who: string; when: string }>;
  totalDays?: number | null;
  actionUrl: string;
  actionLabel?: string;
}

export const MAIL_CABLE_ROWS = 10;

export function buildQuotationEmail(input: QuotationEmailInput): NotificationEmail {
  const facts = input.facts.filter((f): f is [string, string] => Boolean(f[1] && String(f[1]).trim()));
  const cables = (input.cables ?? []).slice(0, MAIL_CABLE_ROWS);
  const count = input.cableCount ?? input.cables?.length ?? 0;
  const more = count - cables.length;
  const timeline = input.timeline ?? [];
  const days = input.totalDays == null ? null : `${input.totalDays} ${input.totalDays === 1 ? 'day' : 'days'}`;
  const label = input.actionLabel || 'Open quotation';

  const text = [
    input.heading,
    input.lead,
    `What to do: ${input.todo}`,
    [`Quotation: ${input.number} (version ${input.versionNo})`, ...facts.map(([k, v]) => `${k}: ${v}`)].join('\n'),
    cables.length
      ? ['Cables:', ...cables.map((c) => `Line ${c.line}: ${c.description}${c.length ? ` - ${c.length}` : ''}`), ...(more > 0 ? [`and ${more} more`] : [])].join('\n')
      : '',
    timeline.length ? ['Timeline:', ...timeline.map((t) => `${t.step}: ${t.who}, ${t.when}`), ...(days ? [`Total: ${days}`] : [])].join('\n') : '',
    `${label}: ${input.actionUrl}`,
    `— ${EMAIL_SIGNATURE}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const cell = `padding:8px 0;border-bottom:1px solid ${C.line};font-size:13px;line-height:1.45;vertical-align:top;word-break:break-word`;
  const sectionTitle = (t: string) => `<p style="margin:20px 0 4px;font-size:15px;font-weight:700;color:${C.navy}">${esc(t)}</p>`;
  const table = (rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`;
  const td = (value: string, style = '') => `<td style="${cell};color:${C.navy};${style}">${esc(value)}</td>`;
  const urgent = input.urgent
    ? ` <span style="display:inline-block;margin-left:8px;padding:2px 10px;border-radius:999px;background:${C.urgentBg};color:${C.urgent};font-size:12px;font-weight:700;vertical-align:middle">Urgent</span>`
    : '';
  const body = [
    h1(input.heading),
    paragraph(input.lead),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0"><tr><td bgcolor="${C.tint}" style="background:${C.tint};border-radius:12px;padding:14px 16px"><p style="margin:0;font-size:12px;color:${C.muted}">Quotation</p><p style="margin:2px 0;font-size:28px;line-height:1.2;font-weight:800;color:${C.blue};word-break:break-word">${esc(input.number)}</p><p style="margin:0;font-size:13px;color:${C.navy}">Version ${input.versionNo}${urgent}</p></td></tr></table>`,
    `<p style="margin:0 0 6px;font-size:14px;line-height:1.55;color:${C.navy}"><strong>What to do:</strong> ${esc(input.todo)}</p>`,
    table(facts.map(([k, v]) => `<tr><td width="34%" style="${cell};color:${C.muted};padding-right:10px">${esc(k)}</td>${td(v, 'font-weight:600')}</tr>`).join('')),
    cables.length
      ? sectionTitle(`Cables (${count})`) +
        table(
          cables
            .map((c) => `<tr><td width="28" style="${cell};color:${C.muted}">${c.line}</td>${td(c.description, 'padding-right:10px')}<td align="right" width="80" style="${cell};color:${C.navy};white-space:nowrap">${esc(c.length ?? '')}</td></tr>`)
            .join('')
        ) +
        (more > 0 ? paragraph(`and ${more} more`, `margin-top:8px;color:${C.muted}`) : '')
      : '',
    timeline.length
      ? sectionTitle('Timeline') +
        table(timeline.map((t) => `<tr><td width="34%" style="${cell};color:${C.muted};padding-right:10px">${esc(t.step)}</td>${td(`${t.who}, ${t.when}`)}</tr>`).join('')) +
        (days ? paragraph(`Total: ${days}`, 'margin-top:8px;font-weight:700') : '')
      : '',
    button(input.actionUrl, label),
  ].join('');
  return { subject: input.subject, text, html: mailShell(input.subject, body) };
}

/** HTML version of a mail that was queued with a plain-text body only. */
export function plainTextToEmailHtml(subject: string, bodyText: string): string {
  const lines = bodyText.split(/\r?\n/).filter((line, index, all) => line.trim() !== '' || (index > 0 && all[index - 1].trim() !== ''));
  return buildNotificationEmail({ subject, lines, reference: firstReferenceIn(`${subject} ${bodyText}`) }).html;
}
