import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CustomerCatalogProduct } from '../../domain/customerCableCatalog';
import type { CommercialQuotationListDto } from '../../services/commercialInquiryApiService';
import { CatalogFilterFields, EMPTY_FILTERS, moreFiltersSet } from './CatalogFilterFields';
import { CatalogResults } from './CatalogResults';
import { CustomerHomeOfferCard } from './CustomerHomeOfferCard';
import { caseTimeline } from './SupportCaseDetail';

const noop = () => undefined;
const now = new Date('2026-12-26T10:00:00Z');
const offer = (id: string, validUntil: string | null, over: Partial<CommercialQuotationListDto> = {}): CommercialQuotationListDto => ({
  id,
  quotationNumber: `QUO26-${id}`,
  inquiryId: `inq-${id}`,
  status: 'SUBMITTED',
  currency: 'USD',
  sellingPrice: 1000,
  issuedAt: '2026-12-20T10:00:00Z',
  isCurrent: true,
  validUntil,
  inquiry: { id: `inq-${id}`, inquiryNumber: `INQ26-${id}`, status: 'QUOTED' },
  ...over,
});

describe('customer portal in the approved look', () => {
  it('home shows the waiting offer that expires first and how many more wait', () => {
    const html = renderToStaticMarkup(
      <CustomerHomeOfferCard
        now={now}
        onOpen={noop}
        onViewAll={noop}
        quotations={[
          offer('00003', null),
          offer('00002', '2027-02-22T00:00:00Z'),
          offer('00001', '2027-01-10T00:00:00Z'),
          offer('00004', '2026-12-01T00:00:00Z'),
          offer('00005', '2027-01-01T00:00:00Z', { sellingPrice: null }),
        ]}
      />
    );
    assert.match(html, /Your offer QUO26-00001[^<]* is ready/);
    assert.match(html, /2 more offers wait/);
    assert.equal(renderToStaticMarkup(<CustomerHomeOfferCard now={now} onOpen={noop} onViewAll={noop} quotations={[]} />), '');
  });

  it('the catalogue says how many hidden filters are set', () => {
    const filters = { ...EMPTY_FILTERS, voltage: '12/20 kV', armour: 'SWA', weight: '900' };
    assert.equal(moreFiltersSet(filters), 2);
    const fields = (stacked: boolean, moreOpen: boolean) =>
      renderToStaticMarkup(
        <CatalogFilterFields filters={filters} onFilter={noop} facets={null} moreOpen={moreOpen} onToggleMore={noop} stacked={stacked} category={null} onCategory={noop} />
      );
    assert.match(fields(false, false), /More filters \(2\)/);
    assert.doesNotMatch(fields(false, false), /Armour/);
    for (const label of ['Insulation', 'Screen', 'Armour', 'Sheath', 'Standard', 'Sheath colour', 'Core colour', 'Diameter (mm)', 'Weight (kg/km)']) {
      assert.ok(fields(false, true).includes(label), label);
    }
    assert.match(fields(true, false), /Product Category/);
  });

  it('a cable has View, TDS and Add to Cart in the table and on the card', () => {
    const cable = { materialNumber: '20010421', description: 'Cu / XLPE', voltage: '0.6/1 kV', display: { conductorSize: '70', cores: '4' } } as unknown as CustomerCatalogProduct;
    for (const view of ['table', 'card'] as const) {
      const html = renderToStaticMarkup(
        <CatalogResults cables={[cable]} loading={false} view={view} selected={new Map()} onSelect={noop} onSelectPage={noop} justAddedId={null} onAddToCart={noop} onView={noop} onTds={noop} />
      );
      assert.match(html, /aria-label="View 20010421"/, view);
      assert.match(html, /aria-label="Technical Data Sheet for 20010421"/, view);
      assert.match(html, /data-tour="products-add-cart"/, view);
      assert.match(html, /aria-label="Select 20010421"/, view);
    }
  });

  it('a case shows its status changes and comments in one list, oldest first', () => {
    const list = caseTimeline({
      statusHistory: [
        { id: 's1', fromStatus: null, toStatus: 'OPEN', note: null, createdAt: '2026-12-01T08:00:00Z' },
        { id: 's2', fromStatus: 'OPEN', toStatus: 'IN_PROGRESS', note: null, createdAt: '2026-12-03T08:00:00Z' },
      ],
      comments: [{ id: 'c1', body: 'Any news?', createdByName: null, createdAt: '2026-12-02T08:00:00Z' }],
    } as unknown as Parameters<typeof caseTimeline>[0]);
    assert.deepEqual(list.map((item) => item.id), ['status-s1', 'comment-c1', 'status-s2']);
  });

  it('sign-in is a floating card over the photo slideshow: no side panel, no version number', () => {
    const src = readFileSync('src/auth/LoginPage.tsx', 'utf8');
    assert.doesNotMatch(src, /login-cables|<aside|Version/);
    assert.match(src, /<LoginBackdrop \/>[\s\S]*<FloatingCard>/);
    for (const kept of ['Remember me', 'Forgot password?', 'Contact us', 'Show password', 'role="alert"', 'isPostLoginBlocked']) assert.ok(src.includes(kept), kept);
  });
});
