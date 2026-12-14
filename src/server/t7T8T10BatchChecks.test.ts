import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { buildAssignmentEventMetadata, notifyTechnicalOfficeAssignment } from './customCableRequestRepository';
import { resolveInitialPoPrefill } from '../domain/salesOrderRelease';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('T7 & T8 — Technical Office assignment unification, metadata, and reassignment notices', () => {
  it('T7: cableAuthorityRoutes delegates legacy assignment through applyLegacyRequestAssignment (no silent assignedToUserId write)', () => {
    const routes = read('src/server/cableAuthorityRoutes.ts');
    assert.match(routes, /applyLegacyRequestAssignment\(/);
    assert.doesNotMatch(routes, /technicalOfficeRequest\.update\(\s*\{\s*where:\s*\{\s*id:\s*row\.id\s*\},\s*data:\s*\{\s*assignedToUserId/);
  });

  it('T8: buildAssignmentEventMetadata records explicit previousHolderUserId alongside holderUserId', () => {
    const meta = buildAssignmentEventMetadata({
      fromState: 'TO_IN_REVIEW',
      toState: 'TO_IN_REVIEW',
      holderUserId: 'eng-2',
      previousHolderUserId: 'eng-1',
    });
    assert.deepEqual(meta, {
      action: 'assign',
      fromState: 'TO_IN_REVIEW',
      toState: 'TO_IN_REVIEW',
      holderUserId: 'eng-2',
      previousHolderUserId: 'eng-1',
    });

    const initial = buildAssignmentEventMetadata({
      holderUserId: 'eng-1',
      previousHolderUserId: null,
    });
    assert.deepEqual(initial, {
      action: 'assign',
      holderUserId: 'eng-1',
      previousHolderUserId: null,
    });
  });

  it('T8: notifyTechnicalOfficeAssignment notifies both displaced engineer and newly assigned engineer on reassignment', async () => {
    const calls: Array<{ event: string; engineerUserId?: string | null; previousEngineerUserId?: string | null }> = [];
    await notifyTechnicalOfficeAssignment({
      context: { requestId: 'req-1', requestNumber: 'TCR-2026-000010', customerName: 'Acme' },
      actorId: 'lead-1',
      previousHolderUserId: 'eng-1',
      nextHolderUserId: 'eng-2',
      notifyFn: async (event, ctx) => {
        calls.push({
          event,
          engineerUserId: ctx.engineerUserId,
          previousEngineerUserId: ctx.previousEngineerUserId,
        });
        return { eventCode: event, inAppCreated: 1, emailsQueued: 1, warnings: [] };
      },
    });

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], {
      event: 'TO_ASSIGNED_TO_ENGINEER',
      engineerUserId: 'eng-2',
      previousEngineerUserId: undefined,
    });
    assert.deepEqual(calls[1], {
      event: 'TO_REASSIGNED_FROM_ENGINEER',
      engineerUserId: 'eng-2',
      previousEngineerUserId: 'eng-1',
    });
  });

  it('T8: self-assignment notifies displaced engineer without notifying actor; same-holder assignment does not displace', async () => {
    const selfAssignCalls: string[] = [];
    await notifyTechnicalOfficeAssignment({
      context: { requestId: 'req-1', requestNumber: 'TCR-2026-000010' },
      actorId: 'lead-1',
      previousHolderUserId: 'eng-1',
      nextHolderUserId: 'lead-1',
      notifyFn: async (event) => {
        selfAssignCalls.push(event);
        return { eventCode: event, inAppCreated: 1, emailsQueued: 1, warnings: [] };
      },
    });
    assert.deepEqual(selfAssignCalls, ['TO_REASSIGNED_FROM_ENGINEER']);

    const sameHolderCalls: string[] = [];
    await notifyTechnicalOfficeAssignment({
      context: { requestId: 'req-1', requestNumber: 'TCR-2026-000010' },
      actorId: 'lead-1',
      previousHolderUserId: 'eng-1',
      nextHolderUserId: 'eng-1',
      notifyFn: async (event) => {
        sameHolderCalls.push(event);
        return { eventCode: event, inAppCreated: 1, emailsQueued: 1, warnings: [] };
      },
    });
    assert.deepEqual(sameHolderCalls, ['TO_ASSIGNED_TO_ENGINEER']);
  });
});

describe('T10 — Order Release one-way PO pre-fill wiring and immutability once set', () => {
  it('salesOrderReleaseService applies resolveInitialPoPrefill on first open and records PREFILL_PO audit event', () => {
    const svc = read('src/server/salesOrderReleaseService.ts');
    assert.match(svc, /resolveInitialPoPrefill/);
    assert.match(svc, /action:\s*'PREFILL_PO'/);
    const ui = read('src/components/fulfillment/OrderReleaseWorkspace.tsx');
    assert.match(ui, /PREFILL_PO:\s*'PO number pre-filled'/);
  });

  it('editing inquiry customerPoTenderNo after SalesOrderRelease.poNumber exists never produces a pre-fill overwrite', () => {
    const release = { poNumber: 'PO-ORDER-FINAL', events: [{ action: 'STARTED' }, { action: 'SAVE_PO' }] };
    const editedInquiry = {
      inquiryId: 'inq_1',
      inquiryNumber: 'INQ26-00050',
      commercialMetadata: { customerPoTenderNo: 'PO-RFQ-EDITED' },
    };
    const next = resolveInitialPoPrefill(release.poNumber, release.events, editedInquiry);
    assert.equal(next, null);
    assert.equal(release.poNumber, 'PO-ORDER-FINAL');
  });
});
