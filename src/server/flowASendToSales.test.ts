import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (rel: string) => readFileSync(join(process.cwd(), 'src', rel), 'utf8');

describe('Flow A — approved catalog cable → Sales (server-authoritative, dual notification)', () => {
  it('the server owns the hand-off: route + repository submit, record, audit and notify Sales', () => {
    const routes = read('server/commercialRoutes.ts');
    assert.match(routes, /inquiriesRouter\.post\('\/:id\/send-to-sales'/);
    const repo = read('server/commercialRepository.ts');
    assert.match(repo, /export async function sendInquiryToSales/);
    assert.match(repo, /assertCanAccessInquiryOwnership\(actor, found\.customerId, found\.customerMasterId\)/);
    assert.match(repo, /await submitInquiry\(found\.id, actor\)/);
    assert.match(repo, /action: 'SEND_TO_SALES'/);
    assert.match(repo, /notifyWorkflowTransition\('CUSTOMER_TO_SALES'/);
    // idempotent: a second click must not notify Sales again
    assert.match(repo, /existingMeta\.submittedToSales === true/);
  });

  it('the browser no longer writes submittedToSales or fabricates local notifications for the hand-off', () => {
    const detail = read('components/inquiry-quotation/CommercialInquiryDetail.tsx');
    assert.match(detail, /sendCommercialInquiryToSales\(jwtToken, inquiry\.id, fulfillmentType\)/);
    assert.doesNotMatch(detail, /productionStatus: 'AWAITING_SALES_SIGN_OFF'/);
    assert.doesNotMatch(detail, /New VIP Contract Submitted/);
  });

  it('a missing / unpriced material is a customer-safe warning, never a block (Flow A calculate)', () => {
    const calc = read('server/vipCalculateService.ts');
    assert.match(calc, /tolerateMissingRawMaterials: true/);
    const detail = read('components/inquiry-quotation/CommercialInquiryDetail.tsx');
    assert.match(detail, /isCustomer && !costingLoading && vipCalcResult\?\.pricingWarning/);
  });
});
