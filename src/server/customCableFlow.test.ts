import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { assertCanApproveCustomCable } from './rbac';
import { isManagedByCustomCableWorkflow } from './legacyTcrGuard';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('assertCanApproveCustomCable — manager / administrator only', () => {
  const internal = (roles: string[]) => ({ id: 'u1', userType: 'internal', roles, role: roles[0] });
  it('allows the Technical Office manager and a system administrator', () => {
    assert.doesNotThrow(() => assertCanApproveCustomCable(internal(['TECHNICAL_OFFICE_MANAGER'])));
    assert.doesNotThrow(() => assertCanApproveCustomCable(internal(['SYSTEM_ADMINISTRATOR'])));
  });
  it('denies a Technical Office engineer and every other role, even with Technical Office module access', () => {
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'SALES_MANAGER', 'COSTING_MANAGER', 'COSTING_USER']) {
      assert.throws(() => assertCanApproveCustomCable(internal([role])), /Only the Technical Office manager/, role);
    }
    assert.throws(
      () => assertCanApproveCustomCable({ id: 'u2', userType: 'internal', permissions: { technicalOffice: true } }),
      /Only the Technical Office manager/
    );
  });
  it('denies customers and anonymous callers', () => {
    assert.throws(() => assertCanApproveCustomCable({ id: 'c', userType: 'customer', roles: ['TECHNICAL_OFFICE_MANAGER'] }), /Customer users/);
    assert.throws(() => assertCanApproveCustomCable({}), /Sign in/);
  });
});

describe('custom cable flow — wiring and safety (static)', () => {
  it('Technical Office request routes: the shadowing PATCH is gone and approvals need manager/admin', () => {
    const routes = read('src/server/cableAuthorityRoutes.ts');
    assert.equal(routes.split("technicalOfficeRouter.patch('/requests/:id/status'").length - 1, 1, 'exactly one status route');
    assert.match(routes, /Approval has its own endpoint/);
    assert.match(routes, /requests\/:id\/approve-custom'[\s\S]{0,200}assertCanApproveCustomCable\(actor\)/);
    assert.match(routes, /requests\/:id\/approve'[\s\S]{0,200}assertCanApproveCustomCable\(actor\)/);
  });

  it('no hard-coded recipient addresses or deployment URL in the request routes', () => {
    const routes = read('src/server/cableAuthorityRoutes.ts');
    assert.doesNotMatch(routes, /@energyacables\.com/);
    assert.doesNotMatch(routes, /vercel\.app/);
    assert.match(routes, /notifyWorkflowTransition\('CUSTOMER_TO_TO'/);
  });

  it('the custom cable API is mounted and every handoff goes through the pure state machine', () => {
    assert.match(read('server.ts'), /app\.use\('\/api\/custom-cable-requests', customCableRouter\)/);
    const repo = read('src/server/customCableRequestRepository.ts');
    assert.match(repo, /transitionCustomCable\(current, action, capabilities/);
    assert.match(repo, /notifyWorkflowTransition\(result\.event/);
    assert.match(repo, /visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY/);
    // the customer-facing projection never exposes holders, reasons, BOM or costs
    const customerView = repo.slice(repo.indexOf('export interface CustomerCableLineStatus'), repo.indexOf('async function loadRequest'));
    for (const forbidden of ['holderUserId', 'lastReason', 'bom', 'materialCost', 'costing']) {
      assert.equal(customerView.includes(forbidden), false, forbidden);
    }
  });

  it('customer-only cables are filtered out of every customer catalog entry point', () => {
    const repo = read('src/server/masterDataRepository.ts');
    // The visibility rule, and no cable that waits for approval after an import (cableVisibility.ts; both are checked in customCableDomain.test.ts).
    assert.match(repo, /catalogVisibilityWhere\(query\.customerMasterIds\)/);
    assert.match(repo, /catalogVisibilityWhere\(options\.customerMasterIds\)/);
    assert.match(repo, /visibilityScope: 'GLOBAL'/);
    assert.match(read('src/server/masterDataRoutes.ts'), /customerMasterIds: actor\.userType === 'customer'/);
    assert.match(read('src/server/v2CableSearchRoutes.ts'), /customerMasterIds: actorKind === 'customer'/);
    assert.match(read('src/server/cableAuthorityRoutes.ts'), /customerMasterIds: actor\.userType === 'customer'/);
  });

  it('role-separated UI: each stage mounts only in its own screen; customers never mount the queue', () => {
    assert.match(read('src/components/internal/TechnicalOffice.tsx'), /<TechnicalOfficeDispatchQueueS2/);
    assert.match(read('src/components/internal/TechnicalOffice.tsx'), /<TechnicalOfficeMyWorkS6/);
    assert.match(read('src/components/internal/CostingHub.tsx'), /<CustomCableQueue stage="costing"/);
    assert.match(read('src/components/internal/SalesCustomerRequestsView.tsx'), /<CustomCableQueue stage="sales"/);
    for (const file of [
      'src/components/customer/CustomerDashboard.tsx',
      'src/components/customer/CustomerInquiryList.tsx',
      'src/components/inquiry-quotation/CommercialInquiryDetail.tsx',
    ]) {
      assert.doesNotMatch(read(file), /<CustomCableQueue/, file);
    }
    const queue = read('src/components/custom-cable/CustomCableQueue.tsx');
    assert.match(queue, /request\.state === 'CABLE_CREATED' && canApprove/);
    assert.match(queue, /if \(forbidden\) return null/);
  });

  it('Tech Lead controls: Reject and Return to engineer are shown to approvers only', () => {
    const queue = read('src/components/custom-cable/CustomCableQueue.tsx');
    assert.match(queue, /\{canApprove && \(\s*<button[\s\S]{0,200}action: 'reject'/);
    assert.match(queue, /action: 'return_to_engineer'/);
    assert.match(read('src/server/customCableRequestRoutes.ts'), /'return_to_engineer'/);
    const repo = read('src/server/customCableRequestRepository.ts');
    assert.match(repo, /'return_to_engineer',\s*'reject'/, 'return_to_engineer is an org-scoped Technical Office action');
    assert.match(repo, /appendInternalComment\(row, `Returned to engineer: \$\{reason\}`/);
    assert.match(repo, /engineerUserId: next\.holderUserId/);
    assert.match(read('src/components/technical-office/RequestCommentsPanel.tsx'), /staffRoleLabel\(c\.authorRole\)/);
  });
});

describe('legacy TCR routes cannot bypass the custom cable workflow', () => {
  it('custom cable requests are recognized by their state', () => {
    assert.equal(isManagedByCustomCableWorkflow({ customCableState: 'CABLE_CREATED' }), true);
    assert.equal(isManagedByCustomCableWorkflow({ customCableState: null }), false);
    assert.equal(isManagedByCustomCableWorkflow({ customCableState: '' }), false);
  });

  it('every legacy TCR mutation checks the guard (custom cable 409 + org scope 404)', () => {
    const routes = read('src/server/cableAuthorityRoutes.ts');
    for (const route of ["patch('/requests/:id/status'", "post('/requests/:id/approve'", "post('/requests/:id/approve-custom'"]) {
      const start = routes.indexOf(route);
      assert.ok(start >= 0, route);
      assert.match(routes.slice(start, start + 400), /await assertLegacyTcrEditable\(req\.params\.id, actor\)/, route);
    }
  });
});

describe('custom cable flow — customer status and migration (static)', () => {

  it('customer line status shows a customer-safe label and gates the drum button for pending custom cables', () => {
    const detail = read('src/components/inquiry-quotation/CommercialInquiryDetail.tsx');
    assert.match(detail, /Available after Technical Office creates the cable/);
    assert.match(detail, /fetchCustomerCableLineStatuses\(jwtToken, inquiryId\)/);
    assert.match(detail, /<QuotationRevisionDiffPanel inquiryId=\{inquiry\.id\}/);
  });

  it('the migration is additive only', () => {
    const dir = join(root, 'prisma', 'migrations');
    const name = readdirSync(dir).find((d) => d.endsWith('_custom_cable_flow'));
    assert.ok(name, 'custom_cable_flow migration exists');
    const sql = read(`prisma/migrations/${name}/migration.sql`)
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE|RENAME)\b/i);
    assert.doesNotMatch(sql, /ALTER COLUMN/i);
    assert.match(sql, /ADD COLUMN\s+"visibilityScope" TEXT NOT NULL DEFAULT 'GLOBAL'/);
    assert.match(sql, /ADD VALUE 'SUPERSEDED'/);
  });
});
