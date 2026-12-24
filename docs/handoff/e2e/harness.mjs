// jsdom harness: loads the REAL bundled app (src/main.tsx -> App) into a JSDOM window
// that talks to the local server (E2E_BASE, default 127.0.0.1:3847), and drives it like a user.
// jsdom is loaded from <E2E_WORK>/tools/node_modules (git-ignored), or the node_modules folder E2E_TOOLS names (optional;
// see e2eEnv.mjs and README.md).
import { createRequire, SourceMap } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { BASE, BUILD, LOG_DIR, TOOLS } from './e2eEnv.mjs';
import { PERSONA_PASSWORD_ENV, firstUsablePassword } from '../../../src/server/personaPasswordRules.mjs';
import { chooseNewDesign } from './steps/newDesignChoice.mjs';

const require = createRequire(import.meta.url);
function loadJsdom() {
  try {
    return require(path.join(TOOLS, 'jsdom'));
  } catch {
    throw new Error(`jsdom was not found in ${TOOLS}. Install it there (npm i --prefix ${path.dirname(TOOLS)} jsdom@31.3.0), or set E2E_TOOLS to the node_modules folder that holds it.`);
  }
}
const { JSDOM, VirtualConsole, CookieJar } = loadJsdom();

export { BASE };
fs.mkdirSync(LOG_DIR, { recursive: true });

// The run uses the normal bundle (node built-ins as Vite's throwing browser externals). A bundle built with
// E2E_NODE_BUILTINS=lenient is refused unless the same flag is set for this run, so a stale workaround bundle
// can never be used by accident.
export const LENIENT_MARKER = '__E2E_LENIENT_NODE_BUILTINS__'; // set by build.mjs's lenient stand-in
export function bundleIsLenient(dir = BUILD) {
  const f = path.join(dir, 'app.js');
  return fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes(LENIENT_MARKER);
}
// E2E_VITE_DIST=<dir>: load the real Vite production build (<dir>/index.html and its ES-module chunks) instead
// of the harness bundle. Needs node --experimental-vm-modules.
const VITE_DIST = process.env.E2E_VITE_DIST ? path.resolve(process.env.E2E_VITE_DIST) : '';

let compiled = null;
let sourceMap = null;
function appScript() {
  if (!compiled) {
    const file = path.join(BUILD, 'app.js');
    const code = fs.readFileSync(file, 'utf8');
    if (code.includes(LENIENT_MARKER) && process.env.E2E_NODE_BUILTINS !== 'lenient') {
      throw new Error(`${file} was built with E2E_NODE_BUILTINS=lenient; rebuild with node build.mjs (or set E2E_NODE_BUILTINS=lenient for this run on purpose)`);
    }
    compiled = new vm.Script(code, { filename: file });
    const mapFile = file + '.map';
    if (fs.existsSync(mapFile)) sourceMap = new SourceMap(JSON.parse(fs.readFileSync(mapFile, 'utf8')));
  }
  return compiled;
}

/** Map bundle line:col positions in a stack to source files. */
export function mapStack(stack) {
  if (!stack || !sourceMap) return stack;
  return String(stack).replace(/app\.js:(\d+):(\d+)/g, (m, l, c) => {
    try {
      const e = sourceMap.findEntry(Number(l) - 1, Number(c) - 1);
      if (e && e.originalSource) return `${e.originalSource.replace(/^.*?(?=src\/)/, '')}:${e.originalLine + 1}`;
    } catch {}
    return m;
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run one of the Vite build's ES-module chunks (and its imports, static and dynamic) inside the session's window. */
async function loadViteModule(session, src) {
  if (!vm.SourceTextModule) throw new Error('E2E_VITE_DIST needs node --experimental-vm-modules');
  const context = session.dom.getInternalVMContext();
  const cache = (session.viteModules ??= new Map());
  const evaluating = (session.viteEvaluating ??= new Map());
  const toUrl = (spec, parent) => new URL(spec, parent || BASE + '/').href;
  const moduleFor = (url) => {
    if (cache.has(url)) return cache.get(url);
    const file = path.join(VITE_DIST, decodeURIComponent(new URL(url).pathname));
    if (!file.startsWith(VITE_DIST + path.sep) || !fs.existsSync(file)) throw new Error(`module not in the Vite build: ${url}`);
    session.log('[vite-module]', url.replace(BASE, ''));
    const m = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {
      identifier: url,
      context,
      initializeImportMeta(meta) { meta.url = url; },
      importModuleDynamically: (spec, ref) => ready(toUrl(spec, ref.identifier)),
    });
    cache.set(url, m);
    return m;
  };
  const ready = async (url) => {
    const m = moduleFor(url);
    if (m.status === 'unlinked') await m.link((spec, ref) => moduleFor(toUrl(spec, ref.identifier)));
    if (!evaluating.has(m) && m.status !== 'evaluated' && m.status !== 'evaluating') evaluating.set(m, m.evaluate());
    await evaluating.get(m);
    if (m.status === 'errored') throw m.error;
    return m;
  };
  await ready(toUrl(src));
}

export class Session {
  constructor(name) {
    this.name = name;
    this.errors = [];
    this.requests = [];
    this.dialogs = [];
    this.logFile = path.join(LOG_DIR, `${name}.log`);
    fs.writeFileSync(this.logFile, '');
  }

  log(...parts) {
    fs.appendFileSync(this.logFile, parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ') + '\n');
  }

  async open(urlPath = '/login') {
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e) => {
      const msg = String(e && (e.message || e));
      if (/Not implemented: (HTMLCanvasElement|window\.scrollTo|navigation)/.test(msg)) return;
      if (/Could not parse CSS stylesheet/.test(msg)) return;
      const detail = e && e.detail ? mapStack(e.detail.stack || String(e.detail)) : mapStack(e && e.stack);
      this.errors.push({ kind: 'jsdomError', msg, detail });
      this.log('[jsdomError]', msg, detail || '');
    });
    vc.on('error', (...a) => {
      const msg = a.map((x) => (x && x.stack ? mapStack(x.stack) : String(x))).join(' ');
      this.log('[console.error]', msg);
      if (/Warning:|act\(|validateDOMNesting|unique "key"|controlled|defaultProps/i.test(msg)) return;
      this.errors.push({ kind: 'console.error', msg: msg.slice(0, 2000) });
    });
    vc.on('warn', (...a) => this.log('[console.warn]', a.map(String).join(' ').slice(0, 500)));
    vc.on('log', (...a) => this.log('[console.log]', a.map(String).join(' ').slice(0, 500)));

    this.cookieJar = new CookieJar();
    let html = `<!doctype html><html lang="en" dir="ltr"><head><meta charset="UTF-8"><title>Energya</title></head><body><div id="root"></div></body></html>`;
    let viteEntries = null;
    if (VITE_DIST) {
      // Vite's own index.html; its module <script> tags are run below as real ES modules.
      const raw = fs.readFileSync(path.join(VITE_DIST, 'index.html'), 'utf8');
      viteEntries = [...raw.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
      html = raw.replace(/<script[^>]*type="module"[^>]*><\/script>/g, '');
      if (!viteEntries.length) throw new Error(`no module entry in ${VITE_DIST}/index.html`);
    }
    const self = this;
    this.dom = new JSDOM(html, {
      url: BASE + urlPath,
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      virtualConsole: vc,
      cookieJar: this.cookieJar,
      beforeParse(window) {
        installPolyfills(window, self);
      },
    });
    this.window = this.dom.window;
    this.document = this.window.document;
    if (viteEntries) {
      for (const src of viteEntries) await loadViteModule(this, src);
    } else {
      appScript().runInContext(this.dom.getInternalVMContext());
    }
    await this.settle();
    return this;
  }

  close() {
    try { this.window.close(); } catch {}
  }

  // ---------- DOM reading ----------
  text(root) {
    const el = root || this.document.body;
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }
  /** Visible-ish text: textContent of body, whitespace-collapsed. */
  has(text, root) {
    const t = this.text(root);
    return text instanceof RegExp ? text.test(t) : t.includes(text);
  }

  async settle(ms = 50) {
    await sleep(ms);
  }

  async waitFor(fn, { timeout = 15000, interval = 50, what = 'condition' } = {}) {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeout) {
      try {
        last = fn();
        if (last) return last;
      } catch (e) {
        last = e;
      }
      await sleep(interval);
    }
    const err = new Error(`[${this.name}] timeout waiting for ${what} at ${this.window.location.pathname}`);
    err.screen = this.text().slice(0, 1500);
    throw err;
  }

  waitForText(text, opts = {}) {
    return this.waitFor(() => this.has(text, opts.root), { ...opts, what: `text ${text}` });
  }
  waitForNoText(text, opts = {}) {
    return this.waitFor(() => !this.has(text, opts.root), { ...opts, what: `text gone ${text}` });
  }

  all(selector, root) {
    return Array.from((root || this.document).querySelectorAll(selector));
  }

  /** Find a clickable element (button, link, role=button/tab) by its text or aria-label. */
  findClickable(label, { root, exact = false, within } = {}) {
    const scope = root || this.document;
    const cands = this.all('button, a, [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, label', scope);
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const match = (el) => {
      const t = norm(el.textContent);
      const a = norm(el.getAttribute('aria-label'));
      const ti = norm(el.getAttribute('title'));
      if (label instanceof RegExp) return label.test(t) || label.test(a) || label.test(ti);
      if (exact) return t === label || a === label || ti === label;
      return t === label || a === label || ti === label || t.includes(label);
    };
    let found = cands.filter(match);
    if (within) found = found.filter((el) => el.closest(within));
    // Prefer exact text matches, then shortest text.
    const rank = (el) => (el.tagName === 'LABEL' ? 2 : el.tagName === 'BUTTON' ? 0 : 1);
    found.sort((x, y) => {
      const ex = norm(x.textContent) === label ? 0 : 1;
      const ey = norm(y.textContent) === label ? 0 : 1;
      return ex - ey || rank(x) - rank(y) || norm(x.textContent).length - norm(y.textContent).length;
    });
    return found[0] || null;
  }

  async waitClickable(label, opts = {}) {
    return this.waitFor(() => {
      const el = this.findClickable(label, opts);
      if (el && opts.enabled !== false && (el.disabled || el.getAttribute('aria-disabled') === 'true')) return null;
      return el;
    }, { timeout: opts.timeout || 15000, what: `clickable ${label}` });
  }

  // ---------- user actions ----------
  async click(target, opts = {}) {
    const el = typeof target === 'string' || target instanceof RegExp ? await this.waitClickable(target, opts) : target;
    if (!el) throw new Error(`[${this.name}] nothing to click: ${target}`);
    const w = this.window;
    const P = w.PointerEvent || w.MouseEvent;
    const init = { bubbles: true, cancelable: true, view: w, button: 0 };
    el.dispatchEvent(new P('pointerdown', init));
    el.dispatchEvent(new w.MouseEvent('mousedown', init));
    if (typeof el.focus === 'function') el.focus();
    el.dispatchEvent(new P('pointerup', init));
    el.dispatchEvent(new w.MouseEvent('mouseup', init));
    el.dispatchEvent(new w.MouseEvent('click', init));
    this.log('[click]', typeof target === 'string' ? target : describe(el));
    await this.settle(opts.settle ?? 120);
    return el;
  }

  /** Type into a React-controlled input/textarea: native value setter + input event. */
  async type(el, value, { settle = 60 } = {}) {
    if (typeof el === 'string') el = await this.waitFor(() => this.input(el), { what: `input ${el}` });
    const w = this.window;
    el.focus?.();
    const proto = el.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
    this.log('[type]', describe(el), el.type === 'password' ? '"***"' : JSON.stringify(String(value)).slice(0, 80));
    await this.settle(settle);
    return el;
  }

  async select(el, valueOrText) {
    if (typeof el === 'string') el = await this.waitFor(() => this.input(el, 'select'), { what: `select ${el}` });
    const w = this.window;
    const opt = Array.from(el.options).find((o) => o.value === valueOrText || o.textContent.trim() === valueOrText)
      || Array.from(el.options).find((o) => o.textContent.includes(valueOrText));
    if (!opt) throw new Error(`[${this.name}] option ${valueOrText} not in select ${describe(el)}: ${Array.from(el.options).map((o) => o.textContent.trim()).join(' | ')}`);
    const setter = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value').set;
    setter.call(el, opt.value);
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
    this.log('[select]', describe(el), opt.textContent.trim());
    await this.settle(80);
    return el;
  }

  async check(el, on = true) {
    if (el.checked !== on) await this.click(el);
  }

  /** Locate an input/select/textarea by label text, placeholder, aria-label or name. */
  input(label, tag = 'input, textarea, select', root) {
    const scope = root || this.document;
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const want = label instanceof RegExp ? null : norm(label);
    const test = (s) => (label instanceof RegExp ? label.test(s || '') : norm(s).includes(want));
    const fields = this.all(tag, scope).filter((e) => e.type !== 'hidden');
    for (const f of fields) {
      if (test(f.getAttribute('aria-label')) || test(f.getAttribute('placeholder')) || test(f.getAttribute('name'))) return f;
    }
    for (const l of this.all('label', scope)) {
      if (!test(l.textContent)) continue;
      const forId = l.getAttribute('for');
      if (forId) {
        const f = this.document.getElementById(forId);
        if (f && f.matches(tag)) return f;
      }
      const inner = l.querySelector(tag);
      if (inner) return inner;
      // Label followed by a field in the same wrapper.
      const wrap = l.parentElement;
      const sib = wrap && wrap.querySelector(tag);
      if (sib) return sib;
    }
    return null;
  }

  async upload(inputEl, fileName, content, mime = 'application/pdf') {
    const w = this.window;
    const file = new w.File([content], fileName, { type: mime });
    const dt = { files: [file], length: 1, item: (i) => [file][i] };
    Object.defineProperty(inputEl, 'files', { configurable: true, get: () => {
      const list = [file];
      list.item = (i) => list[i];
      return list;
    } });
    inputEl.dispatchEvent(new w.Event('change', { bubbles: true }));
    inputEl.dispatchEvent(new w.Event('input', { bubbles: true }));
    this.log('[upload]', fileName);
    await this.settle(150);
    return dt;
  }

  /** Several files chosen together in one file input: [{ name, content, mime }]. */
  async uploadMany(inputEl, files) {
    const w = this.window;
    const list = files.map((f) => new w.File([f.content], f.name, { type: f.mime || 'application/pdf' }));
    list.item = (i) => list[i];
    Object.defineProperty(inputEl, 'files', { configurable: true, get: () => list });
    inputEl.dispatchEvent(new w.Event('change', { bubbles: true }));
    this.log('[upload]', files.map((f) => f.name).join(', '));
    await this.settle(150);
  }

  /** Navigate inside the SPA (like clicking a link / using the back button). */
  async go(urlPath) {
    this.window.history.pushState({}, '', urlPath);
    this.window.dispatchEvent(new this.window.PopStateEvent('popstate', { state: {} }));
    await this.settle(200);
  }

  path() {
    return this.window.location.pathname + this.window.location.search;
  }

  takeErrors() {
    const e = this.errors;
    this.errors = [];
    return e;
  }

  /** Rows of the first table that contains the given text. */
  tableRows(containing) {
    const tables = this.all('table').filter((t) => !containing || this.has(containing, t));
    if (!tables.length) return [];
    return this.all('tbody tr', tables[0]).map((tr) => this.all('td', tr).map((td) => this.text(td)));
  }

  /** Open the bell and return the notification items' texts. */
  async openNotifications() {
    const bell = await this.waitFor(() => this.all('button[aria-label^="Notifications"]')[0], { what: 'bell' });
    if (!this.document.querySelector('[role="dialog"][aria-label="Notification center"]')) await this.click(bell, { settle: 500 });
    const panel = await this.waitFor(() => this.document.querySelector('[role="dialog"][aria-label="Notification center"]'), { what: 'notification center' });
    await this.settle(400);
    return panel;
  }

  /** Click the newest notification whose text matches. */
  async clickNotification(match) {
    const panel = await this.openNotifications();
    const rows = this.all('[data-testid="notification-row"]', panel).filter((e) => (match instanceof RegExp ? match.test(this.text(e)) : this.text(e).includes(match)));
    const btn = rows[0] && rows[0].querySelector('[data-testid="notification-open"]');
    if (!btn) throw new Error(`[${this.name}] no notification matching ${match}: ${this.text(panel).slice(0, 600)}`);
    await this.click(btn, { settle: 800 });
    return btn;
  }

  // ---------- login through the real form ----------
  async login(username, password) {
    const doc = this.document;
    await this.waitFor(() => doc.getElementById('email') && doc.getElementById('password'), { what: 'login form', timeout: 30000 });
    await this.type(doc.getElementById('email'), username);
    await this.type(doc.getElementById('password'), password);
    const btn = this.all('form button[type="submit"]')[0] || this.findClickable(/sign in|log in|login/i);
    await this.click(btn, { settle: 400 });
    await this.waitFor(() => !/\/login/.test(this.window.location.pathname) || this.has(/invalid|incorrect|failed/i), { timeout: 30000, what: 'login done' });
    if (/\/login/.test(this.window.location.pathname)) throw new Error(`[${this.name}] login failed: ${this.text().slice(0, 300)}`);
    this.log('[login]', username, '->', this.path());
  }
}

function describe(el) {
  if (!el || !el.tagName) return String(el);
  const t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return `<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('aria-label') ? ` aria="${el.getAttribute('aria-label')}"` : ''}${el.getAttribute('placeholder') ? ` ph="${el.getAttribute('placeholder')}"` : ''}>${t}`;
}

// ---------- polyfills ----------
async function blobToBuffer(window, blob) {
  if (typeof blob.arrayBuffer === 'function') return Buffer.from(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new window.FileReader();
    r.onload = () => resolve(Buffer.from(r.result));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(blob);
  });
}

async function toNodeBody(window, body) {
  if (body == null) return undefined;
  if (typeof body === 'string') return body;
  if (body instanceof window.FormData) {
    const fd = new FormData();
    for (const [k, v] of body.entries()) {
      if (typeof v === 'string') fd.append(k, v);
      else fd.append(k, new File([await blobToBuffer(window, v)], v.name || 'blob', { type: v.type || 'application/octet-stream' }));
    }
    return fd;
  }
  if (body instanceof window.Blob) return await blobToBuffer(window, body);
  if (body instanceof window.URLSearchParams) return body.toString();
  if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) return body;
  return body;
}

function installPolyfills(window, session) {
  const jar = session.cookieJar;
  window.Headers = Headers;
  window.MessageChannel ??= MessageChannel;
  window.MessagePort ??= MessagePort;
  window.BroadcastChannel ??= BroadcastChannel;
  window.Request = Request;
  window.Response = Response;
  window.fetch = async (input, init = {}) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, window.location.href).href;
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    const cookie = jar.getCookieStringSync(url);
    if (cookie && !headers.has('cookie')) headers.set('cookie', cookie);
    const ctrl = new AbortController();
    if (init.signal) {
      if (init.signal.aborted) ctrl.abort();
      else init.signal.addEventListener('abort', () => ctrl.abort());
    }
    const body = await toNodeBody(window, init.body);
    if (body instanceof FormData) headers.delete('content-type');
    const t0 = Date.now();
    let res;
    try {
      res = await fetch(url, { method, headers, body, signal: ctrl.signal, redirect: 'follow' });
    } catch (e) {
      if (ctrl.signal.aborted) {
        const err = new window.DOMException('The operation was aborted.', 'AbortError');
        throw err;
      }
      session.log('[fetch-fail]', method, url, String(e));
      throw new window.TypeError('Failed to fetch');
    }
    for (const sc of res.headers.getSetCookie?.() || []) {
      try { jar.setCookieSync(sc, url); } catch {}
    }
    const entry = { method, url: url.replace(BASE, ''), status: res.status, ms: Date.now() - t0 };
    session.requests.push(entry);
    session.log('[fetch]', method, entry.url, res.status, `${entry.ms}ms`);
    if (res.status >= 500) session.errors.push({ kind: 'http5xx', msg: `${method} ${entry.url} -> ${res.status}` });
    // Return a Response whose blob() gives a jsdom Blob, so the app can use it with jsdom APIs.
    const buf = Buffer.from(await res.arrayBuffer());
    const out = new Response(res.status === 204 || res.status === 304 ? null : buf, { status: res.status, statusText: res.statusText, headers: res.headers });
    const origBlob = out.blob.bind(out);
    out.blob = async () => new window.Blob([buf], { type: res.headers.get('content-type') || '' });
    void origBlob;
    if (method !== 'GET' && res.status >= 400) {
      session.log('[fetch-body]', buf.toString('utf8').slice(0, 600));
    }
    return out;
  };
  window.AbortSignal.timeout ??= (ms) => { const c = new window.AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

  class RO { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = RO;
  class IO { constructor(cb) { this.cb = cb; } observe(el) { try { this.cb([{ isIntersecting: true, target: el, intersectionRatio: 1 }], this); } catch {} } unobserve() {} disconnect() {} takeRecords() { return []; } }
  window.IntersectionObserver = IO;
  window.matchMedia = (q) => ({ matches: /min-width:\s*(\d+)/.test(q) ? Number(/min-width:\s*(\d+)/.exec(q)[1]) <= 1440 : false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } });
  window.scrollTo = () => {};
  window.scrollBy = () => {};
  window.Element.prototype.scrollIntoView = function () {};
  window.Element.prototype.scrollTo = function () {};
  window.HTMLElement.prototype.scrollIntoView = function () {};
  if (!window.Element.prototype.getAnimations) window.Element.prototype.getAnimations = () => [];
  window.URL.createObjectURL = (b) => `blob:${BASE}/${Math.random().toString(36).slice(2)}`;
  window.URL.revokeObjectURL = () => {};
  window.structuredClone ??= (v) => structuredClone(v);
  window.TextEncoder ??= TextEncoder;
  window.TextDecoder ??= TextDecoder;
  if (!window.crypto?.randomUUID) {
    const c = window.crypto || {};
    c.randomUUID = () => crypto.randomUUID();
    c.getRandomValues ??= (a) => crypto.getRandomValues(a);
    try { Object.defineProperty(window, 'crypto', { value: c, configurable: true }); } catch {}
  }
  window.open = (url) => { session.log('[window.open]', url); session.opened = (session.opened || []).concat(url); return null; };
  window.alert = (m) => { session.dialogs.push({ type: 'alert', m: String(m) }); session.log('[alert]', m); };
  window.confirm = (m) => { session.dialogs.push({ type: 'confirm', m: String(m) }); session.log('[confirm]', m); return true; };
  window.prompt = (m, d) => { session.dialogs.push({ type: 'prompt', m: String(m) }); session.log('[prompt]', m); return session.nextPrompt ?? d ?? ''; };
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async () => {}, readText: async () => '' }, configurable: true });
  // Canvas / WebGL: a 2D stub; WebGL returns null so three.js reports "no WebGL" instead of crashing jsdom.
  window.HTMLCanvasElement.prototype.getContext = function (kind) {
    if (kind !== '2d') return null;
    const noop = () => {};
    return new Proxy({ canvas: this, measureText: (t) => ({ width: String(t).length * 6 }), getImageData: () => ({ data: new Uint8ClampedArray(4) }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }), createPattern: () => ({}) }, { get: (t, k) => (k in t ? t[k] : noop), set: () => true });
  };
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
  window.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new window.Blob([''], { type: 'image/png' })); };
  if (window.HTMLDialogElement) {
    window.HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
    window.HTMLDialogElement.prototype.show ??= function () { this.setAttribute('open', ''); };
    window.HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); this.dispatchEvent(new window.Event('close')); };
  }
  window.document.fonts = { ready: Promise.resolve(), addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() { return this.textContent; },
    set(v) { this.textContent = v; },
  });
  window.print = () => session.log('[print]');
  // Layout: jsdom has no layout; give elements a plausible size so virtualised tables render rows.
  const rect = { x: 0, y: 0, top: 0, left: 0, bottom: 40, right: 1200, width: 1200, height: 40, toJSON() { return this; } };
  window.Element.prototype.getBoundingClientRect = function () { return { ...rect }; };
  Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 40; } });
  Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return 1200; } });
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return 1200; } });
  Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 800; } });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
}

export function password() {
  const p = process.env.TEST_ACCOUNTS_PASSWORD;
  if (!p) throw new Error('TEST_ACCOUNTS_PASSWORD is not set (set it in the shell, or in the file E2E_PW_FILE names; see README.md)');
  return p;
}

/**
 * Password of the eland.cables development persona: DEMO_CUSTOMER_PASSWORD, else TEST_ACCOUNTS_PASSWORD, with the
 * same order and the same rule for unusable values (under 8 characters or trivial: the next variable is read) as the
 * app's development seed (src/server/personaPasswordRules.mjs). No password is kept in the repository.
 */
export function elandPassword() {
  const names = PERSONA_PASSWORD_ENV.customer;
  const value = firstUsablePassword(names, process.env);
  if (value) return value;
  throw new Error(`${names.join(' or ')} is not set to a usable value (set it in the shell; see README.md)`);
}

/**
 * Signs in as `username`. R13-11: the steps written before the pilot screens test the classic screens, so by default an
 * internal account chooses "Off" for the New design switch of its own profile right after signing in (design: 'classic');
 * a step for the pilot screens passes design: 'default' (follow the platform default, on) and one that must see the account
 * as it is passes 'as-is'. Accounts without the switch (a customer portal user) are left alone.
 */
export async function loginAs(username, startPath = '/login', { design = 'classic' } = {}) {
  const s = new Session(username);
  await s.open(startPath);
  await s.login(username, password());
  if (design === 'classic' || design === 'default') {
    // The choice is made on My profile; the session then goes back to the page the sign-in landed on.
    const landing = s.path();
    const chose = await chooseNewDesign(s, design === 'classic' ? 'off' : 'default', { timeout: 8000 }).then(() => true, () => false);
    if (chose && landing && !/^\/login/.test(landing) && landing !== s.path()) await s.go(landing);
  }
  return s;
}
