import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { PageNotFoundNotice } from './PageNotFoundNotice';
import { installDom, skip } from '../dashboard/domTestHarness';

const render = (entry: string | { pathname: string; state?: unknown }) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry as never]}>
      <PageNotFoundNotice />
    </MemoryRouter>
  );

describe('Page not found notice', () => {
  it('says the address was no page after the redirect to the overview', () => {
    const html = render({ pathname: '/internal', state: { pageNotFound: '/internal/quotations/new' } });
    assert.match(html, /role="status"/);
    assert.match(html, /That page doesn(&#x27;|')t exist/);
    assert.match(html, /\/internal\/quotations\/new/);
  });

  it('shows nothing on an ordinary visit', () => {
    assert.equal(render('/internal'), '');
    assert.equal(render({ pathname: '/internal', state: { other: 1 } }), '');
  });
});

describe('Page not found notice in the browser', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('shows once: the history entry is cleared (no repeat on reload or Back), the line stays until the next navigation', async () => {
    restore = installDom({ id: 'u1', fullName: 'User', roles: [], permissions: {} }, () => undefined).restore;
    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');
    const seen: { state: unknown; path: string } = { state: undefined, path: '' };
    let go: ((to: string) => void) | null = null;
    const Probe: React.FC = () => {
      const loc = useLocation();
      seen.state = loc.state;
      seen.path = loc.pathname;
      go = useNavigate();
      return null;
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const settle = async () => {
      for (let i = 0; i < 4; i += 1) await act(async () => new Promise((r) => setTimeout(r, 5)));
    };
    await act(async () =>
      root.render(
        <React.StrictMode>
          <MemoryRouter initialEntries={[{ pathname: '/internal', state: { pageNotFound: '/internal/nope' } }]}>
            <PageNotFoundNotice />
            <Probe />
          </MemoryRouter>
        </React.StrictMode>
      )
    );
    await settle();
    assert.match(host.textContent || '', /That page doesn't exist \(\/internal\/nope\)/);
    assert.equal(seen.state, null, 'the address is taken out of the history entry');
    assert.equal(seen.path, '/internal');

    await act(async () => go?.('/internal/costing'));
    await settle();
    assert.equal(host.textContent, '', 'gone after the next navigation');
    await act(async () => root.unmount());
    host.remove();
  });
});
