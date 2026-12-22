/** R13-11: the pure rules of the pilot Technical Office quotation screen (action order, status tone, classification, time in stage). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FlowAction } from '../../services/quotationFlowApiService';
import { PILOT_TABS, classificationLabel, isPilotTab, pilotActionGroups, pilotStatusTone, timeInStageText } from './techQuotePilotModel';

describe('R13-11 pilot action bar: one primary, the rest secondary, nothing the server did not list', () => {
  it('positive: Take is primary when it is open, then Resume, then Release', () => {
    assert.equal(pilotActionGroups(['take', 'assign']).primary, 'take');
    assert.equal(pilotActionGroups(['resume', 'return_to_box']).primary, 'resume');
    assert.equal(pilotActionGroups(['release', 'hold', 'return_to_box']).primary, 'release');
    assert.deepEqual(pilotActionGroups(['release', 'hold', 'return_to_box', 'reject']), { primary: 'release', secondary: ['return_to_box', 'hold'], reject: true });
  });
  it('positive: with none of those open, the first other allowed step becomes the primary one', () => {
    assert.deepEqual(pilotActionGroups(['return_to_box', 'assign']), { primary: 'assign', secondary: ['return_to_box'], reject: false });
    assert.deepEqual(pilotActionGroups(['hold']), { primary: 'hold', secondary: [], reject: false });
  });
  it('negative: a step the server did not list never appears; Reject alone is not promoted to primary', () => {
    const everything = pilotActionGroups(['hold']);
    assert.ok(![everything.primary, ...everything.secondary].includes('release'));
    assert.deepEqual(pilotActionGroups(['reject']), { primary: null, secondary: [], reject: true });
    assert.deepEqual(pilotActionGroups([]), { primary: null, secondary: [], reject: false });
  });
  it('negative: steps that belong to other departments are left out (the page does not handle them)', () => {
    const other: FlowAction[] = ['send_to_costing', 'costing_complete', 'procurement_reply'];
    assert.deepEqual(pilotActionGroups(other), { primary: null, secondary: [], reject: false });
  });
});

describe('R13-11 pilot header rules', () => {
  it('status tones: grey in the box, blue in progress, amber on hold or returned, green released, red rejected', () => {
    assert.equal(pilotStatusTone('IN_BOX'), 'neutral');
    assert.equal(pilotStatusTone('IN_PROGRESS'), 'info');
    assert.equal(pilotStatusTone('ON_HOLD'), 'warning');
    assert.equal(pilotStatusTone('RETURNED_TO_SALES'), 'warning');
    assert.equal(pilotStatusTone('RELEASED'), 'success');
    assert.equal(pilotStatusTone('REJECTED'), 'critical');
    assert.equal(pilotStatusTone('SOMETHING_NEW'), 'neutral');
  });
  it('classification: the server label, else the region name, else "Not classified"', () => {
    assert.equal(classificationLabel({ marketRegion: 'EXPORT_AFRICA', marketRegionLabel: 'Export Africa' }), 'Export Africa');
    assert.equal(classificationLabel({ marketRegion: 'EXPORT_EUROPE', marketRegionLabel: null }), 'Export Europe');
    assert.equal(classificationLabel({ marketRegion: 'LOCAL', marketRegionLabel: null }), 'Local');
    assert.equal(classificationLabel({ marketRegion: null, marketRegionLabel: null }), 'Not classified');
  });
  it('time in stage reads in minutes, hours or days; never negative; "—" when there is no start', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    assert.equal(timeInStageText(ago(20_000), now), 'just now');
    assert.equal(timeInStageText(ago(12 * 60_000), now), '12 min');
    assert.equal(timeInStageText(ago(5 * 3_600_000), now), '5 h');
    assert.equal(timeInStageText(ago(5 * 3_600_000 + 20 * 60_000), now), '5 h 20 min');
    assert.equal(timeInStageText(ago(24 * 3_600_000), now), '1 day');
    assert.equal(timeInStageText(ago(2 * 86_400_000 + 4 * 3_600_000), now), '2 days 4 h');
    assert.equal(timeInStageText(new Date(now.getTime() + 5 * 60_000).toISOString(), now), 'just now', 'a start time in the future is not shown as negative');
    assert.equal(timeInStageText(null, now), '—');
    assert.equal(timeInStageText('not a date', now), '—');
  });
  it('the five tabs, in order; anything else is not a pilot tab', () => {
    assert.deepEqual([...PILOT_TABS], ['cables', 'files', 'container', 'chat', 'history']);
    assert.equal(isPilotTab('history'), true);
    assert.equal(isPilotTab('tracker'), false);
  });
});
