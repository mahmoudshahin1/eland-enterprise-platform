import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { PageNotFoundNotice } from './PageNotFoundNotice';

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
