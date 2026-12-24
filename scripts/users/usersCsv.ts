/**
 * CSV parsing for scripts/users/createUsers.ts (npm run users:create). Pure: no database, no file access.
 * A row's password must not be the example placeholder nor a value the production administrator would refuse, because
 * the script creates real accounts and overwrites the password of an existing one.
 */
import { isWeakProductionAdminPassword } from '../../src/server/seedPasswordPolicy';

export type CsvRow = {
  email: string;
  name: string;
  role: string;
  customerCode: string;
  password: string;
};

export function parseCsv(text: string): CsvRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  if (lines.length === 0) throw new Error('CSV is empty');
  const header = lines[0].toLowerCase().split(',').map((h) => h.trim());
  const required = ['email', 'name', 'role', 'customercode', 'password'];
  for (const col of required) {
    if (!header.includes(col)) throw new Error(`CSV missing column: ${col}`);
  }
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const rows: CsvRow[] = [];
  for (const line of lines.slice(1)) {
    const parts = splitCsvLine(line);
    const email = (parts[idx.email] || '').trim().toLowerCase();
    const name = (parts[idx.name] || '').trim();
    const role = (parts[idx.role] || '').trim();
    const customerCode = (parts[idx.customercode] || '').trim();
    const password = (parts[idx.password] || '').trim();
    if (!email || !name || !role || !password) {
      throw new Error(`Invalid row (email/name/role/password required): ${email || '(missing email)'}`);
    }
    // These are real accounts and an existing account's password is overwritten: refuse the example placeholder and
    // every shape the production administrator refuses (seedPasswordPolicy isWeakProductionAdminPassword).
    if (/^<.*>$/.test(password) || isWeakProductionAdminPassword(password)) {
      throw new Error(`Invalid row (set a real password, not the example placeholder or a retired default): ${email}`);
    }
    rows.push({ email, name, role, customerCode, password });
  }
  return rows;
}

/** Minimal CSV splitter that respects double-quoted fields. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}
