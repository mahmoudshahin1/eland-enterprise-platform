/**
 * fx4 #2, pressed in a real DOM (jsdom): the inquiry header's Generate Quotation button is offered only while the
 * version has no current offer. Once it has one, a press could only be refused, so the button is gone; an offer
 * a revision replaced does not count.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { GenerateQuotationHeaderButton, type InquiryOfferRef } from './GenerateQuotationHeaderButton';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };

describe('Inquiry header: Generate Quotation (jsdom)', { skip }, () => {
  let dom: ReturnType<typeof installDom>;
  beforeEach(() => {
    dom = installDom(sales, () => undefined);
  });
  afterEach(() => dom.restore());

  async function render(offers: InquiryOfferRef[] | undefined, extra: Partial<{ canQuote: boolean; isVipInquiry: boolean; olderVersion: boolean }> = {}) {
    let pressed = 0;
    const view = await mount(
      <GenerateQuotationHeaderButton
        canQuote={extra.canQuote ?? true}
        isVipInquiry={extra.isVipInquiry ?? false}
        olderVersion={extra.olderVersion ?? false}
        offers={offers}
        onGenerate={() => {
          pressed += 1;
        }}
      />,
      '/internal/inquiries/q1'
    );
    const has = () => view.all('button').some((b) => b.textContent?.trim() === 'Generate Quotation');
    return { view, has, pressed: () => pressed };
  }

  it('a version with no offer shows the button, and pressing it generates', async () => {
    const { view, has, pressed } = await render([]);
    assert.equal(has(), true);
    await view.click(view.button('Generate Quotation'));
    assert.equal(pressed(), 1);
    await view.unmount();
  });

  it('a version that already has its offer hides the button', async () => {
    const { view, has } = await render([{ isCurrent: true, status: 'OPEN' }]);
    assert.equal(has(), false);
    await view.unmount();
  });

  it('an offer listed without isCurrent (current-only lists) also counts as the version\'s offer', async () => {
    const { view, has } = await render([{ status: 'ISSUED' }]);
    assert.equal(has(), false);
    await view.unmount();
  });

  it('only replaced offers left: the button is offered again', async () => {
    const { view, has } = await render([{ isCurrent: false, status: 'SUPERSEDED' }, { isCurrent: true, status: 'SUPERSEDED' }]);
    assert.equal(has(), true);
    await view.unmount();
  });

  it('keeps the earlier rules: no button without the quote right, on a VIP inquiry or on an older version', async () => {
    for (const extra of [{ canQuote: false }, { isVipInquiry: true }, { olderVersion: true }]) {
      const { view, has } = await render([], extra);
      assert.equal(has(), false, JSON.stringify(extra));
      await view.unmount();
    }
  });

  it('the inquiry page header uses this button with the inquiry\'s offers', () => {
    const page = readFileSync(new URL('./CommercialInquiryDetail.tsx', import.meta.url), 'utf8');
    assert.match(page, /<GenerateQuotationHeaderButton[\s\S]{0,300}offers=\{inquiry\.quotations\}/);
    assert.equal((page.match(/Generate Quotation/g) || []).length, 1, 'only the Quotation tab keeps its own button');
  });
});
