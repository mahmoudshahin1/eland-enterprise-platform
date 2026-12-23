/**
 * The Content-Disposition of a downloaded file. A header takes plain characters only, so a name with other characters (a TDS named in
 * Arabic, say) is sent in the encoded form beside a plain one; an ASCII name keeps the simple form.
 */
export function attachmentDisposition(fileName: string): string {
  const clean = fileName.replace(/["\r\n]/g, '');
  if (/^[ -~]*$/.test(clean)) return `attachment; filename="${clean}"`;
  return `attachment; filename="${clean.replace(/[^ -~]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}
