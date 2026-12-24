import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  calculateInquiryCompleteness,
  customerCableTypeLabel,
  customerCoresSizeLabel,
  customerBannerIdentity,
  customerInquiryPresentationTabs,
  customerLineQuantityMeters,
  customerLineUnitLabel,
  inquiryCuttingDrumsWorkspace,
  isCustomerCuttingDrumsTab,
  lineHasV2SnapshotLineage,
  presentationTabFromWorkspace,
  resolveInquiryLifecycleSteps,
  resolveInquiryV2TabBridges,
  shouldMountInquiryV2BridgeInCutting,
  shouldMountInquiryV2BridgeInPacking,
  shouldRenderV2EngineChrome,
  snapshotConflictLabel,
  v2EngineSectionsForBridgeTab,
  workspaceTabForPresentation,
} from './customerInquiryDetailPresentation';
import type { CommercialInquiryLineDto } from '../../services/commercialInquiryApiService';
import { resolveInquiryLineDrumsQuantity } from '../../services/commercialInquiryApiService';
import type { InquiryWorkspaceTab } from '../inquiry-quotation/inquiryWorkspaceTabs';

describe('customerInquiryDetailPresentation', () => {
  it('groups drums and cutting into Cutting & Drums and keeps costing', () => {
    const tabs = customerInquiryPresentationTabs([
      { id: 'overview', label: 'Overview' },
      { id: 'lines', label: 'Cables', count: 3 },
      { id: 'costing', label: 'Costing' },
      { id: 'drum_plan', label: 'Drums' },
      { id: 'cutting', label: 'Cutting' },
      { id: 'container_study', label: 'Container Study' },
      { id: 'documents', label: 'Documents', count: 2 },
      { id: 'quotation', label: 'Quotation', count: 0 },
      { id: 'activity', label: 'Activity' },
    ]);
    assert.deepEqual(
      tabs.filter((tab) => !tab.overflow).map((tab) => tab.id),
      ['lines', 'cutting_drums', 'container_study', 'documents', 'costing', 'activity']
    );
    assert.equal(tabs.find((tab) => tab.id === 'lines')?.count, 3);
    assert.equal(tabs.find((tab) => tab.id === 'quotation')?.overflow, true);
    const withQuotation = customerInquiryPresentationTabs([
      { id: 'lines', label: 'Cables', count: 1 },
      { id: 'quotation', label: 'Quotation', count: 1 },
    ]);
    assert.equal(withQuotation.find((tab) => tab.id === 'quotation')?.overflow, false);
    const withVersions = customerInquiryPresentationTabs([
      { id: 'lines', label: 'Cables', count: 1 },
      { id: 'history', label: 'Versions', count: 2 },
    ]);
    assert.deepEqual(withVersions.find((tab) => tab.id === 'history'), { id: 'history', label: 'Versions', count: 2 });
    assert.equal(tabs.find((tab) => tab.id === 'overview')?.overflow, true);
  });

  it('maps presentation tabs back to existing workspace modules', () => {
    assert.equal(workspaceTabForPresentation('cutting_drums'), 'drum_plan');
    assert.equal(workspaceTabForPresentation('lines'), 'lines');
    assert.equal(presentationTabFromWorkspace('cutting'), 'cutting_drums');
    assert.equal(presentationTabFromWorkspace('drum_plan'), 'cutting_drums');
    assert.equal(workspaceTabForPresentation('history'), 'history');
    assert.equal(presentationTabFromWorkspace('history'), 'history');
    assert.equal(isCustomerCuttingDrumsTab('drum_plan'), true);
    assert.equal(isCustomerCuttingDrumsTab('container_study' as InquiryWorkspaceTab), false);
  });

  it('banner follows the lifecycle: Inquiry, then Quotation, then Sales Order', () => {
    const quotations = [{ quotationNumber: 'QUO26-00004', versionNo: 1, status: 'ACCEPTED' }];
    const draft = customerBannerIdentity({ inquiryNumber: 'INQ-20260914-001', status: 'DRAFT', versionNo: 1 });
    assert.equal(draft.title, 'Inquiry / INQ-20260914-001');
    assert.equal(draft.breadcrumbLeaf, 'Inquiry');
    assert.equal(draft.secondaryRef, null);
    const approved = customerBannerIdentity({ inquiryNumber: 'INQ-20260914-001', status: 'QUOTED', versionNo: 1, quotations, commercialMetadata: { portalLifecycle: 'ACCEPTED' } });
    assert.equal(approved.title, 'Quotation / QUO26-00004');
    assert.equal(approved.secondaryRef, 'Inquiry Ref: INQ-20260914-001');
    const ordered = customerBannerIdentity({
      inquiryNumber: 'INQ-20260914-001',
      status: 'QUOTED',
      versionNo: 1,
      quotations,
      commercialMetadata: { portalLifecycle: 'ACCEPTED', releasedSalesOrderId: 'so-1', salesOrderNumber: 'SO26-00001' },
    });
    assert.equal(ordered.title, 'Sales Order / SO26-00001');
    assert.equal(ordered.breadcrumbLeaf, 'Sales Order');
    assert.equal(ordered.secondaryRef, 'Quotation Ref: QUO26-00004 · Inquiry Ref: INQ-20260914-001');
  });

  it('the Order step is done once the Sales Order is created', () => {
    const steps = resolveInquiryLifecycleSteps({ status: 'QUOTED', commercialMetadata: { portalLifecycle: 'ACCEPTED', releasedSalesOrderId: 'so-1' } });
    assert.deepEqual(steps.map((step) => step.state), ['complete', 'complete', 'complete', 'current']);
    const approvedOnly = resolveInquiryLifecycleSteps({ status: 'QUOTED', commercialMetadata: { portalLifecycle: 'ACCEPTED' } });
    assert.deepEqual(approvedOnly.map((step) => step.state), ['complete', 'complete', 'current', 'upcoming']);
  });

  it('derives type, cores x size, quantity and unit from real line data', () => {
    const line = {
      id: 'l1',
      lineNumber: 1,
      cableDescription: 'Cu / XLPE / LSHF Power Cable 1C x 150 mm²',
      requestedQuantity: 9,
      requestedLengthMeters: 5000,
      quantityUom: 'M',
    } as CommercialInquiryLineDto;
    assert.equal(customerCableTypeLabel(line), 'Power Cable');
    assert.equal(customerCoresSizeLabel(line), '1C x 150 mm²');
    assert.equal(customerLineQuantityMeters(line), 5000);
    assert.equal(customerLineUnitLabel(line), 'm');
  });
});

const INQ26_06065_LINES: CommercialInquiryLineDto[] = [
  {
    id: 'l1',
    lineNumber: 1,
    cableDescription: 'INQ26-06065 line 1',
    requestedQuantity: 6,
    requestedLengthMeters: 4650,
    drumSchedule: {
      cableTolerancePercent: 1,
      rows: [
        { drumCode: 'EWD220', noOfDrums: 3, cuttingLengthM: 800, drumTolerancePercent: 1 },
        { drumCode: 'EWD220', noOfDrums: 3, cuttingLengthM: 750, drumTolerancePercent: 1 },
      ],
    },
  },
  {
    id: 'l2',
    lineNumber: 2,
    cableDescription: 'INQ26-06065 line 2',
    requestedQuantity: 1,
    requestedLengthMeters: 800,
    drumSchedule: {
      cableTolerancePercent: 1,
      rows: [{ drumCode: 'EWD220', noOfDrums: 1, cuttingLengthM: 800, drumTolerancePercent: 1 }],
    },
  },
  {
    id: 'l3',
    lineNumber: 3,
    cableDescription: 'INQ26-06065 line 3',
    requestedQuantity: 8,
    requestedLengthMeters: 8600,
    drumSchedule: {
      cableTolerancePercent: 1,
      rows: [
        { drumCode: 'EWD220', noOfDrums: 5, cuttingLengthM: 1000, drumTolerancePercent: 1 },
        { drumCode: 'EWD220', noOfDrums: 3, cuttingLengthM: 1200, drumTolerancePercent: 1 },
      ],
    },
  },
];

describe('customer Cutting & Drums workspace', () => {
  it('CASE A INQ26-06065: one combined workspace, packing once, 15 drums, no V2 chrome without snapshot', () => {
    const presentationTab = workspaceTabForPresentation('cutting_drums');
    const workspace = inquiryCuttingDrumsWorkspace({ isCustomer: true, tab: presentationTab });
    assert.equal(workspace.showPackingTable, true);
    assert.equal(workspace.showCuttingWorkbench, true);
    assert.deepEqual(workspace.v2BridgeTabs, ['cutting_drums']);
    assert.equal(workspace.v2BridgeTabs.length, 1);
    assert.equal(workspace.v2BridgeTabs.includes('drums') && workspace.v2BridgeTabs.includes('cutting'), false);
    assert.equal(shouldMountInquiryV2BridgeInPacking(workspace), true);
    assert.equal(shouldMountInquiryV2BridgeInCutting(workspace), false);
    assert.equal(
      shouldMountInquiryV2BridgeInPacking(workspace) && shouldMountInquiryV2BridgeInCutting(workspace),
      false
    );

    const totalDrums = INQ26_06065_LINES.reduce((sum, line) => sum + resolveInquiryLineDrumsQuantity(line), 0);
    assert.equal(INQ26_06065_LINES.length, 3);
    assert.equal(totalDrums, 15);

    // InquiryDrumsTable was an orphaned component (rc6 cleanup); the packing table lives in DrumSelectionWorkflowPanel.

    const noSnapshotLine = { v2CurrentSnapshotId: null, snapshots: [] };
    assert.equal(lineHasV2SnapshotLineage(noSnapshotLine), false);
    assert.equal(
      shouldRenderV2EngineChrome({ workflowChannel: 'V2_CONFIGURATION', line: noSnapshotLine }),
      false
    );
    assert.equal(snapshotConflictLabel({ snapshots: [] }), null);
  });

  it('CASE B genuine V2 snapshot: V2 UI available as one section on customer Cutting & Drums', () => {
    const workspace = inquiryCuttingDrumsWorkspace({ isCustomer: true, tab: 'drum_plan' });
    assert.deepEqual(workspace.v2BridgeTabs, ['cutting_drums']);
    assert.equal(workspace.v2BridgeTabs.length, 1);
    assert.equal(workspace.showPackingTable, true);
    assert.equal(workspace.showCuttingWorkbench, true);
    assert.equal(shouldMountInquiryV2BridgeInPacking(workspace), true);
    assert.equal(shouldMountInquiryV2BridgeInCutting(workspace), false);
    assert.deepEqual(v2EngineSectionsForBridgeTab('cutting_drums'), {
      showCosting: false,
      showCutting: true,
      showDrums: true,
    });

    const snapLine = {
      v2CurrentSnapshotId: 'snap-1',
      snapshots: [
        {
          snapshotId: 'snap-1',
          versionNo: 1,
          inquiryLineId: 'l1',
          cableMaterialNumber: '10009487',
          itemCode: null,
          customerCode: null,
          validationStatus: 'VALID',
          flowState: 'READY',
          engineeringStatus: 'OK',
          summaryDescription: null,
          catalogSource: 'MASTER',
          catalogAuthoritative: true,
          bomGovernanceBlocked: false,
          unresolvedBomConflictCount: 0,
          capturedAt: '2026-09-24T00:00:00.000Z',
        },
      ],
    };
    assert.equal(lineHasV2SnapshotLineage(snapLine), true);
    assert.equal(shouldRenderV2EngineChrome({ workflowChannel: 'V2_CONFIGURATION', line: snapLine }), true);
    assert.equal(lineHasV2SnapshotLineage({ v2CurrentSnapshotId: null, snapshots: [{}] }), true);
    assert.equal(
      snapshotConflictLabel({
        snapshots: [{ bomGovernanceBlocked: true, unresolvedBomConflictCount: 2 }],
      }),
      'BOM governance blocked — 2 unresolved conflict(s) (incl. BOM 81 when applicable).'
    );
  });

  it('never mounts both drums and cutting V2 bridges for customer Cutting & Drums', () => {
    for (const tab of ['drum_plan', 'cutting'] as const) {
      const bridges = resolveInquiryV2TabBridges({ isCustomer: true, tab });
      assert.equal(bridges.length, 1);
      assert.deepEqual(bridges, ['cutting_drums']);
      assert.equal(bridges.includes('drums'), false);
      assert.equal(bridges.includes('cutting'), false);
    }
  });

  it('does not show V2 Engine chrome from workflowChannel === V2_CONFIGURATION alone', () => {
    assert.equal(
      shouldRenderV2EngineChrome({
        workflowChannel: 'V2_CONFIGURATION',
        line: { v2CurrentSnapshotId: null, snapshots: [] },
      }),
      false
    );
    assert.equal(
      snapshotConflictLabel({ snapshots: [] }),
      null
    );
  });

  it('static: CommercialInquiryDetail no longer dual-mounts customer V2 bridges', () => {
    const detailPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../inquiry-quotation/CommercialInquiryDetail.tsx'
    );
    const src = readFileSync(detailPath, 'utf8');
    assert.equal(src.includes('isCustomer && isCustomerCuttingDrumsTab(tab)'), false);
    assert.equal(src.includes('tab="drums"'), false);
    const bridgeMounts = src.match(/<InquiryV2TabBridge/g) || [];
    assert.equal(bridgeMounts.length, 2);
    assert.match(src, /shouldMountInquiryV2BridgeInPacking/);
    assert.match(src, /shouldMountInquiryV2BridgeInCutting/);
    assert.equal((src.match(/tab=\{v2CuttingDrumsBridgeTab\}/g) || []).length, 1);
  });

  it('static: InquiryV2TabBridge gates V2 Engine chrome on snapshot lineage, not workflowChannel', () => {
    const bridgePath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../inquiry-quotation/InquiryV2TabBridge.tsx'
    );
    const src = readFileSync(bridgePath, 'utf8');
    assert.match(src, /shouldRenderV2EngineChrome/);
    assert.match(src, /v2EngineSectionsForBridgeTab/);
    assert.equal(src.includes('No V2 configuration snapshot saved for this line'), false);
    assert.match(src, /workflowChannel: inquiry\.workflowChannel/);
  });

  it('calculates inquiry completeness gauge percentage and label', () => {
    const emptyResult = calculateInquiryCompleteness(null, null);
    assert.equal(emptyResult.percentage, 0);
    assert.equal(emptyResult.filledCount, 0);
    assert.equal(emptyResult.totalCount, 6);

    const partialResult = calculateInquiryCompleteness(
      { lines: [{ id: '1' }] as any, projectName: 'Project Alpha' },
      {
        customerName: 'ELAND Cables',
        projectName: 'Project Alpha',
        requiredQuotationDate: '2026-11-20',
        destinationCountry: 'NL',
        copperPriceRate: 9200,
      }
    );
    // All 6 fulfilled
    assert.equal(partialResult.percentage, 100);
    assert.equal(partialResult.filledCount, 6);
    assert.equal(partialResult.label, '6 of 6 required');

    const fiveOfSix = calculateInquiryCompleteness(
      { lines: [], projectName: 'Project Alpha' },
      {
        customerName: 'ELAND Cables',
        projectName: 'Project Alpha',
        requiredQuotationDate: '2026-11-20',
        destinationCountry: 'NL',
        copperPriceRate: 9200,
      }
    );
    assert.equal(fiveOfSix.percentage, 83);
    assert.equal(fiveOfSix.filledCount, 5);
    assert.equal(fiveOfSix.label, '5 of 6 required');
  });

  it('resolves inquiry lifecycle steps correctly across draft, submitted, approved, order', () => {
    const draftSteps = resolveInquiryLifecycleSteps({ status: 'DRAFT' });
    assert.equal(draftSteps[0].state, 'current');
    assert.equal(draftSteps[1].state, 'upcoming');
    assert.equal(draftSteps[2].state, 'upcoming');
    assert.equal(draftSteps[3].state, 'upcoming');

    const submittedSteps = resolveInquiryLifecycleSteps({ status: 'SUBMITTED' });
    assert.equal(submittedSteps[0].state, 'complete');
    assert.equal(submittedSteps[1].state, 'current');
    assert.equal(submittedSteps[2].state, 'upcoming');
    assert.equal(submittedSteps[3].state, 'upcoming');

    const quotedSteps = resolveInquiryLifecycleSteps({ status: 'QUOTED' });
    assert.equal(quotedSteps[0].state, 'complete');
    assert.equal(quotedSteps[1].state, 'current');
    assert.equal(quotedSteps[2].state, 'upcoming');

    // Calculate keeps the version a Draft; Approve & Send to Sales makes it Submitted.
    const notSubmittedSteps = resolveInquiryLifecycleSteps({
      status: 'DRAFT',
      commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED' },
    });
    assert.equal(notSubmittedSteps[0].state, 'current');
    assert.equal(notSubmittedSteps[1].state, 'upcoming');
    const sentSteps = resolveInquiryLifecycleSteps({
      status: 'DRAFT',
      commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', submittedToSales: true },
    });
    assert.equal(sentSteps[0].state, 'complete');
    assert.equal(sentSteps[1].state, 'current');

    const acceptedLifecycleSteps = resolveInquiryLifecycleSteps({
      status: 'QUOTED',
      commercialMetadata: { portalLifecycle: 'ACCEPTED' },
    });
    assert.equal(acceptedLifecycleSteps[0].state, 'complete');
    assert.equal(acceptedLifecycleSteps[1].state, 'complete');
    assert.equal(acceptedLifecycleSteps[2].state, 'current');

    // Sent to Sales and the offer issued: Approved is current.
    const customerApprovedSteps = resolveInquiryLifecycleSteps({
      status: 'QUOTED',
      commercialMetadata: { portalLifecycle: 'NOT_SUBMITTED', submittedToSales: true },
      quotations: [{ status: 'SUBMITTED' }] as never,
    });
    assert.equal(customerApprovedSteps[1].state, 'complete');
    assert.equal(customerApprovedSteps[2].state, 'current');

    const approvedSteps = resolveInquiryLifecycleSteps({ status: 'APPROVED' });
    assert.equal(approvedSteps[0].state, 'complete');
    assert.equal(approvedSteps[1].state, 'complete');
    assert.equal(approvedSteps[2].state, 'current');
    assert.equal(approvedSteps[3].state, 'upcoming');

    const orderSteps = resolveInquiryLifecycleSteps({ status: 'ORDER_CREATED' });
    assert.equal(orderSteps[0].state, 'complete');
    assert.equal(orderSteps[1].state, 'complete');
    assert.equal(orderSteps[2].state, 'complete');
    assert.equal(orderSteps[3].state, 'current');
  });
});

describe('resolveVipJourneyStep', () => {
  it('walks Cables → Cutting → Offer → Contract → done', async () => {
    const { resolveVipJourneyStep } = await import('./customerInquiryDetailPresentation');
    const base = { lineCount: 0, calculated: false, lifecycle: 'OPEN', submittedToSales: false, ordered: false };
    assert.equal(resolveVipJourneyStep(base), 1);
    assert.equal(resolveVipJourneyStep({ ...base, lineCount: 2 }), 2);
    assert.equal(resolveVipJourneyStep({ ...base, lineCount: 2, calculated: true, lifecycle: 'NOT_SUBMITTED' }), 5);
    assert.equal(resolveVipJourneyStep({ ...base, lineCount: 2, calculated: true, lifecycle: 'ACCEPTED' }), 6);
    assert.equal(resolveVipJourneyStep({ ...base, submittedToSales: true }), 6);
    assert.equal(resolveVipJourneyStep({ ...base, ordered: true }), 7);
  });
});
