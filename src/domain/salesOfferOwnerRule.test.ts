import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SALES_OFFER_OWNER_NOT_COVERED,
  SALES_OFFER_OWNER_ONLY,
  salesOfferOwnerBlockedReason,
  salesOfferOwnerExempt,
  salesOfferOwnerRefusal,
  type SalesOfferOwnerStep,
} from './salesOfferOwnerRule';

/** B3 (Ehab, 19 Dec): Create draft, Price, Issue and Create Sales Order on a Sales quotation are the Sales owner's. */
describe('Sales offer owner rule (B3)', () => {
  const steps: SalesOfferOwnerStep[] = ['CREATE_DRAFT', 'PRICE', 'ISSUE', 'CREATE_SALES_ORDER'];
  const ownerUserIds = ['rep1'];
  const owner = { id: 'rep1', roles: ['SALES_REPRESENTATIVE'] };
  const otherRep = { id: 'rep2', roles: ['SALES_REPRESENTATIVE'] };
  const manager = { id: 'mgr', roles: ['SALES_MANAGER'] };
  const admin = { id: 'adm', role: 'System Administrator' };

  it('the owner takes every step', () => {
    for (const step of steps) assert.equal(salesOfferOwnerRefusal({ step, actor: owner, ownerUserIds }), null, step);
  });

  it('a Sales representative who does not own the quotation is refused every step, in words naming the step', () => {
    const words: Record<SalesOfferOwnerStep, RegExp> = {
      CREATE_DRAFT: /can create the offer draft\.$/,
      PRICE: /can price the offer\.$/,
      ISSUE: /can issue the offer\.$/,
      CREATE_SALES_ORDER: /can create the Sales Order\.$/,
    };
    for (const step of steps) {
      const refused = salesOfferOwnerRefusal({ step, actor: otherRep, ownerUserIds });
      assert.match(String(refused), /^Only the quotation's Sales owner or a Sales manager /, step);
      assert.match(String(refused), words[step], step);
    }
  });

  it('keeps the existing exceptions: a Sales manager and a system administrator act on a quotation they do not own', () => {
    for (const step of steps) {
      assert.equal(salesOfferOwnerRefusal({ step, actor: manager, ownerUserIds }), null, step);
      assert.equal(salesOfferOwnerRefusal({ step, actor: admin, ownerUserIds }), null, step);
    }
    assert.equal(salesOfferOwnerExempt({ role: 'sales-manager' }), true, 'roles are read the one way the app reads them');
    assert.equal(salesOfferOwnerExempt(otherRep), false);
    assert.equal(salesOfferOwnerExempt({ id: 'c', roles: ['COSTING_MANAGER', 'TECHNICAL_OFFICE_MANAGER'] }), false);
    assert.equal(salesOfferOwnerExempt(null), false);
  });

  it('anyone else, whatever their role, is refused unless they own it', () => {
    const costing = { id: 'c1', roles: ['COSTING_MANAGER'] };
    assert.match(String(salesOfferOwnerRefusal({ step: 'PRICE', actor: costing, ownerUserIds })), /Only the quotation's Sales owner/);
    assert.match(String(salesOfferOwnerRefusal({ step: 'ISSUE', actor: otherRep, ownerUserIds: [] })), /Only the quotation's Sales owner/, 'no owner: still refused');
  });

  it('never fails open: a person the server cannot name is refused, even a Sales manager', () => {
    for (const actor of [null, undefined, {}, { id: '', roles: ['SALES_MANAGER'] }, { id: null, roles: ['SYSTEM_ADMINISTRATOR'] }]) {
      assert.match(String(salesOfferOwnerRefusal({ step: 'CREATE_DRAFT', actor, ownerUserIds: [''] })), /could not tell who you are/);
    }
  });

  it('the screen line: the server reason when it refused, else nothing (not covered, allowed, or not said)', () => {
    assert.equal(salesOfferOwnerBlockedReason(null), null);
    assert.equal(salesOfferOwnerBlockedReason(undefined), null);
    assert.equal(salesOfferOwnerBlockedReason(SALES_OFFER_OWNER_NOT_COVERED), null);
    assert.equal(salesOfferOwnerBlockedReason({ applies: true, canAct: true, refusedReason: null }), null);
    assert.equal(salesOfferOwnerBlockedReason({ applies: false, canAct: false, refusedReason: 'x' }), null, 'an Eland (VIP) record keeps its steps');
    assert.equal(salesOfferOwnerBlockedReason({ applies: true, canAct: false, refusedReason: 'Sign in again.' }), 'Sign in again.');
    assert.equal(salesOfferOwnerBlockedReason({ applies: true, canAct: false, refusedReason: ' ' }), SALES_OFFER_OWNER_ONLY);
  });
});
