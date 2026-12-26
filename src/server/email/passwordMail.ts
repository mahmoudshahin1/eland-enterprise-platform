/** The mail that carries a password code: the code is for the person it is sent to, not for whoever looks at the outgoing mail. */
export const PASSWORD_MAIL_EVENT = 'PASSWORD_RESET';
export const PASSWORD_MAIL_HIDDEN = '(a password code)';

/** An outgoing mail as it may be shown: a password mail without its text. */
export function shownMail<T extends { eventCode: string; bodyText: string; bodyHtml: string | null }>(row: T): T {
  return row.eventCode === PASSWORD_MAIL_EVENT ? { ...row, bodyText: PASSWORD_MAIL_HIDDEN, bodyHtml: null } : row;
}
