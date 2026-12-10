import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCustomerInquiry } from './customerInquiryCreation';

describe('createCustomerInquiry', () => {
  it('creates the standard draft inquiry for the signed-in customer', async () => {
    const calls: Array<{ token: string; input: Record<string, unknown> }> = [];
    const inquiry = await createCustomerInquiry(
      'tok',
      { companyName: 'ELAND Cables', fullName: 'Eng. David Smith' },
      (async (token: string, input: Record<string, unknown>) => {
        calls.push({ token, input });
        return { id: 'inq-1' };
      }) as never
    );
    assert.equal(inquiry.id, 'inq-1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].token, 'tok');
    assert.deepEqual(calls[0].input, {
      customerName: 'ELAND Cables',
      contactPerson: 'Eng. David Smith',
      projectName: 'Customer Cable Inquiry',
      currency: 'USD',
      notes: 'Created from customer inquiry workspace.',
    });
  });

  it('falls back to the full name when there is no company, and tolerates no user', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const fake = (async (_t: string, input: Record<string, unknown>) => {
      seen.push(input);
      return { id: 'x' };
    }) as never;
    await createCustomerInquiry('t', { fullName: 'Only Name' }, fake);
    await createCustomerInquiry('t', null, fake);
    assert.equal(seen[0].customerName, 'Only Name');
    assert.equal(seen[1].customerName, undefined);
    assert.equal(seen[1].contactPerson, undefined);
  });
});
