import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildTdsSheet, type TdsCableInput } from '../../domain/tds/tdsSheetModel';
import { TdsDocument } from './TdsDocument';
import { buildTdsHtmlDocument } from './tdsPrint';
import { crossSectionSvgMarkup } from './tdsDiagrams';

const cable: TdsCableInput = {
  materialNumber: '10000654',
  description: 'Cu / PVC / PVC 0.6/1 kV 1X95 mm2 RMC IEC 60502-1',
  voltage: '0.6/1 kV',
  conductor: 'Copper',
  conductorSize: '95',
  cores: '1',
  insulation: 'PVC',
  sheath: 'PVC',
  standard: 'IEC 60502-1',
  diameterMm: 18.2,
  weightKgKm: 1078,
  approvalStatus: 'IMPORTED',
};
const issuedOn = new Date(2026, 10, 24);
const html = (c: TdsCableInput) => renderToStaticMarkup(React.createElement(TdsDocument, { sheet: buildTdsSheet(c, { issuedOn }) }));

describe('TdsDocument — structure of the printed sheet (reference layout)', () => {
  const markup = html(cable);

  it('has the header branding, title, category, document metadata and material number', () => {
    assert.match(markup, /<img class="tds-logo" src="\/brand\/energya-cables-logo-white\.png" alt="Energya Cables"/);
    assert.match(markup, /<svg class="tds-wordmark"[^>]*aria-label="Elsewedy Helal"[^>]*data-wordmark="elsewedy-helal"/);
    assert.match(markup, />TECHNICAL DATA SHEET</);
    assert.match(markup, />LOW VOLTAGE POWER CABLE</);
    assert.match(markup, /Document:<\/b> TDS-10000654/);
    assert.match(markup, /Rev\.<\/b> 00/);
    assert.match(markup, /Issued:<\/b> 24\/11\/2026/);
    assert.match(markup, /Material no\.:<\/b> 10000654/);
  });

  it('shows the designation, voltage, key spec bullets and the numbered layer legend', () => {
    assert.match(markup, />NYY</);
    assert.match(markup, />0\.6\/1 \(1\.2\) kV</);
    for (const spec of ['Copper Conductor', 'PVC Insulation', 'PVC Sheath', 'IEC 60502-1']) assert.ok(markup.includes(spec), spec);
    assert.match(markup, /<span class="n">1<\/span>Copper Conductor/);
    assert.match(markup, /<span class="n">3<\/span>PVC Sheath/);
  });

  it('contains every structured section and table', () => {
    for (const heading of ['GENERAL INFORMATION', 'CONSTRUCTION', 'TESTS', 'CABLE MARKING', 'PACKING', 'SHEATHING MATERIAL / COLOR', 'ELECTRICAL DATA', 'SPECIFICATIONS']) {
      assert.ok(markup.includes(`<h2>${heading}</h2>`), heading);
    }
    assert.match(markup, /Prepared By:/);
    assert.match(markup, /Energya Technical Office/);
    assert.match(markup, /24 \/ 11 \/ 2026/);
    assert.match(markup, /ENERGYA CABLES · ELSEWEDY HELAL/);
    assert.match(markup, /POWERING CONNECTIONS\. ENERGIZING GENERATIONS\./);
  });

  it('renders the cut-away and cross-section diagram as inline SVG with numbered call-outs', () => {
    assert.match(markup, /<svg[^>]+aria-label="Cable cut-away and cross-section"/);
    assert.match(markup, />ENERGYA POWER CABLES</);
    for (const n of ['1', '2', '3']) assert.match(markup, new RegExp(`font-weight="700"[^>]*>${n}</text>`));
  });

  it('NEVER shows a customer name, "Prepared for" pill or customer logo', () => {
    assert.doesNotMatch(markup, /Prepared for/i);
    assert.doesNotMatch(markup, /customer-logos|customerBrands|customer logo/i);
    assert.equal((markup.match(/<img/g) || []).length, 1, 'only the Energya logo image');
  });

  it('matches the reference electrical + specification values', () => {
    assert.match(markup, /<td>1 X 95<\/td><td>0\.193<\/td><td>0\.231<\/td>/);
    assert.match(markup, /<td>1 X 95<\/td><td>18\.2<\/td><td>1078<\/td><td>275<\/td><td>—<\/td><td>wooden drum<\/td>/);
  });
});

describe('TdsDocument — Elsewedy Helal wordmark', () => {
  it('is drawn as vector strokes in the header band (no font needed), white letters with orange accents', () => {
    const markup = html(cable);
    const head = markup.slice(markup.indexOf('<header class="tds-head">'), markup.indexOf('</header>'));
    const svg = head.slice(head.indexOf('<svg class="tds-wordmark"'));
    const strokes = svg.match(/<path d="M[^"]+" stroke="#[0-9a-f]{6}"/g) || [];
    assert.ok(strokes.length >= 20, 'every letter is drawn');
    assert.ok(svg.includes('stroke="#ffffff"') && svg.includes('stroke="#f08a24"'));
    assert.doesNotMatch(svg, /<text/, 'no text element, so no font dependency');
  });
});

describe('TdsDocument — DRAFT notice', () => {
  it('is shown while the cable is not approved by the Technical Office, hidden once approved', () => {
    assert.match(html(cable), /DRAFT — calculated values pending Technical Office review/);
    assert.doesNotMatch(html({ ...cable, approvalStatus: 'APPROVED' }), /DRAFT/);
  });
});

describe('TDS print document and diagrams', () => {
  it('is a standalone one-page A4 document with print colour adjustment', () => {
    const doc = buildTdsHtmlDocument(buildTdsSheet(cable, { issuedOn }), 'https://app.example.com/brand/energya-cables-logo.svg');
    assert.match(doc, /^<!doctype html>/);
    assert.match(doc, /@page \{ size: A4 portrait; margin: 0; \}/);
    assert.match(doc, /print-color-adjust: exact/);
    assert.match(doc, /<title>TDS-10000654 Rev 00<\/title>/);
    assert.match(doc, /src="https:\/\/app\.example\.com\/brand\/energya-cables-logo\.svg"/);
    assert.equal((doc.match(/class="tds-page"/g) || []).length, 1);
  });

  it('cross-section SVG is valid markup built from numbers only (no free text interpolated)', () => {
    const sheet = buildTdsSheet({ ...cable, description: 'Cu / XLPE/CWS/SWA / MDPE 6/10 kV 3X120 mm2 IEC 60502-2', cores: '3', conductorSize: '120', voltage: '6/10 kV', approvalStatus: 'APPROVED' });
    const svg = crossSectionSvgMarkup(sheet.payload, sheet.physical, 'x');
    assert.match(svg, /^<svg[^>]+viewBox="-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+"/);
    assert.ok((svg.match(/<circle/g) || []).length > 20, 'wires and cores are drawn');
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  });
});

describe('TDS wiring (static)', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), 'src', rel), 'utf8');

  it('the Excel TDS export is gone and replaced by the PDF viewer', () => {
    const viewer = read('components/inquiry-quotation/VipCommercialOfferDocumentViewer.tsx');
    assert.doesNotMatch(viewer, /xlsx|XLSX|handleDownloadTdsExcel|Download TDS \(Excel/);
    assert.match(viewer, /<TdsMultiDocumentPanel /);
    assert.doesNotMatch(viewer, /Prepared for/i);
    const panel = read('components/tds/TdsMultiDocumentPanel.tsx');
    assert.match(panel, /Download All TDS/);
    assert.match(panel, /<TdsViewerModal /);
    assert.match(panel, /fetchTdsPdf\(/);
  });

  it('lists one TDS per distinct cable, in line order', async () => {
    const { tdsDocumentItems } = await import('./TdsMultiDocumentPanel');
    const items = tdsDocumentItems([
      { materialNumber: '10009489', cableDescription: 'A', lineNumber: 1 },
      { materialNumber: '', cableDescription: 'custom', lineNumber: 2 },
      { materialNumber: '10009488', cableDescription: 'B', lineNumber: 3 },
      { materialNumber: '10009489', cableDescription: 'A', lineNumber: 4 },
    ]);
    assert.deepEqual(
      items.map((i) => [i.materialNumber, i.lineNumbers]),
      [
        ['10009489', [1, 4]],
        ['10009488', [3]],
      ]
    );
  });

  it('the TDS routes delegate access to the TDS service and map product data through an allow-list', () => {
    const routes = read('server/tds/tdsRoutes.ts');
    assert.match(routes, /loadTdsCableInputForActor/);
    assert.match(routes, /loadTdsSheetForActor/);
    assert.match(routes, /tds\.pdf/);
    const service = read('server/tds/tdsService.ts');
    assert.match(service, /canViewTds\(/);
    for (const forbidden of ['bomLines', 'materialCost', 'sellingPrice', 'customerName', 'rawMaterial']) {
      assert.equal(service.includes(forbidden), false, forbidden);
      assert.equal(routes.includes(forbidden), false, forbidden);
    }
    const legacy = read('server/cableAuthorityRoutes.ts');
    assert.equal(legacy.includes("'/:materialNumber/tds'"), false, 'one TDS route, in tdsRoutes.ts');
  });
});
