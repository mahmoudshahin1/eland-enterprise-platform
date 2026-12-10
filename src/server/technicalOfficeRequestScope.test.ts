import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { resolveTechnicalOfficeRequestScope, type TechnicalOfficeRequestScopeLookups } from './technicalOfficeRequestScope';

const customers = new Set(['cust-1', 'cust-2']);
const users = new Set(['to-user-1', 'to-user-2']);
const inquiries = new Map([
  ['inq-1', { id: 'inq-1', customerId: 'cust-1', customerMasterId: 'cust-1' }],
  ['inq-2', { id: 'inq-2', customerId: 'cust-2', customerMasterId: 'cust-2' }],
]);
const lines = new Map([
  ['line-1', { id: 'line-1', inquiryId: 'inq-1' }],
  ['line-2', { id: 'line-2', inquiryId: 'inq-2' }],
]);

const lookups: TechnicalOfficeRequestScopeLookups = {
  customerExists: async (id) => customers.has(id),
  userExists: async (id) => users.has(id),
  findInquiry: async (id) => inquiries.get(id) ?? null,
  findInquiryLine: async (id) => lines.get(id) ?? null,
  findPrimaryAssignee: async (customerId) => (customerId === 'cust-1' ? 'to-user-1' : null),
};

const customer = (customerId?: string): RequestActor => ({
  id: 'u-cust',
  email: 'buyer@example.com',
  userType: 'customer',
  customerId,
  customerMasterIds: customerId ? [customerId] : [],
  customerScopeKeys: customerId ? [customerId] : [],
  customerScopeStatus: 'resolved',
});
const internal: RequestActor = { id: 'u-int', email: 'to@energya.com', userType: 'internal', customerId: 'legacy-text-id' };

async function rejects(promise: Promise<unknown>, code: string, field?: string) {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof DomainError, `expected DomainError, got ${String(err)}`);
    assert.equal(err.code, code);
    if (field) {
      const fieldErrors = (err.details as { fieldErrors?: Record<string, string> } | undefined)?.fieldErrors ?? {};
      assert.ok(fieldErrors[field], `expected a field error on ${field}, got ${JSON.stringify(fieldErrors)}`);
    }
    return true;
  });
}

describe('Technical Office request scope', () => {
  it('customer whose customer id is not a Customer row submits without a customer link (no FK failure)', async () => {
    const scope = await resolveTechnicalOfficeRequestScope(customer('c-acs'), {}, lookups);
    assert.deepEqual(scope, { customerId: undefined, inquiryId: undefined, inquiryLineId: undefined, assignedToUserId: undefined });
  });

  it('customer links the request to their own Customer and its primary Technical Office owner', async () => {
    const scope = await resolveTechnicalOfficeRequestScope(customer('cust-1'), {}, lookups);
    assert.equal(scope.customerId, 'cust-1');
    assert.equal(scope.assignedToUserId, 'to-user-1');
  });

  it('customer cannot file a request under another customer or pick the assignee', async () => {
    const scope = await resolveTechnicalOfficeRequestScope(
      customer('cust-1'),
      { customerId: 'cust-2', assignedToUserId: 'to-user-2' },
      lookups
    );
    assert.equal(scope.customerId, 'cust-1');
    assert.equal(scope.assignedToUserId, 'to-user-1');
  });

  it('customer cannot attach the request to another customer inquiry or line', async () => {
    await rejects(resolveTechnicalOfficeRequestScope(customer('cust-1'), { inquiryId: 'inq-2' }, lookups), 'UNAUTHORIZED');
    await rejects(resolveTechnicalOfficeRequestScope(customer('cust-1'), { inquiryLineId: 'line-2' }, lookups), 'UNAUTHORIZED');
  });

  it('customer can attach the request to their own inquiry line; the inquiry comes from the line', async () => {
    const scope = await resolveTechnicalOfficeRequestScope(customer('cust-1'), { inquiryLineId: 'line-1' }, lookups);
    assert.equal(scope.inquiryId, 'inq-1');
    assert.equal(scope.inquiryLineId, 'line-1');
  });

  it('unknown inquiry, line, or a line from another inquiry is a validation error, not a 500', async () => {
    await rejects(resolveTechnicalOfficeRequestScope(internal, { inquiryId: 'missing' }, lookups), 'VALIDATION_FAILED', 'inquiryId');
    await rejects(resolveTechnicalOfficeRequestScope(internal, { inquiryLineId: 'missing' }, lookups), 'VALIDATION_FAILED', 'inquiryLineId');
    await rejects(
      resolveTechnicalOfficeRequestScope(internal, { inquiryId: 'inq-1', inquiryLineId: 'line-2' }, lookups),
      'VALIDATION_FAILED',
      'inquiryLineId'
    );
  });

  it('internal user may name an existing customer and assignee; unknown ones are validation errors', async () => {
    const scope = await resolveTechnicalOfficeRequestScope(internal, { customerId: 'cust-2', assignedToUserId: 'to-user-2' }, lookups);
    assert.equal(scope.customerId, 'cust-2');
    assert.equal(scope.assignedToUserId, 'to-user-2');
    await rejects(resolveTechnicalOfficeRequestScope(internal, { customerId: 'nope' }, lookups), 'VALIDATION_FAILED', 'customerId');
    await rejects(resolveTechnicalOfficeRequestScope(internal, { assignedToUserId: 'nope' }, lookups), 'VALIDATION_FAILED', 'assignedToUserId');
  });

  it('internal user whose own customer id is not a Customer row submits without a customer link', async () => {
    const scope = await resolveTechnicalOfficeRequestScope(internal, {}, lookups);
    assert.equal(scope.customerId, undefined);
  });
});
