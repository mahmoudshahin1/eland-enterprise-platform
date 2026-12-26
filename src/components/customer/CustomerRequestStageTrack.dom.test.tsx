/**
 * Owner decision (18 Dec), in a real DOM (jsdom): the Eland (VIP) customer sees "Where your request is" on the
 * request header, by department only, and a short stage under the status in the request list. Staff screens and a
 * draft (no stage from the server) show nothing new.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { CustomerInquiryDetailHero } from './CustomerInquiryDetailChrome';
import { CustomerRequestStageTrack } from './CustomerRequestStageTrack';
import { buildCustomerInquiryListRow } from './customerInquiryListPresentation';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

const customer: TestUser = { id: 'c1', fullName: 'Eland Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {} };

const inquiry = (over: Partial<CommercialInquiryDto> = {}) =>
  ({
    id: 'inq1',
    inquiryNumber: 'INQ26-00001',
    customerId: 'C1',
    customerName: 'Eland',
    inquiryDate: '2026-12-01',
    status: 'SUBMITTED',
    currency: 'USD',
    versionNo: 1,
    isCurrent: true,
    commercialMetadata: { submittedToSales: true },
    lines: [],
    ...over,
  }) as unknown as CommercialInquiryDto;

describe('request list stage label', () => {
  it('shows the stage under the status, and nothing once the offer is sent or for a draft', () => {
    assert.equal(buildCustomerInquiryListRow(inquiry({ customerStage: 'TECHNICAL_REVIEW' })).statusDetail, 'Technical review');
    assert.equal(buildCustomerInquiryListRow(inquiry({ customerStage: 'OFFER_SENT' })).statusDetail, null);
    assert.equal(buildCustomerInquiryListRow(inquiry({ customerStage: null })).statusDetail, null);
    assert.equal(buildCustomerInquiryListRow(inquiry()).statusDetail, null);
  });
});

describe('Where your request is (customer header)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('shows the five stages with the current one, and the department that has it', async () => {
    const dom = installDom(customer, () => undefined);
    restore = dom.restore;
    const ui = await mount(<CustomerInquiryDetailHero inquiry={inquiry({ customerStage: 'COSTING' })} />, '/');
    const track = ui.byTestId('customer-request-stage');
    assert.match(track.textContent || '', /Where your request is/);
    const steps = Array.from(track.querySelectorAll('li')).map((li) => [li.textContent?.trim(), li.getAttribute('data-state')]);
    assert.deepEqual(steps, [
      ['Received (done)', 'done'],
      ['Technical review (done)', 'done'],
      ['Costing (now)', 'now'],
      ['Preparing your offer', 'todo'],
      ['Offer sent', 'todo'],
    ]);
    assert.equal(track.querySelector('[aria-current="step"]')?.textContent?.trim(), 'Costing (now)');
    assert.equal(ui.byTestId('customer-request-stage-line').textContent, 'With Costing now.');
    await ui.unmount();
  });

  it('a VIP inquiry shows no tracker (its status stands on the custom cable request)', async () => {
    const dom = installDom(customer, () => undefined);
    restore = dom.restore;
    const vip = inquiry({ customerStage: 'COSTING', commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', submittedToSales: true } });
    const ui = await mount(<CustomerInquiryDetailHero inquiry={vip} />, '/');
    assert.equal(ui.host.querySelector('[data-testid="customer-request-stage"]'), null);
    await ui.unmount();
  });

  it('shows nothing for a draft or when the server sent no stage (staff)', async () => {
    const dom = installDom(customer, () => undefined);
    restore = dom.restore;
    const ui = await mount(
      <>
        <CustomerInquiryDetailHero inquiry={inquiry({ customerStage: null, status: 'DRAFT', commercialMetadata: {} })} />
        <CustomerRequestStageTrack inquiryId="inq2" stage={undefined} />
      </>,
      '/'
    );
    assert.equal(ui.host.querySelector('[data-testid="customer-request-stage"]'), null);
    await ui.unmount();
  });
  it('after an action whose answer carries no stage (Send to Sales from a draft), the track reads the stage again', async () => {
    const dom = installDom(customer, () => undefined);
    restore = dom.restore;
    const reads: string[] = [];
    const loadStage = async (id: string) => {
      reads.push(id);
      return 'RECEIVED' as const;
    };
    /** The page: holds the inquiry and replaces it with an action's answer, as CommercialInquiryDetail does. */
    function Page() {
      const [current, setCurrent] = React.useState(inquiry({ customerStage: null, status: 'DRAFT', commercialMetadata: {} }));
      return (
        <>
          <button type="button" onClick={() => setCurrent(inquiry({ status: 'DRAFT' }))}>
            Send to Sales
          </button>
          <CustomerInquiryDetailHero inquiry={current} loadCustomerStage={loadStage} />
        </>
      );
    }
    const ui = await mount(<Page />, '/');
    assert.equal(ui.host.querySelector('[data-testid="customer-request-stage"]'), null, 'a draft shows no stage');
    assert.deepEqual(reads, [], 'the read carried the stage: nothing read again');
    await ui.click(ui.button('Send to Sales'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="customer-request-stage"]')), 'the stage after the action');
    assert.deepEqual(reads, ['inq1']);
    assert.equal(ui.byTestId('customer-request-stage').querySelector('[aria-current="step"]')?.textContent?.trim(), 'Received (now)');
    assert.equal(ui.byTestId('customer-request-stage-line').textContent, 'With Sales now.');
    await ui.unmount();
  });
});
