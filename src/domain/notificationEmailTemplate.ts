/**
 * Notification e-mail format: a short event summary, the document references, the status and the next action,
 * as plain text and as a small inline-styled HTML mail. Pure; every interpolated value is escaped.
 */

import { ENERGYA_COMMERCIAL_OFFER_TEMPLATE } from './commercialOfferTemplate';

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

/**
 * The mails are company letters: the logo on white, one band with what happened, a form of details, and the company at the foot.
 * Outlook draws them with Word, so everything is a table with its colours on the cells, plain fonts, no shadow, no image from an address:
 * the logo travels in the mail itself (MAIL_LOGO_CID, attached by src/server/email/mailLogo.ts).
 */
export const MAIL_LOGO_CID = 'energya-logo';
const C = { page: '#e9eef4', card: '#ffffff', line: '#ccd7e3', soft: '#f3f6fa', blue: '#0050a2', navy: '#002f60', muted: '#4b6580', red: '#d8331f', redSoft: '#fdeeea', done: '#0050a2' };
const FONT = "Arial,Helvetica,'Segoe UI',sans-serif";
const COMPANY = ENERGYA_COMMERCIAL_OFFER_TEMPLATE.company;
const TABLE = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';

const paragraph = (text: string, style = '') => `<p style="margin:0 0 8px;font-size:14px;line-height:22px;color:${C.navy};${style}">${esc(text)}</p>`;

/** A button that Outlook draws too: the colour is on the table cell, not only on the link. */
const button = (url: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 4px"><tr><td bgcolor="${C.blue}" align="center" style="background:${C.blue};border-radius:4px"><a href="${esc(url)}" style="display:inline-block;padding:13px 32px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${esc(label)}</a></td></tr></table>`;

/** The letter: logo and kind of notice, the band with the title, the body (already escaped HTML), the company. */
function mailShell(title: string, body: string, opts: { kind?: string; band?: string } = {}): string {
  const head = `${TABLE}><tr><td style="padding:22px 28px"><img src="cid:${MAIL_LOGO_CID}" width="150" height="62" alt="Energya Cables" style="display:block;border:0;width:150px;height:62px;font-family:${FONT};font-size:20px;font-weight:700;color:${C.blue}"></td><td align="right" valign="middle" style="padding:22px 28px;font-size:13px;line-height:19px;color:${C.muted}">${esc(opts.kind ?? 'Notification')}</td></tr></table>`;
  const band = `${TABLE}><tr><td bgcolor="${C.navy}" style="background:${C.navy};border-top:4px solid ${C.red};padding:22px 28px;color:#ffffff"><h1 style="margin:0;font-size:21px;line-height:29px;font-weight:700;color:#ffffff">${esc(title)}</h1>${opts.band ?? ''}</td></tr></table>`;
  const foot = `${TABLE}><tr><td bgcolor="${C.soft}" style="background:${C.soft};border-top:1px solid ${C.line};padding:18px 28px;font-size:12px;line-height:18px;color:${C.muted}"><strong style="color:${C.navy}">${esc(COMPANY.legalName)}</strong><br>${esc(COMPANY.addressLines.join(', '))}<br>${esc(EMAIL_SIGNATURE)}. Please do not reply to this mail.</td></tr></table>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title><!--[if mso]><style>body,table,td,p,a,h1,h2{font-family:Arial,sans-serif !important}</style><![endif]--></head><body style="margin:0;padding:0;background:${C.page};font-family:${FONT}">${TABLE} bgcolor="${C.page}" style="background:${C.page}"><tr><td align="center" style="padding:24px 8px"><!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="max-width:640px;width:100%;background:${C.card};border:1px solid ${C.line};font-family:${FONT};text-align:left"><tr><td>${head}</td></tr><tr><td>${band}</td></tr><tr><td style="padding:24px 28px 28px">${body}</td></tr><tr><td>${foot}</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}

export function buildNotificationEmail(input: NotificationEmailInput): NotificationEmail {
  const greeting = input.greetingName ? `Hello ${input.greetingName},` : null;
  const textParts = [greeting, input.lines.join('\n'), input.actionUrl ? `Open: ${input.actionUrl}` : null, `— ${EMAIL_SIGNATURE}`];
  const text = textParts.filter((part): part is string => Boolean(part)).join('\n\n');

  const badge = referenceBadge(input.reference);
  const badgeHtml = badge
    ? `<p style="margin:0 0 12px"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${C.soft};border:1px solid ${C.line};color:${C.navy};font-size:12px;font-weight:700">${esc(badge)}${input.reference ? ` · ${esc(input.reference)}` : ''}</span></p>`
    : '';
  const linesHtml = input.lines.map((line) => paragraph(line)).join('');
  const action = input.actionUrl ? button(input.actionUrl, input.actionLabel || 'Open in Energya Connect') : '';
  const html = mailShell(input.subject, `${badgeHtml}${greeting ? paragraph(greeting) : ''}${linesHtml}${action}`);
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
  /** The time the whole path took, in words. */
  total?: string | null;
  /** Where the quotation is on its path; null when it is closed. */
  path?: { steps: readonly string[]; now: number } | null;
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
  const total = input.total ?? null;
  const label = input.actionLabel || 'Open quotation';

  const text = [
    input.heading,
    input.lead,
    `What to do: ${input.todo}`,
    [`Quotation: ${input.number} (version ${input.versionNo})`, ...facts.map(([k, v]) => `${k}: ${v}`)].join('\n'),
    cables.length
      ? ['Cables:', ...cables.map((c) => `Line ${c.line}: ${c.description}${c.length ? ` - ${c.length}` : ''}`), ...(more > 0 ? [`and ${more} more`] : [])].join('\n')
      : '',
    timeline.length ? ['Timeline:', ...timeline.map((t) => `${t.step}: ${t.who}, ${t.when}`), ...(total ? [`Total: ${total}`] : [])].join('\n') : '',
    `${label}: ${input.actionUrl}`,
    `— ${EMAIL_SIGNATURE}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const box = `border:1px solid ${C.line}`;
  const grid = (rows: string) => `${TABLE} style="border-collapse:collapse;${box}">${rows}</table>`;
  const sectionTitle = (t: string) => `<h2 style="margin:26px 0 8px;font-size:15px;line-height:20px;font-weight:700;color:${C.navy}">${esc(t)}</h2>`;
  const small = 'font-size:13px;line-height:19px;vertical-align:top;word-break:break-word';
  const labelCell = (t: string, width = '') => `<td${width} bgcolor="${C.soft}" style="${box};background:${C.soft};padding:9px 12px;${small};color:${C.muted}">${esc(t)}</td>`;
  const valueCell = (t: string, style = '') => `<td style="${box};padding:9px 12px;${small};color:${C.navy};${style}">${esc(t)}</td>`;
  const headCell = (t: string, extra = '') => `<td${extra} bgcolor="${C.blue}" style="${box};background:${C.blue};padding:8px 12px;font-size:12px;line-height:17px;font-weight:700;color:#ffffff">${esc(t)}</td>`;

  const urgent = input.urgent
    ? `<td style="padding-left:12px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.red}" style="background:${C.red};padding:4px 12px;font-size:12px;line-height:16px;font-weight:700;color:#ffffff">Urgent</td></tr></table></td>`
    : '';
  const band = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px"><tr><td style="font-size:15px;line-height:22px;color:#ffffff">Quotation <strong style="font-size:18px">${esc(input.number)}</strong> &nbsp;Version ${input.versionNo}</td>${urgent}</tr></table>`;
  const steps = input.path?.steps ?? [];
  const at = input.path?.now ?? -1;
  const path = steps.length
    ? `${TABLE} style="margin:18px 0 0;table-layout:fixed;border-collapse:collapse"><tr>${steps
        .map((name, i) => {
          const [bg, ink] = i < at ? ['#dce8f5', C.blue] : i === at ? [C.blue, '#ffffff'] : [C.soft, C.muted];
          return `<td align="center" bgcolor="${bg}" style="${box};background:${bg};padding:9px 4px;font-size:12px;line-height:16px;color:${ink};${i === at ? 'font-weight:700' : ''}">${esc(name)}<br>${i < at ? 'Done' : i === at ? 'Now here' : 'Next'}</td>`;
        })
        .join('')}</tr></table>`
    : '';
  const body = [
    paragraph(input.lead, 'font-size:15px;line-height:23px;margin:0'),
    path,
    `${TABLE} style="margin:18px 0 0"><tr><td bgcolor="${C.redSoft}" style="background:${C.redSoft};border:1px solid #f3c6bc;padding:13px 16px;font-size:14px;line-height:21px;color:${C.navy}"><strong>What to do:</strong> ${esc(input.todo)}</td></tr></table>`,
    sectionTitle('Quotation details'),
    grid(facts.map(([k, v]) => `<tr>${labelCell(k, ' width="34%"')}${valueCell(v, 'font-weight:700')}</tr>`).join('')),
    cables.length
      ? sectionTitle(`Cables (${count})`) +
        grid(
          `<tr>${headCell('Line', ' width="36"')}${headCell('Description')}${headCell('Length', ' width="80" align="right"')}</tr>` +
            cables.map((c) => `<tr>${valueCell(String(c.line))}${valueCell(c.description)}<td align="right" style="${box};padding:9px 12px;${small};color:${C.navy};white-space:nowrap">${esc(c.length ?? '')}</td></tr>`).join('')
        ) +
        (more > 0 ? paragraph(`and ${more} more`, `margin:8px 0 0;font-size:13px;color:${C.muted}`) : '')
      : '',
    timeline.length
      ? sectionTitle('Timeline') +
        grid(
          `<tr>${headCell('Step', ' width="34%"')}${headCell('By')}${headCell('When')}</tr>` +
            timeline.map((t) => `<tr>${valueCell(t.step)}${valueCell(t.who, 'font-weight:700')}${valueCell(t.when)}</tr>`).join('') +
            (total ? `<tr>${labelCell('Total time')}<td colspan="2" bgcolor="${C.soft}" style="${box};background:${C.soft};padding:9px 12px;${small};font-weight:700;color:${C.navy}">${esc(total)}</td></tr>` : '')
        )
      : '',
    button(input.actionUrl, label),
  ].join('');
  return { subject: input.subject, text, html: mailShell(input.urgent ? input.heading.replace(/^Urgent: /, '') : input.heading, body, { kind: 'Quotation notice', band }) };
}

/** HTML version of a mail that was queued with a plain-text body only. */
export function plainTextToEmailHtml(subject: string, bodyText: string): string {
  const lines = bodyText.split(/\r?\n/).filter((line, index, all) => line.trim() !== '' || (index > 0 && all[index - 1].trim() !== ''));
  return buildNotificationEmail({ subject, lines, reference: firstReferenceIn(`${subject} ${bodyText}`) }).html;
}
