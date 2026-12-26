// Fails when a password, secret or credential is written in a file (S1 password cleanup guard).
// Prints file:line and the rule only, never the value.
//
//   npm run check:secrets                                   tracked files (git ls-files), without dist/
//   node scripts/checkNoHardcodedPasswords.mjs --include-dist   tracked files with dist/ (after `npm run build`)
//   node scripts/checkNoHardcodedPasswords.mjs --dir <folder>   every file under a folder (an unpacked ZIP), dist included;
//                                                               a .git folder or a *.patch / *.diff / *.bundle file is a
//                                                               finding too (history keeps removed values), and so is a
//                                                               node_modules folder or a .env / .env.* file other than
//                                                               *.example (real environment files)
//
// Exit 0 when nothing is found, 1 when something is (or on a usage error). The rules and the allow-list are below;
// scripts/checkNoHardcodedPasswords.test.ts covers both.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Values that stand for "fill this in" rather than a real credential. */
const PLACEHOLDER_VALUE = /^(?:<[^>]*>|\$|\{|…|\.\.\.|change-me|replace-with|your-|set-in-shell|Read-Host\b|read\s+-s)/i;
const BOOLEAN_OR_EMPTY = /^(?:|true|false|0|1|yes|no)$/i;
/** Password parts of a connection string that are obvious stand-ins (test fixtures for URL parsing). */
const PLACEHOLDER_DB_PASSWORDS = new Set(['p', 'pw', 'pass', 'x', 'xxx']);

const KEYWORD = /passw(?:or)?d|pwd|secret|credential|\bpass\s*[:=]/i;
const QUOTED = /(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g;

/** Three or more dot-separated letter/digit segments, none of them digits only. */
export function isDottedIdentifier(value) {
  if (!/^[A-Za-z0-9]+(?:\.[A-Za-z0-9]+){2,}$/.test(value)) return false;
  return value.split('.').every((segment) => !/^\d+$/.test(segment));
}

/** Two or more `,key:` pieces (object properties in minified code), starting or ending with `,` or `:`. */
export function isMinifiedCodeFragment(value) {
  const pieces = value.match(/(?:^|,)[A-Za-z_$][\w$]*:/g) ?? [];
  return pieces.length >= 2 && /^[,:]|[,:]$/.test(value);
}

/** Strong-password shape: 8+ characters, no spaces, upper and lower case, a digit and a symbol, no interpolation. */
export function looksLikeStrongPassword(value) {
  if (value.length < 8 || /\s/.test(value) || value.includes('${')) return false;
  if (PLACEHOLDER_VALUE.test(value)) return false;
  // Paths, file names, URLs and code references are not passwords.
  if (/[/\\]|:\/\/|^\.|\.[A-Za-z]{1,5}$|\(|\)|[<>{}]/.test(value)) return false;
  // Dotted identifiers (an issuer or namespace name such as Company.Product9.Authority: three or more segments, none
  // of them all digits) are not passwords. Two segments, or a segment of digits only, stay suspect.
  if (isDottedIdentifier(value)) return false;
  // Minified code between two string literals (e.g. `,readOnly:!0,value:x,className:`): two or more
  // `,key:` object-property pieces are code, not a password.
  if (isMinifiedCodeFragment(value)) return false;
  return /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value);
}

/** The rules: id, what it finds, and a line test. Each returns true on a hit. */
export const RULES = [
  {
    id: 'retired-default-shape',
    what: 'a value shaped like the retired defaults (Word@20YY!, any case)',
    test: (line) => /\b[A-Za-z][A-Za-z0-9]*@20\d{2}!/.test(line),
  },
  {
    id: 'pass-123',
    what: 'a PasswordNNN! style value',
    test: (line) => /\b[A-Za-z]*Pass(?:word)?\d{3}!/.test(line),
  },
  {
    id: 'hash-password-literal',
    what: 'a literal passed to hashPassword()',
    test: (line) => /hashPassword\(\s*(?:'[^']*'|"[^"]*"|`[^`$]*`)/.test(line),
  },
  {
    id: 'password-literal',
    what: 'a strong-password-shaped literal on a line about passwords or secrets',
    test: (line) => {
      if (!KEYWORD.test(line)) return false;
      // A package's checksum in package-lock.json is random letters: it can hold the word by chance.
      if (/^\s*"integrity": "sha\d+-[A-Za-z0-9+/=]+",?$/.test(line)) return false;
      for (const m of line.matchAll(QUOTED)) if (looksLikeStrongPassword(m[2])) return true;
      return false;
    },
  },
  {
    id: 'connection-string-credentials',
    what: 'a connection string with a user name and password',
    test: (line) => {
      for (const m of line.matchAll(/\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?):\/\/([^:/\s'"`@]+):([^@\s'"`]+)@/g)) {
        const [, user, password] = m;
        if (/[${}]/.test(user)) continue; // ${POSTGRES_USER:-name}:${POSTGRES_PASSWORD}: both from the environment
        if (PLACEHOLDER_VALUE.test(password) || PLACEHOLDER_DB_PASSWORDS.has(password)) continue;
        return true;
      }
      return false;
    },
  },
  {
    id: 'secret-env-assignment',
    what: 'a PASSWORD / SECRET / TOKEN / API_KEY variable set to a value',
    test: (line) => {
      const m = /^\s*(?:export\s+|\$env:|set\s+)?[A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|APIKEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*(.*)$/.exec(line);
      if (!m) return false;
      const value = m[1].trim().replace(/\s+#.*$/, '').replace(/^['"]|['"]$/g, '').trim();
      return !BOOLEAN_OR_EMPTY.test(value) && !PLACEHOLDER_VALUE.test(value);
    },
  },
  {
    id: 'bcrypt-hash',
    what: 'a full bcrypt hash (it may encode a known password)',
    test: (line) => /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/.test(line),
  },
  {
    id: 'key-format',
    what: 'a token in a well-known key format (cloud, chat, Git host, private key, JWT)',
    test: (line) =>
      /AKIA[0-9A-Z]{16}|\bsk-[A-Za-z0-9_-]{20,}|\bsk_live_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/.test(
        line
      ),
  },
];

/**
 * Intentional, non-secret matches. Each entry: the file, the rule, a short reason. Keep this list short; every entry
 * is reviewed (docs/handoff/HANDOVER_REPORT.md, "Password cleanup (S1)").
 */
export const ALLOW_LIST = [
  {
    file: 'scripts/migrateLocalToSupabaseAuth.test.ts',
    rule: 'key-format',
    reason: 'a made-up sk- value that the test feeds to the redaction function to prove it is removed',
  },
];

function isAllowed(file, ruleId, allowList) {
  return allowList.some((entry) => entry.file === file && entry.rule === ruleId);
}

/** Hits in one file's text: [{ file, line, rule }] (pure; never returns the matched value). */
export function scanText(file, text, allowList = ALLOW_LIST) {
  const hits = [];
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.length > 4000) continue; // minified bundles are checked line by line elsewhere; skip giant lines here
    for (const rule of RULES) {
      if (rule.test(line) && !isAllowed(file, rule.id, allowList)) hits.push({ file, line: i + 1, rule: rule.id });
    }
  }
  return hits;
}

/** Hits in a minified file: the same rules over ~400-character windows, reported as file:byte offset. */
export function scanMinified(file, text, allowList = ALLOW_LIST) {
  const hits = [];
  const seen = new Set();
  const step = 200;
  for (let start = 0; start < text.length; start += step) {
    const window = text.slice(start, start + 400);
    for (const rule of RULES) {
      if (rule.id === 'secret-env-assignment') continue; // line-anchored rule
      if (rule.test(window) && !isAllowed(file, rule.id, allowList)) {
        const key = `${rule.id}:${Math.floor(start / 400)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({ file, line: `@${start}`, rule: rule.id });
      }
    }
  }
  return hits;
}

const SKIP_EXTENSIONS = /\.(?:png|jpe?g|gif|webp|ico|pdf|xlsx?|docx?|pptx?|zip|rar|7z|gz|tgz|woff2?|ttf|eot|glb|gltf|bin|mp4|mp3|wasm)$/i;

/** In --dir mode, a Git folder or patch / bundle files: they carry history, including removed lines, so a ZIP with them cannot pass. */
const HISTORY_FILE = /\.(?:patch|diff|bundle)$/i;

/** In --dir mode, a real environment file: `.env` or `.env.<anything>`, except the `*.example` templates. */
export function isRealEnvFileName(name) {
  return (name === '.env' || name.startsWith('.env.')) && !/\.example$/i.test(name);
}

/**
 * Which files to scan: tracked files (git ls-files) or every file under a folder. In --dir mode `history` lists every
 * `.git` folder and every *.patch / *.diff / *.bundle file found, `nodeModules` every node_modules folder (not walked)
 * and `envFiles` every real environment file (still scanned); dirFindings reports all three as findings.
 * @param {{ root: string, dir?: string, includeDist?: boolean }} options
 */
export function listFiles({ root, dir, includeDist }) {
  if (dir) {
    const base = resolve(dir);
    const out = [];
    const history = [];
    const nodeModules = [];
    const envFiles = [];
    const walk = (folder) => {
      for (const name of readdirSync(folder)) {
        const full = join(folder, name);
        const rel = relative(base, full).split(sep).join('/');
        if (name === 'node_modules') {
          nodeModules.push(rel);
          continue;
        }
        if (name === '.git') {
          history.push(rel);
          continue;
        }
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else {
          if (HISTORY_FILE.test(name)) history.push(rel);
          if (isRealEnvFileName(name)) envFiles.push(rel);
          out.push(rel);
        }
      }
    };
    walk(base);
    return { base, files: out, history, nodeModules, envFiles };
  }
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
  return {
    base: root,
    files: includeDist ? tracked : tracked.filter((f) => !f.startsWith('dist/')),
    history: [],
    nodeModules: [],
    envFiles: [],
  };
}

/** The `history` paths of listFiles as findings: [{ file, line: '-', rule: 'git-history-or-patch' }]. */
export function historyFindings(history) {
  return history.map((file) => ({ file, line: '-', rule: 'git-history-or-patch' }));
}

/**
 * Every --dir packaging finding: history (rule git-history-or-patch), node_modules folders (rule node-modules-present:
 * a delivery ZIP carries no installed packages) and real environment files (rule env-file: a .env holds real secrets).
 * @param {{ history?: string[], nodeModules?: string[], envFiles?: string[] }} lists
 */
export function dirFindings({ history = [], nodeModules = [], envFiles = [] }) {
  return [
    ...historyFindings(history),
    ...nodeModules.map((file) => ({ file, line: '-', rule: 'node-modules-present' })),
    ...envFiles.map((file) => ({ file, line: '-', rule: 'env-file' })),
  ];
}

export function scanFiles(base, files) {
  const hits = [];
  for (const file of files) {
    if (SKIP_EXTENSIONS.test(file)) continue;
    let buf;
    try {
      buf = readFileSync(join(base, file));
    } catch {
      continue;
    }
    if (buf.includes(0)) continue; // binary
    const text = buf.toString('utf8');
    const minified = /\.(?:js|cjs|mjs|map)$/.test(file) && (file.startsWith('dist/') || file.includes('/dist/'));
    hits.push(...(minified ? scanMinified(file, text) : scanText(file, text)));
  }
  return hits;
}

function main(argv) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const dirIndex = argv.indexOf('--dir');
  const dir = dirIndex >= 0 ? argv[dirIndex + 1] : undefined;
  if (dirIndex >= 0 && !dir) {
    console.error('Usage: node scripts/checkNoHardcodedPasswords.mjs [--include-dist] [--dir <folder>]');
    return 1;
  }
  const listed = listFiles({ root, dir, includeDist: argv.includes('--include-dist') });
  const { base, files } = listed;
  const hits = [...dirFindings(listed), ...scanFiles(base, files)];
  for (const hit of hits) console.log(`${hit.file}:${hit.line}  ${hit.rule}`);
  console.log(
    hits.length
      ? `[check:secrets] ${hits.length} finding(s) in ${files.length} files. Values are not printed; open each file:line.`
      : `[check:secrets] No hard-coded password, secret or credential found in ${files.length} files.`
  );
  return hits.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
