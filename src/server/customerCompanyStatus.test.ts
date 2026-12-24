import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DomainError, issue } from '../platform/errors/domainError';
import { mapErrorToHttp } from './httpErrorMapper';
import {
  ACTIVE_COMPANY_LINK,
  COMPANY_INACTIVE_CODE,
  COMPANY_INACTIVE_SIGN_IN_MESSAGE,
  CUSTOMER_INACTIVE_FOR_QUOTING_MESSAGE,
  CUSTOMER_OF_INACTIVE_COMPANY,
  INACTIVE_COMPANY_LINK,
  assertCompanyStatusAllowsQuoting,
  assertCustomerActiveForQuoting,
  companyInactiveSignInError,
  companyPolicyWhere,
  customerCompanyIsInactive,
  customerInactiveForQuotingError,
  isCustomerInactiveForQuotingError,
  linkCountsForAccess,
  respondIfCustomerInactiveForQuoting,
  type CustomerStatusReader,
} from './customerCompanyStatus';
import { accessoriesAreRestricted, drumsAreAssignedOnly } from './customerPolicyLookups';
import { customerCatalogScopeFor } from './customerCatalogScope';
import { CUSTOMER_DEACTIVATED_NOTHING_DELETED, deleteOrDeactivateCustomer, setCustomerActive, type CustomerStatusDeps } from './customerAdminRepository';
import type { RequestActor } from './auth';

/**
 * A6 (Ehab, 19 Dec): the company's status controls its customer users' access; the company's cable visibility
 * policies apply whatever its status; no quotation is created for an INACTIVE company. Pure: no database.
 */

const link = (linkStatus: string, companyStatus: string) => ({ status: linkStatus, customer: { status: companyStatus } });

describe('A6 company status is the controlling rule for customer links', () => {
  it('a link counts only when the link and its company are ACTIVE', () => {
    assert.equal(linkCountsForAccess(link('ACTIVE', 'ACTIVE')), true);
    assert.equal(linkCountsForAccess(link('ACTIVE', 'INACTIVE')), false);
    assert.equal(linkCountsForAccess(link('INACTIVE', 'ACTIVE')), false);
    assert.equal(linkCountsForAccess(link('INACTIVE', 'INACTIVE')), false);
    assert.equal(linkCountsForAccess({ status: 'ACTIVE', customer: null }), false, 'an unread company never counts');
  });

  it('the Prisma link filter asks for an ACTIVE link to an ACTIVE company', () => {
    assert.deepEqual(ACTIVE_COMPANY_LINK, { status: 'ACTIVE', customer: { status: 'ACTIVE' } });
    assert.deepEqual(INACTIVE_COMPANY_LINK, { status: 'ACTIVE', customer: { status: 'INACTIVE' } });
    assert.deepEqual(CUSTOMER_OF_INACTIVE_COMPANY, {
      userType: 'customer',
      customerUsers: { some: INACTIVE_COMPANY_LINK, none: ACTIVE_COMPANY_LINK },
    });
  });

  it('a customer user whose only company is INACTIVE is closed', () => {
    assert.equal(customerCompanyIsInactive({ userType: 'customer', links: [link('ACTIVE', 'INACTIVE')] }), true);
  });

  it('two companies, both INACTIVE: closed', () => {
    assert.equal(customerCompanyIsInactive({ userType: 'customer', links: [link('ACTIVE', 'INACTIVE'), link('ACTIVE', 'INACTIVE')] }), true);
  });

  it('two companies, one INACTIVE and one ACTIVE: not closed (the link to the INACTIVE company does not count; one company remains)', () => {
    assert.equal(customerCompanyIsInactive({ userType: 'customer', links: [link('ACTIVE', 'INACTIVE'), link('ACTIVE', 'ACTIVE')] }), false);
  });

  it('an ACTIVE company is never closed, and a user with no ACTIVE link keeps the "no assignment" outcome', () => {
    assert.equal(customerCompanyIsInactive({ userType: 'customer', links: [link('ACTIVE', 'ACTIVE')] }), false);
    assert.equal(customerCompanyIsInactive({ userType: 'customer', links: [] }), false);
    assert.equal(customerCompanyIsInactive({ userType: 'customer', links: [link('INACTIVE', 'INACTIVE')] }), false);
  });

  it('staff are never closed by a company status', () => {
    assert.equal(customerCompanyIsInactive({ userType: 'internal', links: [link('ACTIVE', 'INACTIVE')] }), false);
    assert.equal(customerCompanyIsInactive({ userType: null, links: [link('ACTIVE', 'INACTIVE')] }), false);
  });

  it('sign-in and refresh refusal: 403 with the clear message', () => {
    const err = companyInactiveSignInError();
    assert.equal(err.message, COMPANY_INACTIVE_SIGN_IN_MESSAGE);
    assert.equal(err.message, 'Your company account is inactive. Contact your account manager.');
    assert.equal(err.code, COMPANY_INACTIVE_CODE);
    assert.equal(err.http, 403);
  });
});

describe('A6 server-side quotation refusal for an INACTIVE company', () => {
  const reader = (status: string | null): CustomerStatusReader & { calls: number } => {
    const fake = {
      calls: 0,
      customer: {
        findUnique: async () => {
          fake.calls += 1;
          return status ? { status } : null;
        },
      },
    };
    return fake as unknown as CustomerStatusReader & { calls: number };
  };

  it('refuses an INACTIVE company with 409 "Activate customer before quoting"', async () => {
    await assert.rejects(assertCustomerActiveForQuoting(reader('INACTIVE'), 'm-1'), (err: unknown) => {
      assert.ok(err instanceof DomainError);
      assert.equal(err.message, 'Activate customer before quoting');
      assert.equal(err.message, CUSTOMER_INACTIVE_FOR_QUOTING_MESSAGE);
      assert.equal(isCustomerInactiveForQuotingError(err), true);
      const mapped = mapErrorToHttp(err);
      assert.equal(mapped.status, 409);
      assert.equal(mapped.body.error, 'Activate customer before quoting');
      assert.equal(mapped.body.details?.reason, 'CUSTOMER_INACTIVE');
      return true;
    });
  });

  it('accepts an ACTIVE company', async () => {
    await assertCustomerActiveForQuoting(reader('ACTIVE'), 'm-1');
  });

  it('leaves a missing or unknown company to the other checks (no read without an id)', async () => {
    const none = reader('INACTIVE');
    await assertCustomerActiveForQuoting(none, null);
    await assertCustomerActiveForQuoting(none, undefined);
    assert.equal(none.calls, 0);
    await assertCustomerActiveForQuoting(reader(null), 'm-unknown');
    assert.doesNotThrow(() => assertCompanyStatusAllowsQuoting('m-1', 'ACTIVE'));
    assert.doesNotThrow(() => assertCompanyStatusAllowsQuoting(null, 'INACTIVE'));
    assert.throws(() => assertCompanyStatusAllowsQuoting('m-1', 'INACTIVE'), isCustomerInactiveForQuotingError);
  });

  it('only this refusal is recognised: another CONFLICT is left to the route', () => {
    assert.equal(isCustomerInactiveForQuotingError(issue('CONFLICT', 'Draft already exists.')), false);
    assert.equal(isCustomerInactiveForQuotingError(new Error('Activate customer before quoting')), false);
    assert.equal(isCustomerInactiveForQuotingError(customerInactiveForQuotingError('m-1')), true);
  });

  it('route helper answers 409 with the message only for this refusal', () => {
    const sent: Array<{ status: number; body: unknown }> = [];
    const res = { status: (status: number) => ({ json: (body: unknown) => sent.push({ status, body }) }) };
    assert.equal(respondIfCustomerInactiveForQuoting(issue('CONFLICT', 'other'), res), false);
    assert.equal(sent.length, 0);
    assert.equal(respondIfCustomerInactiveForQuoting(customerInactiveForQuotingError('m-1'), res), true);
    assert.equal(sent[0].status, 409);
    assert.deepEqual(sent[0].body, {
      error: 'Activate customer before quoting',
      code: 'CONFLICT',
      details: { reason: 'CUSTOMER_INACTIVE', customerMasterId: 'm-1' },
    });
  });
});

describe('A6 company restrictions apply whatever the company status', () => {
  it('the policy lookups read the companies by id only (no status filter)', () => {
    assert.deepEqual(companyPolicyWhere(['m-1', 'm-2']), { id: { in: ['m-1', 'm-2'] } });
  });

  it('drum and accessory restriction rules are unchanged', () => {
    assert.equal(drumsAreAssignedOnly([{ drumPolicy: 'ASSIGNED_ONLY' }]), true);
    assert.equal(drumsAreAssignedOnly([{ drumPolicy: 'ASSIGNED_ONLY' }, { drumPolicy: 'STANDARD' }]), false);
    assert.equal(drumsAreAssignedOnly([]), false);
    assert.equal(accessoriesAreRestricted([{ accessoryPolicy: 'RESTRICTED' }]), true);
    assert.equal(accessoriesAreRestricted([{ accessoryPolicy: 'STANDARD' }]), false);
    assert.equal(accessoriesAreRestricted([]), false);
  });

  it('the catalogue scope keeps an ASSIGNED_ONLY company restricted when its lookup returns its policy', async () => {
    const scope = await customerCatalogScopeFor(['m-inactive'], async () => [{ catalogPolicy: 'ASSIGNED_ONLY' }]);
    assert.deepEqual(scope, { customerMasterIds: ['m-inactive'], assignedOnlyCustomerIds: ['m-inactive'] });
  });

  it('source guard: no policy lookup filters companies by ACTIVE status any more', () => {
    const files = ['customerCatalogScope.ts', 'v2DrumPlanRepository.ts', 'customerPortalRoutes.ts', 'customerPolicyLookups.ts'];
    for (const file of files) {
      const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
      assert.equal(
        /status:\s*'ACTIVE'\s*}\s*,\s*select:\s*{\s*(catalog|drum|accessory|shipping)Policy/.test(text),
        false,
        `${file} still reads a policy of ACTIVE companies only`
      );
    }
  });
});

describe('A6 source guards: every access path and every create path uses the rule', () => {
  const source = (file: string) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

  /** The body of `export async function <name>(` up to the next top-level function. */
  const functionBody = (text: string, name: string) => {
    const start = text.indexOf(`export async function ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const next = text.slice(start + 10).search(/\n(export )?(async )?function /);
    return next < 0 ? text.slice(start) : text.slice(start, start + 10 + next);
  };

  it('access paths read customer links with the company status filter', () => {
    for (const file of ['auth.ts', 'customerScope.ts', 'identityService.ts', 'customerPortalPermissions.ts', 'customerPortalRoutes.ts']) {
      assert.ok(source(file).includes('ACTIVE_COMPANY_LINK'), `${file} uses ACTIVE_COMPANY_LINK`);
    }
    const auth = source('auth.ts');
    assert.equal(/customerUsers:\s*{\s*where:\s*{\s*status:\s*'ACTIVE'\s*}/.test(auth), false, 'hydration no longer reads link status alone');
  });

  it('customer notification recipients leave out users of an INACTIVE company', () => {
    for (const file of ['orderReleaseNotifications.ts', 'standardWorkflowNotifications.ts', 'workflowNotificationService.ts', 'v2QuotationRepository.ts']) {
      assert.ok(source(file).includes('ACTIVE_COMPANY_LINK'), `${file} filters recipients by company status`);
    }
    assert.ok(source('userNotificationService.ts').includes('CUSTOMER_OF_INACTIVE_COMPANY'), 'in-app backstop');
    assert.ok(source('workflowNotificationService.ts').includes('CUSTOMER_OF_INACTIVE_COMPANY'), 'user and role audiences');
  });

  it('sign-in and refresh check the company status', () => {
    const identity = source('identityService.ts');
    for (const name of ['loginWithPassword', 'refreshSession']) {
      assert.ok(functionBody(identity, name).includes('customerCompanyClosesAccess('), `${name} checks the company`);
    }
  });

  it('every create path of an inquiry, RFQ, quotation or offer refuses an INACTIVE company', () => {
    const paths: Array<[string, string]> = [
      ['commercialRepository.ts', 'createInquiry'],
      ['commercialRepository.ts', 'createQuotationFromInquiry'],
      ['commercialRepository.ts', 'createQuotationRevision'],
      ['v2InquiryConfigurationRepository.ts', 'createV2Inquiry'],
      ['v2QuotationRepository.ts', 'createV2QuotationDraft'],
      ['v2QuotationRepository.ts', 'reviseV2Quotation'],
      ['inquiryPortalLifecycleRepository.ts', 'copyInquiryAsNew'],
      ['inquiryPortalLifecycleRepository.ts', 'copyInquiryToNewVersion'],
      ['commercialCommitmentRepository.ts', 'createDirectMtsSalesOrder'],
    ];
    for (const [file, name] of paths) {
      assert.ok(functionBody(source(file), name).includes('assertCustomerActiveForQuoting('), `${file} ${name}`);
    }
    assert.ok(source('rfqIntakeService.ts').includes('assertCustomerActiveForQuoting(prisma, inquiry.customerMasterId)'), 'RFQ intake commit (the service the route calls)');
  });
});

describe('A6 Deactivate never deletes: DELETE /api/admin/customers/:id always deactivates', () => {
  const admin = { id: 'admin-1', email: 'admin@test.local', name: 'Admin', userType: 'internal', roles: ['ADMIN'], permissions: [] } as unknown as RequestActor;
  const now = new Date('2026-12-19T00:00:00Z');
  const customerRow = (history: boolean) => ({
    id: 'cust-1',
    code: 'C-1',
    name: 'Company 1',
    type: 'STANDARD',
    status: 'ACTIVE',
    defaultCurrency: 'USD',
    allowedQuotationCurrencies: ['USD'],
    createdAt: now,
    updatedAt: now,
    _count: history
      ? { inquiries: 3, quotations: 2, containerStudies: 1, users: 2, deliveryCombinations: 1 }
      : { inquiries: 0, quotations: 0, containerStudies: 0, users: 2, deliveryCombinations: 1 },
  });

  /**
   * A fake database that records every call. Customer reads and the status update answer; any other model or method
   * (a delete, deleteMany, a CustomerUser, permission, address, contact, mapping or delivery-combination write) is
   * recorded and fails the call, so a hard delete cannot pass unnoticed.
   */
  function fakeDeps(history: boolean) {
    const calls: string[] = [];
    const audits: Array<Record<string, unknown>> = [];
    const row = customerRow(history);
    const unexpected = (name: string) => {
      calls.push(name);
      return async () => {
        throw new Error(`unexpected database call ${name}`);
      };
    };
    const customer = new Proxy(
      {
        findFirst: async () => {
          calls.push('customer.findFirst');
          return row;
        },
        update: async ({ data }: { data: Record<string, unknown> }) => {
          calls.push('customer.update');
          return { ...row, ...data };
        },
      } as Record<string, unknown>,
      { get: (target, key) => (key in target ? target[key as string] : unexpected(`customer.${String(key)}`)) }
    );
    const db = new Proxy({ customer } as Record<string, unknown>, {
      get: (target, key) =>
        key in target
          ? target[key as string]
          : new Proxy({}, { get: (_t, method) => unexpected(`${String(key)}.${String(method)}`) }),
    });
    const deps = {
      db,
      audit: async (event: Record<string, unknown>) => {
        audits.push(event);
      },
    } as unknown as CustomerStatusDeps;
    return { deps, calls, audits };
  }

  for (const history of [false, true]) {
    it(`a company ${history ? 'with' : 'without'} history is deactivated and nothing is deleted`, async () => {
      const { deps, calls, audits } = fakeDeps(history);
      const result = await deleteOrDeactivateCustomer(admin, 'cust-1', deps);
      assert.equal(result.action, 'deactivated');
      assert.equal(result.deactivated, true);
      assert.equal(result.reason, CUSTOMER_DEACTIVATED_NOTHING_DELETED);
      assert.equal(result.customer.status, 'INACTIVE');
      assert.deepEqual(calls, ['customer.findFirst', 'customer.update'], 'only the customer is read and its status set');
      assert.equal(calls.some((name) => /delete/i.test(name)), false, 'no delete of any kind');
      assert.equal(audits.length, 1);
      assert.equal(audits[0].action, 'DEACTIVATE_CUSTOMER');
      assert.deepEqual(audits[0].oldValue, { status: 'ACTIVE' });
      assert.deepEqual(audits[0].newValue, { status: 'INACTIVE' });
    });
  }

  it('activation uses the same path: status ACTIVE, audited, nothing deleted or recreated', async () => {
    const { deps, calls, audits } = fakeDeps(false);
    const customer = await setCustomerActive(admin, 'cust-1', true, deps);
    assert.equal(customer.status, 'ACTIVE');
    assert.deepEqual(calls, ['customer.findFirst', 'customer.update']);
    assert.equal(audits[0].action, 'ACTIVATE_CUSTOMER');
  });

  it('a customer user cannot deactivate a company (refused before any database call)', async () => {
    const { deps, calls } = fakeDeps(false);
    await assert.rejects(deleteOrDeactivateCustomer({ ...admin, userType: 'customer' } as RequestActor, 'cust-1', deps));
    assert.deepEqual(calls, []);
  });

  it('source guard: the deactivation path has no delete call and the route uses it', () => {
    const repo = readFileSync(new URL('./customerAdminRepository.ts', import.meta.url), 'utf8');
    for (const name of ['setCustomerActive', 'deleteOrDeactivateCustomer']) {
      const start = repo.indexOf(`export async function ${name}(`);
      assert.ok(start >= 0, `${name} exists`);
      const rest = repo.slice(start + 10);
      const next = rest.search(/\nexport (async )?function /);
      const body = next < 0 ? rest : rest.slice(0, next);
      assert.equal(/\.delete(Many)?\(/.test(body), false, `${name} has no delete call`);
    }
    assert.equal(/tx\.customer\.delete\(|tx\.customerUser\.deleteMany\(/.test(repo), false, 'no customer hard delete left in the repository');
    const routes = readFileSync(new URL('./adminCustomerRoutes.ts', import.meta.url), 'utf8');
    assert.ok(routes.includes('res.json(await deleteOrDeactivateCustomer(actor, req.params.id))'));
  });
});
