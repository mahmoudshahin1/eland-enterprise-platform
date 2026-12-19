/**
 * Test support: renders a component into a jsdom window and presses its real buttons. jsdom is not a project
 * dependency; it is loaded from E2E_TOOLS, by default
 * <repo>/.e2e-work/tools/node_modules (src/testSupport/jsdomTools.ts), and the tests skip when it is absent.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { JSDOM_MISSING, jsdomToolsDir } from '../../testSupport/jsdomTools';

const require = createRequire(import.meta.url);

type JsdomModule = { JSDOM: new (html: string, opts: Record<string, unknown>) => { window: Window & typeof globalThis } };

function loadJsdom(): JsdomModule | null {
  try {
    return require(path.join(jsdomToolsDir(), 'jsdom')) as JsdomModule;
  } catch {
    return null;
  }
}

export const jsdom = loadJsdom();
/** Pass as `{ skip }` to describe(): the reason when jsdom is not installed. */
export const skip = jsdom ? false : JSDOM_MISSING;

export interface FetchCall {
  method: string;
  url: string;
  body: unknown;
}

export type FetchRoute = (call: FetchCall) => { status?: number; body: unknown } | undefined;

const GLOBALS = ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'File', 'FileReader', 'Blob', 'localStorage', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'navigator'] as const;

/** Installs a jsdom window as the globals React needs, and a fetch that answers from `route`. */
export function installDom(route: FetchRoute): { calls: FetchCall[]; restore: () => void } {
  if (!jsdom) throw new Error('jsdom is not available');
  const dom = new jsdom.JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of [...GLOBALS, 'fetch', 'IS_REACT_ACT_ENVIRONMENT']) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  const win = dom.window as unknown as Record<string, unknown>;
  for (const key of GLOBALS) Object.defineProperty(globalThis, key, { value: win[key], configurable: true, writable: true });
  const calls: FetchCall[] = [];
  const fetchMock = async (input: string, init: { method?: string; body?: unknown } = {}) => {
    const call: FetchCall = { method: init.method || 'GET', url: String(input), body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body ?? null };
    calls.push(call);
    const answer = route(call) ?? { status: 404, body: { error: `No mock for ${call.method} ${call.url}` } };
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

/** Mounts the element and returns helpers that find and press elements, waiting for the app to settle. */
export async function mount(element: React.ReactElement) {
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await act(async () => new Promise((r) => setTimeout(r, 5)));
  };
  await act(async () => root.render(element));
  await settle();

  const all = (selector: string) => Array.from(host.querySelectorAll<HTMLElement>(selector));
  const byTestId = (id: string) => {
    const el = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    if (!el) throw new Error(`No element with data-testid="${id}"`);
    return el;
  };
  const button = (text: string | RegExp) => {
    const el = all('button').find((b) => (typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent || '')));
    if (!el) throw new Error(`No button "${String(text)}". Buttons: ${all('button').map((b) => b.textContent?.trim()).join(' | ')}`);
    return el as HTMLButtonElement;
  };
  const click = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  /** Types into an input the way React sees it (the native value setter, then an input event). */
  const type = async (el: HTMLElement, value: string) => {
    const proto = Object.getPrototypeOf(el) as object;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    await act(async () => {
      setter?.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle();
  };
  const upload = async (input: HTMLElement, files: Array<{ name: string; content: string | Uint8Array }>) => {
    const list = files.map((f) => new File([f.content as BlobPart], f.name));
    Object.defineProperty(input, 'files', { value: list, configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    await settle();
  };
  /** Waits (up to two seconds) until the check passes, e.g. after a debounced load. */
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
  return { host, all, byTestId, button, click, type, upload, settle, waitFor, text: () => host.textContent || '', unmount };
}
