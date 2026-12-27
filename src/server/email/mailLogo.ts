/** The logo of the mails, sent inside each mail: a picture at an address does not show in Outlook, or on a test server for anybody. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { MAIL_LOGO_CID } from '../../domain/notificationEmailTemplate';

let logo: Buffer | null | undefined;

export function mailLogo(): Buffer | null {
  if (logo === undefined) {
    const file = ['public', 'dist'].map((dir) => path.join(process.cwd(), dir, 'brand', 'energya-logo-mail.png')).find((p) => existsSync(p));
    logo = file ? readFileSync(file) : null;
  }
  return logo;
}

/** For a mail whose HTML shows the logo: the file it shows. The logo's words stand in its place when the file is missing. */
export function inlineLogoOf(html: string | null | undefined): Array<{ filename: string; contentType: string; content: Buffer; cid: string; contentDisposition: 'inline' }> {
  const content = html?.includes(`cid:${MAIL_LOGO_CID}`) ? mailLogo() : null;
  return content ? [{ filename: 'energya-logo.png', contentType: 'image/png', content, cid: MAIL_LOGO_CID, contentDisposition: 'inline' }] : [];
}
