/** The step line of a quotation page: the real path of the version, dates and working time, who has it now. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FlowEvent, FlowVersion } from '../../services/quotationFlowApiService';
import { flowRouteSteps, type FlowRouteInput } from './FlowRoute';

let n = 0;
const event = (toStage: string, createdAt: string, versionNo = 1): FlowEvent =>
  ({ id: `e${(n += 1)}`, versionNo, action: 'x', actionLabel: 'X', department: 'SALES', fromStage: null, toStage, toStatus: 'X', actorName: null, targetName: null, comment: null, answer: null, createdAt }) as FlowEvent;
const version = (versionNo: number, createdAt: string): FlowVersion => ({ id: `v${versionNo}`, inquiryNumber: 'QUO', versionNo, isCurrent: true, createdAt, stage: 'SALES', toStatus: 'RELEASED' }) as FlowVersion;
const flow = (over: Partial<FlowRouteInput>): FlowRouteInput => ({ versionNo: 1, stage: 'SALES', toStatus: 'RELEASED', holderName: null, stageEnteredAt: null, versions: [version(1, '2026-12-20T08:00:00Z')], events: [], ...over }) as FlowRouteInput;
const line = (f: FlowRouteInput, now = '2026-12-24T10:00:00Z') => flowRouteSteps(f, new Date(now)).map((s) => `${s.title}/${s.state}${s.note ? `/${s.note}` : ''}`);

describe('the step line of a quotation', () => {
  it('back with Sales: date and working time of each department, since when Sales has it', () => {
    const events = [event('SALES', '2026-12-24T07:15:00Z'), event('COSTING', '2026-12-23T08:00:00Z'), event('TECHNICAL_OFFICE', '2026-12-21T20:00:00Z'), event('TECHNICAL_OFFICE', '2026-12-21T08:00:00Z')];
    assert.deepEqual(line(flow({ events })), ['Sales/done/20 Dec · 1 d', 'Technical Office/done/21 Dec · 2 d', 'Costing/done/23 Dec · 23.3 h', 'Sales/now/since 24 Dec, 09:15']);
  });

  it('a second version counts from its own start, not from the first version', () => {
    const f = flow({
      versionNo: 2,
      stage: 'TECHNICAL_OFFICE',
      toStatus: 'IN_PROGRESS',
      holderName: 'Karim Adel',
      versions: [version(2, '2026-12-22T08:00:00Z'), version(1, '2026-12-01T08:00:00Z')],
      created: { at: '2026-12-01T08:00:00Z', byName: null, byEmail: null },
      events: [event('TECHNICAL_OFFICE', '2026-12-22T10:00:00Z', 2), event('CLOSED', '2026-12-22T08:00:00Z'), event('TECHNICAL_OFFICE', '2026-12-02T08:00:00Z')],
    });
    assert.deepEqual(line(f), ['Sales/done/22 Dec · 2 h', 'Technical Office/now/Karim Adel · since 22 Dec, 12:00', 'Costing/todo', 'Sales/todo']);
  });

  it('returned to Sales shows the return and what is still ahead', () => {
    const events = [event('TECHNICAL_OFFICE', '2026-12-21T08:00:00Z'), event('SALES', '2026-12-22T08:00:00Z')];
    assert.deepEqual(line(flow({ toStatus: 'RETURNED_TO_SALES', events })).map((s) => s.split('/').slice(0, 2).join('/')), [
      'Sales/done',
      'Technical Office/done',
      'Sales/now',
      'Technical Office/todo',
      'Costing/todo',
      'Sales/todo',
    ]);
  });

  it('many rounds stay on one line: earlier rounds are added to the last one, a past Procurement question to none', () => {
    const at = (d: number, h = 8) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00Z`;
    const events = [event('TECHNICAL_OFFICE', at(13)), event('SALES', at(14)), event('TECHNICAL_OFFICE', at(15)), event('PROCUREMENT', at(16)), event('TECHNICAL_OFFICE', at(17)), event('COSTING', at(20)), event('TECHNICAL_OFFICE', at(21)), event('COSTING', at(22)), event('SALES', at(23))];
    const got = line(flow({ versions: [version(1, at(10))], events }));
    assert.equal(got.length, 4);
    assert.match(got[1], /^Technical Office\/done\/21 Dec · .* in 3 rounds$/);
    assert.match(got[3], /^Sales\/now\/since 23 Dec, 10:00$/);
  });

  it('Costing gives it back after other rounds: one Sales step, and the round the Technical Office is in', () => {
    const at = (d: number) => `2026-12-${d}T08:00:00Z`;
    const events = [event('TECHNICAL_OFFICE', at(13)), event('SALES', at(14)), event('TECHNICAL_OFFICE', at(15)), event('COSTING', at(20)), event('TECHNICAL_OFFICE', at(21))];
    const got = line(flow({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', versions: [version(1, at(10))], events }));
    assert.deepEqual(got.map((s) => s.split('/').slice(0, 2).join('/')), ['Sales/done', 'Costing/done', 'Technical Office/now', 'Costing/todo', 'Sales/todo']);
    assert.match(got[2], /round 3$/);
  });

  it('without recorded steps the stage alone draws the line, with no invented dates', () => {
    assert.deepEqual(line(flow({ versions: [] })), ['Sales/done', 'Technical Office/done', 'Costing/done', 'Sales/now']);
    assert.deepEqual(line(flow({ versions: [], stage: 'COSTING' })), ['Sales/done', 'Technical Office/done', 'Costing/now', 'Sales/todo']);
  });
});
