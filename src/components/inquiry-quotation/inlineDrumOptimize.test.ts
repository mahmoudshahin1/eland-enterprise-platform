import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INQUIRY_LINE_COLUMNS } from '../../services/inquiryFieldManifest';

const root = join(process.cwd(), 'src');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('Cable Lines: inline Total Length (VIP Calculate creates AUTO drums)', () => {
  it('drops the UOM column and keeps a single Total Length (m) column', () => {
    const ids = INQUIRY_LINE_COLUMNS.map((c) => c.id);
    assert.equal(ids.includes('quantityUom'), false);
    assert.equal(INQUIRY_LINE_COLUMNS.filter((c) => c.label === 'UOM').length, 0);
    const total = INQUIRY_LINE_COLUMNS.find((c) => c.id === 'requestedLengthMeters');
    assert.equal(total?.label, 'Total Length (m)');
    assert.equal(total?.defaultVisible, true);
  });

  it('selecting a cable adds the line immediately — no nested Cutting Length and Drum Selection popup', () => {
    const modal = read('components/common/CableSearchSelectModal.tsx');
    assert.doesNotMatch(modal, /Cutting Length and Drum Selection/);
    assert.doesNotMatch(modal, /DrumSelectionWorkflowPanel/);
    assert.doesNotMatch(modal, /pendingCable/);
    assert.match(modal, /const selectCable = /);
    assert.match(modal, /onSelectItem\(\{/);
    assert.match(modal, /onClose\(\);/);
  });

  it('the Cable Lines row renders a numeric Total Length input without a per-line Auto-optimize button (UX-1c)', () => {
    const detail = read('components/inquiry-quotation/CommercialInquiryDetail.tsx');
    assert.doesNotMatch(detail, /aria-label="Auto-optimize drums"/);
    assert.doesNotMatch(detail, /autoOptimizeCommercialDrumSchedule\(/);
    assert.match(detail, /Total length in metres for line/);
    assert.match(detail, /CONFIRMED · \{drumCountLabel\(confirmedDrums\)\}/);
    assert.match(detail, /case 'requestedLengthMeters':\s+return lineTotalLengthCell\(line\);/);
  });

  it('manual Cutting & Drums stays available and is pre-loaded with the line length', () => {
    const workflow = read('components/inquiry-quotation/InquiryDrumPlanWorkflow.tsx');
    assert.match(workflow, /initialTotalRequiredM=\{resolveInquiryLineTotalLengthMeters\(line\)\}/);
    const panel = read('components/common/DrumSelectionWorkflowPanel.tsx');
    assert.match(panel, /initialTotalRequiredM/);
    assert.match(panel, /Manual Selection/);
    assert.match(panel, /Automatic Optimization/);
  });

  it('the server exposes the auto-optimize route behind the drum optimization permission', () => {
    const routes = read('server/commercialRoutes.ts');
    assert.match(routes, /drum-schedule\/auto-optimize/);
    assert.match(routes, /assertCanUseDrumOptimization\(actor\)/);
    const repo = read('server/commercialRepository.ts');
    assert.match(repo, /assumeDefaultClearanceMm: DEFAULT_ASSUMED_CLEARANCE_MM/);
    assert.match(repo, /confirmInquiryDrumSchedule\(\s*inquiryId,\s*lineId,\s*\{ rows: built\.rows/);
  });
});
