/**
 * Test support for the WP-F dashboards: renders a screen into a jsdom window, signed in through the real
 * AuthProvider (the session comes from a mocked /api/auth/me), inside a router whose current address the
 * test can read, and presses its real buttons. jsdom is not a project dependency: it is loaded from
 * E2E_TOOLS, by default <repo>/.e2e-work/tools/node_modules (src/testSupport/jsdomTools.ts), and the tests skip
 * when it is absent.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { JSDOM_MISSING, jsdomToolsDir } from '../../testSupport/jsdomTools';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const require = createRequire(import.meta.url);

type JsdomModule = { JSDOM: new (html: string, opts: Record<string, unknown>) => { window: Window & typeof globalThis } };

function loadJsdom(): JsdomModule | null {
  try {
    return require(path.join(jsdomToolsDir(), 'jsdom')) as JsdomModule;
  } catch {
    return null;
  }
}

const jsdom = loadJsdom();
/** Pass as `{ skip }` to describe(): the reason when jsdom is not installed. */
export const skip = jsdom ? false : JSDOM_MISSING;

export interface FetchCall {
  method: string;
  url: string;
  body: unknown;
}

export type FetchRoute = (call: FetchCall) => { status?: number; body: unknown; /** Answer after this many milliseconds (a request still running while the test looks at the screen). */ delayMs?: number } | undefined;

export interface TestUser {
  id: string;
  fullName: string;
  roles: string[];
  permissions: Record<string, boolean>;
  /** Default internal; 'customer' signs in a customer portal user. */
  userType?: 'internal' | 'customer';
}

const GLOBALS = [
  'window',
  'document',
  'HTMLElement',
  'HTMLInputElement',
  'Node',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
  'localStorage',
  'sessionStorage',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'navigator',
  'StorageEvent',
] as const;

/** Installs a jsdom window as the globals React needs, a signed-in session, and a fetch that answers from `route`. */
export function installDom(user: TestUser, route: FetchRoute): { calls: FetchCall[]; restore: () => void } {
  if (!jsdom) throw new Error('jsdom is not available');
  const dom = new jsdom.JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of [...GLOBALS, 'fetch', 'IS_REACT_ACT_ENVIRONMENT']) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  const win = dom.window as unknown as Record<string, unknown>;
  for (const key of GLOBALS) Object.defineProperty(globalThis, key, { value: win[key], configurable: true, writable: true });
  dom.window.localStorage.setItem('jwt_access_token', 'tok');
  const calls: FetchCall[] = [];
  const fetchMock = async (input: string, init: { method?: string; body?: unknown } = {}) => {
    const call: FetchCall = { method: init.method || 'GET', url: String(input), body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body ?? null };
    calls.push(call);
    let answer: { status?: number; body: unknown; delayMs?: number } | undefined;
    if (call.url === '/api/auth/me') answer = { body: { user: { ...user, userType: user.userType ?? 'internal', email: `${user.id}@test.local`, isActive: true }, claims: {} } };
    else if (call.url === '/api/auth/roles') answer = { body: { roles: [] } };
    else answer = route(call);
    answer ??= { status: 404, body: { error: `No mock for ${call.method} ${call.url}` } };
    if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer!.delayMs));
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  Object.defineProperty(globalThis, 'fetch', { value: fetchMock, configurable: true, writable: true });
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return {
    calls,
    restore: () => {
      for (const [key, desc] of saved) {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else delete g[key];
      }
      dom.window.close();
    },
  };
}

/**
 * Mounts the screen at `url`, signed in, and returns helpers that find and press elements. `url` may also be a
 * location with router state ({ pathname, search, state }), as navigate(path, { state }) opens a screen.
 */
export async function mount(element: React.ReactElement, url: string | { pathname: string; search?: string; state?: unknown }) {
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { AuthProvider } = await import('../../context/AuthContext');
  const where = { path: '', search: '' };
  const Probe: React.FC = () => {
    const loc = useLocation();
    where.path = loc.pathname;
    where.search = loc.search;
    return null;
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((r) => setTimeout(r, 5)));
  };
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[url]}>
        <AuthProvider>
          <Routes>
            <Route
              path="*"
              element={
                <>
                  {element}
                  <Probe />
                </>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    )
  );
  await settle();

  const all = (selector: string) => Array.from(host.querySelectorAll<HTMLElement>(selector));
  const byTestId = (id: string) => {
    const el = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    if (!el) throw new Error(`No element with data-testid="${id}"`);
    return el;
  };
  const button = (text: string | RegExp, within: HTMLElement = host) => {
    const list = Array.from(within.querySelectorAll<HTMLButtonElement>('button'));
    const el = list.find((b) => (typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent || '') || text.test(b.getAttribute('aria-label') || '')));
    if (!el) throw new Error(`No button "${String(text)}". Buttons: ${list.map((b) => b.textContent?.trim()).join(' | ')}`);
    return el;
  };
  /** The value button of the stat card whose label is `label` (the card itself opens its list). */
  const card = (label: string) => {
    const h = all('h3').find((x) => x.textContent?.trim() === label);
    const panel = h?.closest('.eq-panel');
    const el = panel?.querySelector<HTMLButtonElement>('button');
    if (!el) throw new Error(`No clickable card "${label}". Cards: ${all('h3').map((x) => x.textContent?.trim()).join(' | ')}`);
    return el;
  };
  const click = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  /** Picks `value` in a select (or types it into an input) the way a user's change does. */
  const change = async (el: HTMLSelectElement | HTMLInputElement, value: string) => {
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
  };
  const waitFor = async (check: () => boolean, what = 'the page to update') => {
    for (let i = 0; i < 80; i += 1) {
      if (check()) return;
      await act(async () => new Promise((r) => setTimeout(r, 25)));
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  const unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  return { host, all, byTestId, button, card, click, change, waitFor, where, text: () => host.textContent || '', unmount };
}
