import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedTdsOfLine, approvedTdsOtherVersionNote } from './approvedCableTds';
import { ATTACHMENT_SOURCE_APPROVED_CABLE_TDS, lineHasEngineerTechnicalOffer } from './inquiryLineAttachments';

const versions = [
  { id: 'v1', cableMaterialNumber: 'M1', versionNo: 1, validTo: new Date('2026-01-01') },
  { id: 'v2', cableMaterialNumber: 'M1', versionNo: 2, validTo: null },
  { id: 'o1', cableMaterialNumber: 'M2', versionNo: 1, validTo: null },
];
const tds = (cableVersionId: string, cableMaterialNumber = 'M1') => ({ id: `tds-${cableVersionId}`, cableVersionId, cableMaterialNumber });

test('the approved TDS of the line version counts, not the one of the newest version', () => {
  const current = [tds('v1'), tds('v2')];
  assert.equal(approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: 'v1' }, versions, current).tds?.id, 'tds-v1');
  assert.equal(approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: 'v2' }, versions, current).tds?.id, 'tds-v2');
});

test('a line with no version uses the current version of its cable', () => {
  assert.equal(approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: null }, versions, [tds('v2')]).tds?.id, 'tds-v2');
  assert.equal(approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: null }, versions, [tds('v1')]).tds, null);
});

test('a TDS of another version does not cover the line, and the screen says which', () => {
  const choice = approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: 'v2' }, versions, [tds('v1')]);
  assert.equal(choice.tds, null);
  assert.equal(approvedTdsOtherVersionNote(choice), 'Approved TDS is for version 1; this line uses version 2');
  assert.equal(approvedTdsOtherVersionNote(approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: 'v1' }, versions, [tds('v1')])), null);
  assert.equal(approvedTdsOtherVersionNote(approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: 'v2' }, versions, [])), null);
});

test('when in doubt nothing counts: no cable, another cable, a version that is not of the line cable', () => {
  assert.equal(approvedTdsOfLine({ materialNumber: null, cableVersionId: 'v2' }, versions, [tds('v2')]).tds, null);
  assert.equal(approvedTdsOfLine({ materialNumber: 'M2', cableVersionId: 'o1' }, versions, [tds('v2')]).tds, null);
  assert.equal(approvedTdsOfLine({ materialNumber: 'M2', cableVersionId: 'v2' }, versions, [tds('v2')]).tds, null);
  assert.equal(approvedTdsOfLine({ materialNumber: 'M1', cableVersionId: 'v2' }, versions, [tds('v2', 'M2')]).tds, null);
});

test('coverage: an engineer upload or the approved TDS of the line version; a sheet the system attached does not count alone', () => {
  const offer = (source: string) => [{ kind: 'TECHNICAL_OFFER', source }];
  assert.equal(lineHasEngineerTechnicalOffer(offer('SYSTEM_TDS'), true), true);
  assert.equal(lineHasEngineerTechnicalOffer([], true), true);
  assert.equal(lineHasEngineerTechnicalOffer(offer('SYSTEM_TDS'), false), false);
  // The attachment alone proves nothing: the approval is read from the cable version.
  assert.equal(lineHasEngineerTechnicalOffer(offer(ATTACHMENT_SOURCE_APPROVED_CABLE_TDS), false), false);
  assert.equal(lineHasEngineerTechnicalOffer(offer('MANUAL_UPLOAD'), false), true);
});
