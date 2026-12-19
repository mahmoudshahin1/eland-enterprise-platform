// Bundle the real app entry (src/main.tsx -> App) into an IIFE for the jsdom harness.
// Usage: node build.mjs [srcRoot] [outDir]   (defaults: E2E_APP_ROOT and E2E_BUILD, see e2eEnv.mjs)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, BUILD } from './e2eEnv.mjs';

const require = createRequire(import.meta.url);
const SRC = path.resolve(process.argv[2] || APP_ROOT);
const OUT = path.resolve(process.argv[3] || BUILD);
const esbuild = require(path.join(SRC, 'node_modules/esbuild'));

// Vite's resolution order, and exact-case lookup (esbuild's own lookup confuses
// InquiryHeaderNav.tsx with inquiryHeaderNav.ts on this file system).
const EXTS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
const dirCache = new Map();
function listDir(dir) {
  if (!dirCache.has(dir)) {
    try { dirCache.set(dir, new Set(fs.readdirSync(dir))); } catch { dirCache.set(dir, new Set()); }
  }
  return dirCache.get(dir);
}
function exactFile(p) {
  return listDir(path.dirname(p)).has(path.basename(p)) && fs.statSync(p).isFile();
}
function resolveExact(base) {
  if (exactFile(base)) return base;
  for (const ext of EXTS) if (exactFile(base + ext)) return base + ext;
  if (listDir(path.dirname(base)).has(path.basename(base))) {
    for (const ext of EXTS) {
      const idx = path.join(base, 'index' + ext);
      if (exactFile(idx)) return idx;
    }
  }
  return null;
}

const exactCase = {
  name: 'exact-case',
  setup(build) {
    build.onResolve({ filter: /^(\.{1,2}\/|@\/)/ }, (args) => {
      const spec = args.path.startsWith('@/') ? path.join(SRC, args.path.slice(2)) : path.resolve(args.resolveDir, args.path);
      const clean = spec.split('?')[0];
      const hit = resolveExact(clean);
      return hit ? { path: hit } : undefined;
    });
  },
};

// Node built-ins imported by client code: Vite (dev) serves them as "__vite-browser-external", a module whose
// every property access throws. Mirror that, so a server module pulled into the client fails here as it would
// in the browser. E2E_NODE_BUILTINS=lenient instead gives harmless stand-ins (only to test the rest of the UI
// while such an app bug is open; opt-in only: the harness refuses a lenient bundle unless the run sets the same flag,
// and appBoot reports it).
const LENIENT = process.env.E2E_NODE_BUILTINS === 'lenient';
const nodeBuiltins = {
  name: 'vite-browser-external',
  setup(build) {
    build.onResolve({ filter: /^node:/ }, (args) => ({ path: args.path, namespace: 'browser-external', pluginData: args.importer }));
    build.onLoad({ filter: /.*/, namespace: 'browser-external' }, (args) => {
      if (LENIENT) {
        console.warn(`[build] LENIENT stand-in for ${args.path} (imported by ${args.pluginData})`);
        return { loader: 'js', contents: `globalThis.__E2E_LENIENT_NODE_BUILTINS__ = true;
class AsyncLocalStorage { getStore() { return undefined; } run(_s, fn, ...a) { return fn(...a); } enterWith() {} disable() {} }
module.exports = { AsyncLocalStorage };` };
      }
      return { loader: 'js', contents: `module.exports = new Proxy({}, { get(_, key) { if (key === '__esModule' || typeof key === 'symbol') return undefined;
  throw new Error('Module "${args.path}" has been externalized for browser compatibility. Cannot access "${args.path}.' + String(key) + '" in client code.'); } });` };
    });
  },
};

fs.mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
await esbuild.build({
  absWorkingDir: SRC,
  entryPoints: [path.join(SRC, 'src/main.tsx')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  outfile: path.join(OUT, 'app.js'),
  sourcemap: true,
  jsx: 'automatic',
  resolveExtensions: EXTS,
  loader: {
    '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.jpeg': 'dataurl',
    '.gif': 'dataurl', '.webp': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl',
  },
  alias: { '@': SRC },
  define: {
    'process.env.NODE_ENV': '"development"',
    'import.meta.env': '{"PROD":false,"DEV":true,"MODE":"development","BASE_URL":"/"}',
  },
  logLevel: 'warning',
  logLimit: 5,
  logOverride: { 'different-path-case': 'silent', 'empty-import-meta': 'silent' },
  plugins: [exactCase, nodeBuiltins],
});
console.log(`built ${path.join(OUT, 'app.js')} (${(fs.statSync(path.join(OUT, 'app.js')).size / 1e6).toFixed(1)} MB) in ${Date.now() - t0} ms`);
