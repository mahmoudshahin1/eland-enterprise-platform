import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flowActorRoles } from './quotationFlow';
import { acceptStepFor, actorDepartments, chatPostViolation, mayResolveReturnRequest, requesterDepartment, resolutionViolation } from './quotationComments';

const roles = (...r: string[]) => flowActorRoles({ roles: r });

describe('R13-4 comments and return requests (rules)', () => {
  it('a comment is open to every internal reader, Planning included, general or directed', () => {
    for (const who of [roles('SALES_REPRESENTATIVE'), roles('TECHNICAL_OFFICE_ENGINEER'), roles('COSTING_USER'), roles('PROCUREMENT_USER'), roles('PLANNING_USER')]) {
      assert.equal(chatPostViolation(who, { type: 'COMMENT', toDepartment: null, reason: '', ownerDepartment: 'COSTING' }), null);
      assert.equal(chatPostViolation(who, { type: 'COMMENT', toDepartment: 'COSTING', reason: '', ownerDepartment: 'COSTING' }), null);
    }
  });

  it('a department in the flow asks the owner for a return, with a reason', () => {
    const to = roles('TECHNICAL_OFFICE_ENGINEER');
    assert.equal(chatPostViolation(to, { type: 'RETURN_REQUEST', toDepartment: null, reason: 'Core size', ownerDepartment: 'COSTING' }), null);
    assert.equal(chatPostViolation(to, { type: 'RETURN_REQUEST', toDepartment: 'COSTING', reason: 'Core size', ownerDepartment: 'COSTING' }), null);
    assert.equal(requesterDepartment(to, 'COSTING'), 'TECHNICAL_OFFICE');
  });

  it('negative: no reason, the owner itself, another department than the owner, a closed quotation, and Planning', () => {
    const to = roles('TECHNICAL_OFFICE_ENGINEER');
    assert.equal(chatPostViolation(to, { type: 'RETURN_REQUEST', toDepartment: null, reason: '  ', ownerDepartment: 'COSTING' })?.code, 'VALIDATION_FAILED');
    assert.equal(chatPostViolation(to, { type: 'RETURN_REQUEST', toDepartment: null, reason: 'x', ownerDepartment: 'TECHNICAL_OFFICE' })?.code, 'VALIDATION_FAILED');
    assert.equal(chatPostViolation(to, { type: 'RETURN_REQUEST', toDepartment: 'SALES', reason: 'x', ownerDepartment: 'COSTING' })?.code, 'VALIDATION_FAILED');
    assert.equal(chatPostViolation(to, { type: 'RETURN_REQUEST', toDepartment: null, reason: 'x', ownerDepartment: null })?.code, 'INVALID_STATE');
    assert.equal(chatPostViolation(roles('PLANNING_USER'), { type: 'RETURN_REQUEST', toDepartment: null, reason: 'x', ownerDepartment: 'COSTING' })?.code, 'FORBIDDEN');
  });

  it('only the owning department resolves; Planning never; an administrator speaks for every department', () => {
    assert.equal(mayResolveReturnRequest(roles('COSTING_USER'), 'COSTING'), true);
    assert.equal(mayResolveReturnRequest(roles('TECHNICAL_OFFICE_ENGINEER'), 'COSTING'), false);
    assert.equal(mayResolveReturnRequest(roles('PLANNING_USER'), 'COSTING'), false);
    assert.equal(mayResolveReturnRequest(roles('SYSTEM_ADMINISTRATOR'), 'COSTING'), true);
    assert.deepEqual(actorDepartments(roles('PLANNING_USER')), ['PLANNING']);
  });

  it('accept runs the matching formal step; decline needs a reason; a resolved request stays resolved', () => {
    assert.deepEqual(acceptStepFor('COSTING'), { kind: 'FLOW_ACTION', action: 'costing_return_to_technical_office' });
    assert.deepEqual(acceptStepFor('TECHNICAL_OFFICE'), { kind: 'FLOW_ACTION', action: 'return_to_sales' });
    assert.deepEqual(acceptStepFor('SALES'), { kind: 'COPY_TO_NEW_VERSION' });
    assert.equal(acceptStepFor('PROCUREMENT').kind, 'NONE');
    assert.equal(resolutionViolation('OPEN', 'DECLINE', ' ')?.code, 'VALIDATION_FAILED');
    assert.equal(resolutionViolation('OPEN', 'DECLINE', 'Not now'), null);
    assert.equal(resolutionViolation('OPEN', 'ACCEPT', ''), null);
    assert.equal(resolutionViolation('ACCEPTED', 'DECLINE', 'x')?.code, 'INVALID_STATE');
  });
});
