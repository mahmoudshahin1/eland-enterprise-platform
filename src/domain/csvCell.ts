/**
 * Text for one cell of a CSV file. A spreadsheet runs a cell that starts with = + - or @ as a formula, so a project name or a note typed by somebody
 * else could run on the computer of whoever opens the file. Such a text gets a quote mark in front, which the spreadsheet shows as plain text.
 * A text that starts with + or - and can call nothing stays as it is: a number, a phone, "-25 mm". The caller still puts the CSV's own quotes around it.
 */
export function csvSafeText(value: unknown): string {
  const text = value == null ? '' : String(value);
  if (typeof value === 'number' || text.length < 2 || !/^[=+\-@\t\r]/.test(text)) return text;
  // What a formula needs to do harm: a function with its bracket, another program (|), another file (!), or a second formula in it.
  const calls = /[|!=@[\]"'\t\r\n]|[A-Za-z_]\s*\(/;
  return /^[+-]/.test(text) && !calls.test(text.slice(1)) ? text : `'${text}`;
}
