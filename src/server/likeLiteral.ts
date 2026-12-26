/** A search that ignores letter case reads _ and % as "any letter": written this way they mean themselves, so a_b@… never finds axb@…. */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}
