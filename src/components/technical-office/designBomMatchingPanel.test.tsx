import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TicketMatchingPanel, UploadedCablesCatalogPanel } from './DesignBomMatchingPanel';
import { CustomCableBomForm } from '../custom-cable/CustomCableBomForm';
import {
  buildCableSpecFromInquiryLine,
  designBomToCustomCablePrefill,
  rankDesignBomCandidates,
} from '../../domain/designBomCableMatch';
import type { RequestCableMatchDto, UploadedCableRowDto } from '../../services/customCableRequestApiService';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('T16, T17 & T19 — Uploaded Cables, Matching UI, and Start-from-match prefill', () => {
  it('Option 1 end-to-end: suggest -> differences explanation -> prefill Build Cable (CustomCableBomForm)', () => {
    const target = buildCableSpecFromInquiryLine({
      cableDescription: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 IEC 60502-1',
      bomCodes: ['RM-CU-001'],
    });
    const candidateInput = {
      id: 'dbom_10',
      materialNumber: '10099001',
      designation: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 IEC 60502-1',
      variant: '0',
      status: 'ACTIVE',
      diameterMm: 22.5,
      weightKgKm: 1200,
      items: [{ position: '10', rawMaterialCode: 'RM-CU-001', layerPart: 'Conductor', elementCount: 4 }],
    };
    const [ranked] = rankDesignBomCandidates(target, [candidateInput]);
    assert.ok(ranked);
    const prefill = designBomToCustomCablePrefill(candidateInput);

    const matchDto: RequestCableMatchDto = {
      id: 'match_1',
      inquiryLineId: 'line_1',
      source: 'DESIGN_BOM_IMPORT',
      designBomId: 'dbom_10',
      cableMasterMaterialNumber: '10099001',
      materialNumber: '10099001',
      designation: candidateInput.designation,
      variant: '0',
      designBomStatus: 'ACTIVE',
      matchScore: ranked.matchScore,
      matchPercent: ranked.matchPercent,
      matchedFields: ranked.matchedFields,
      status: 'LINKED',
      linkedByUserId: 'eng-1',
      linkedAt: '2026-12-14T00:00:00Z',
      bomItemCount: 1,
      prefill,
    };

    const panelHtml = renderToStaticMarkup(
      React.createElement(TicketMatchingPanel, {
        token: 'tok',
        requestId: 'req_1',
        canEdit: true,
        matches: [matchDto],
        onStartFromMatch: () => {},
        onNotice: () => {},
        onError: () => {},
      })
    );

    // Real score + matchedFields breakdown (never a bare percentage)
    assert.match(panelHtml, /Suggest matches/);
    assert.match(panelHtml, /Upload cable file \(single ticket\)/);
    assert.match(panelHtml, new RegExp(`${ranked.matchPercent}% match`));
    assert.match(panelHtml, /agreed ·/);
    assert.match(panelHtml, /Voltage/);
    assert.match(panelHtml, /Start from this match/);

    // T17: Pre-filling CustomCableBomForm from that match pre-populates form inputs
    const formHtml = renderToStaticMarkup(
      React.createElement(CustomCableBomForm, {
        requestId: 'req_1',
        requestNumber: 'TCR-2026-000010',
        initialMaterialNumber: '',
        initialPrefill: prefill,
        jwtToken: null,
        busy: false,
        onSave: () => {},
        onCancel: () => {},
      })
    );
    assert.match(formHtml, /value="10099001"/);
    assert.match(formHtml, /Pre-filled from matched cable 10099001/);
    assert.match(formHtml, /value="22\.5"/);
    assert.match(formHtml, /value="1200"/);
  });

  it('T16 Uploaded Cables screen renders status chips and reverse inquiry/ticket links', () => {
    const rows: UploadedCableRowDto[] = [
      {
        id: 'dbom_1',
        importBatchId: 'batch_1',
        materialNumber: '10099001',
        variant: '0',
        designation: 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2',
        type: 'CABLE',
        status: 'ACTIVE',
        sourceInquiryLineId: null,
        createdAt: '2026-12-14T00:00:00Z',
        itemCount: 3,
        attributes: { voltage: '0.6/1 kV' },
        statusChip: 'matched',
        linkedInquiries: [
          {
            matchId: 'match_1',
            matchStatus: 'LINKED',
            matchScore: 0.92,
            inquiryLineId: 'line_1',
            inquiryId: 'inq_1',
            inquiryNumber: 'INQ26-00100',
            lineNumber: 2,
            customerName: 'ELAND Cables',
            requestId: 'req_1',
            requestNumber: 'TCR-2026-000010',
          },
        ],
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(UploadedCablesCatalogPanel, {
        token: 'tok',
        initialRows: rows,
        onOpenTicket: () => {},
        onError: () => {},
      })
    );
    assert.match(html, /Uploaded Cables \/ DesignBOM Pool \(1\)/);
    assert.match(html, /10099001/);
    assert.match(html, /INQ26-00100 L2/);
    assert.match(html, /ELAND Cables/);
    assert.match(html, /TCR-2026-000010/);
  });

  it('VIP Custom Cables (items 21, 33): the workbench keeps the uploaded pool and builds through the inquiry build page', () => {
    const workbench = read('src/components/technical-office/TeDesignWorkbench.tsx');
    assert.match(workbench, /<UploadedCablesCatalogPanel/);
    assert.match(workbench, /<VipCustomCablesWorkspace/);
    assert.doesNotMatch(workbench, /requireMasterData/);
    // The build card starts the cable editor from the chosen match or from the parameters.
    const card = read('src/components/technical-office/vip-cables/VipCableBuildCard.tsx');
    assert.match(card, /initialPrefill=\{editor\.prefill\}/);
    assert.match(card, /<RematchResults/);
  });
});
