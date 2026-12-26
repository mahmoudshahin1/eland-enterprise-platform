import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SECTION_HEAD_NEEDS_TEAM, sectionHeadAssignRefusal, sectionHeadCableRefusal, sectionHeadQuotationRefusal, type SectionHeadTeam } from './technicalOfficeSectionHead';
import { availableFlowActions, planFlowTransition, type FlowState } from './quotationFlow';
import { cableImportDecisionGate } from './cableLibrary/cableImport';

const team: SectionHeadTeam = { teamIds: ['t1'], memberUserIds: ['head', 'eng'], regions: ['LOCAL'] };
const inBox = { holderUserId: null, marketRegion: 'LOCAL' };

describe('a Section Head acts for the own team only', () => {
  it('whose quotation it is: the holder decides, and in the box the region of the team', () => {
    assert.equal(sectionHeadQuotationRefusal(team, inBox), null);
    assert.equal(sectionHeadQuotationRefusal(team, { holderUserId: 'eng', marketRegion: 'EXPORT_AFRICA' }), null, 'held by the team, whatever its region');
    assert.match(sectionHeadQuotationRefusal(team, { holderUserId: 'x', marketRegion: 'LOCAL' })!, /engineer of another team/);
    for (const marketRegion of ['EXPORT_EUROPE', null]) assert.match(sectionHeadQuotationRefusal(team, { holderUserId: null, marketRegion })!, /yours is Local/);
    assert.match(sectionHeadQuotationRefusal({ ...team, regions: [] }, inBox)!, /no market region/);
  });
  it('to whom it goes, whose cables; without a team nothing', () => {
    assert.equal(sectionHeadAssignRefusal(team, inBox, 'eng'), null);
    assert.match(sectionHeadAssignRefusal(team, inBox, 'x')!, /own team/);
    assert.deepEqual([sectionHeadCableRefusal(team, 'eng'), sectionHeadCableRefusal(team, 'head')], [null, null]);
    for (const by of ['x', null]) assert.match(sectionHeadCableRefusal(team, by)!, /another team/);
    assert.deepEqual([sectionHeadQuotationRefusal(null, inBox), sectionHeadAssignRefusal(null, inBox, 'eng'), sectionHeadCableRefusal(null, 'eng')], [SECTION_HEAD_NEEDS_TEAM, SECTION_HEAD_NEEDS_TEAM, SECTION_HEAD_NEEDS_TEAM]);
  });
  it('the steps and the decision gate: the manager keeps everything, the right adds nothing else', () => {
    const state = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'eng' } as FlowState;
    const engineer = { technicalOffice: true } as Parameters<typeof availableFlowActions>[2];
    const manager = { technicalOffice: true, technicalOfficeManager: true } as typeof engineer;
    const plain = availableFlowActions(state, 'head', engineer);
    assert.equal(plain.includes('assign'), false);
    assert.deepEqual([...availableFlowActions(state, 'head', engineer, { sectionHeadRefusal: null })].sort(), [...plain, 'assign'].sort(), 'only Assign is added');
    assert.deepEqual(availableFlowActions(state, 'head', engineer, { sectionHeadRefusal: 'no' }), plain);
    assert.ok(availableFlowActions(state, 'm', manager).includes('assign'));
    const assign = (over: object) => planFlowTransition(state, { action: 'assign', actorUserId: 'head', roles: engineer, targetUserId: 'eng2', ...over } as Parameters<typeof planFlowTransition>[1]);
    assert.throws(() => assign({}), /Only the Technical Office manager/);
    assert.throws(() => assign({ sectionHeadRefusal: 'Not yours.' }), /Not yours/);
    assert.throws(() => assign({ sectionHeadRefusal: null, roles: {} }), /Only the Technical Office manager/, 'the mark on somebody who is not of the office is nothing');
    assert.equal(assign({ sectionHeadRefusal: null }).next.holderUserId, 'eng2');
    const gate = (roleCodes: string[], teamRefusal: string | null) => cableImportDecisionGate({ roleCodes, isSectionHead: true, teamRefusal }).allowed;
    assert.deepEqual([gate(['TECHNICAL_OFFICE_ENGINEER'], 'no'), gate(['TECHNICAL_OFFICE_ENGINEER'], null), gate(['TECHNICAL_OFFICE_MANAGER'], 'no')], [false, true, true]);
  });
});
