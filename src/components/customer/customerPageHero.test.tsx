import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { CUSTOMER_PAGE_HERO_IMAGE, CustomerPageHero } from './CustomerPageHero';

function renderHero(node: React.ReactElement) {
  return renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/customer'] }, node));
}

describe('CustomerPageHero', () => {
  it('renders the redesigned header card: breadcrumb, title, guidance, no photo strip', () => {
    const html = renderHero(
      React.createElement(CustomerPageHero, {
        title: 'Inquiry / Quotation',
        subtitle: 'Create new inquiries, track your quotations and request updates.',
        breadcrumbs: [{ label: 'Home', to: '/customer' }, { label: 'Inquiry / Quotation' }],
        actions: React.createElement('button', { type: 'button' }, 'New inquiry'),
      })
    );
    assert.match(html, /aria-label="Breadcrumb"/);
    assert.match(html, /Inquiry \/ Quotation/);
    assert.match(html, /Create new inquiries, track your quotations and request updates/);
    assert.match(html, /New inquiry/);
    assert.doesNotMatch(html, /uppercase/);
    assert.equal(html.includes(CUSTOMER_PAGE_HERO_IMAGE), false);
    assert.equal(html.includes('eland'), false);
    assert.equal(html.includes('companyLogo'), false);
  });

  it('omits the breadcrumb when none is given', () => {
    const html = renderHero(
      React.createElement(CustomerPageHero, {
        title: 'Welcome back, David!',
        subtitle: 'Manage your inquiries, quotations and orders.',
      })
    );
    assert.match(html, /Welcome back, David!/);
    assert.equal(html.includes('aria-label="Breadcrumb"'), false);
  });
});
