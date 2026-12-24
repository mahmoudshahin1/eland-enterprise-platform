/**
 * Test support (P4 and A6): every customer-facing endpoint a customer user can call, with the ids of two companies'
 * records. A customer user without exactly one established ACTIVE company must get 403 on each of them.
 * Shared by src/server/multiCompanyCustomerScope.routes.db.test.ts and src/server/inactiveCompanyAccess.routes.db.test.ts. No database access.
 */
export interface CustomerEndpointIds {
  /** Company A (the caller's own company in the tests). */
  a: { inquiryId: string };
  /** Company B (another company). */
  b: { id: string; code: string; inquiryId: string; threadId: string };
}

export type CustomerEndpoint = [path: string, init?: RequestInit];

export function customerEndpointList(ids: CustomerEndpointIds): CustomerEndpoint[] {
  const { a, b } = ids;
  return [
    ['/api/inquiries?pageSize=200'],
    ['/api/inquiries/kpis'],
    [`/api/inquiries/${a.inquiryId}`],
    [`/api/inquiries/${b.inquiryId}`],
    ['/api/quotations'],
    ['/api/quotations/kpis'],
    ['/api/customer/profile'],
    ['/api/customer/inquiries'],
    [`/api/customer/inquiries/${a.inquiryId}`],
    [`/api/customer/inquiries/${b.inquiryId}`],
    ['/api/customer/quotations'],
    ['/api/customer/documents'],
    ['/api/customer/users'],
    ['/api/customer/accessories'],
    ['/api/customer/cable-requests'],
    ['/api/customer-service/cases'],
    ['/api/customer-service/cases/summary'],
    ['/api/customer-service/references/inquiries'],
    [`/api/customer-service/references/inquiries/${b.inquiryId}/lines`],
    ['/api/customer-service/chat'],
    ['/api/commercial-commitments'],
    ['/api/sales-orders'],
    ['/api/sales-agreements'],
    ['/api/v2/inquiries'],
    [`/api/v2/inquiries/${b.inquiryId}`],
    [`/api/cables/search?customerCode=${encodeURIComponent(b.code)}`],
    ['/api/cables/evaluate', { method: 'POST', body: JSON.stringify({ config: { customerCode: b.code } }) }],
    ['/api/commercial/clarifications/threads'],
    [`/api/commercial/clarifications/threads?inquiryId=${b.inquiryId}`],
    ['/api/commercial/clarifications/threads', { method: 'POST', body: JSON.stringify({ topic: 'Scope check', message: 'Hello' }) }],
    [`/api/commercial/clarifications/threads/${b.threadId}/messages`, { method: 'POST', body: JSON.stringify({ content: 'Hello' }) }],
    ['/api/technical-office/approved-custom-cables'],
    [`/api/technical-office/approved-custom-cables?customerId=${encodeURIComponent(b.id)}`],
    ['/api/technical-office/requests', { method: 'POST', body: JSON.stringify({ reason: 'Scope check', customerId: b.id }) }],
  ];
}
