import { offerAddressLines } from '../domain/commercialOfferTemplate';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import PDFDocument from 'pdfkit';
import {
  buildIssuedCommercialOfferDocument,
  grandTotalLabel,
  hydrateCommercialOfferDocument,
  offerDrumsText,
  shippingLabel,
  type IssuedCommercialOfferDocument,
} from '../domain/commercialOfferDocument';
import { layoutCableRow, layoutPartyCards, layoutTerms, layoutTotals, pdfKitMetrics, splitDescription } from './commercialOfferPdfLayout';
import { renderCommercialOfferPdf, renderCommercialOfferPdfWithGeometry } from './commercialOfferPdfRenderer';

const metrics = pdfKitMetrics(new PDFDocument({ size: 'A4', margin: 0 }));

const LONG = 'Cu / XLPE / LSHF 0.6/1 kV 1X35 mm2 RMC IEC 60502-1 with extra long wrapped description text for the row';
const CODE = 'Code: 10009489 · 2 Drums x 16604 m';
const DESCRIPTION_WIDTH = 162;
const numbers = [{ text: 'USD 17,498.91', width: 84 }];

export function threeCableOffer(): IssuedCommercialOfferDocument {
  const line = (n: number, description: string, qty: number) => ({
    lineNumber: n,
    itemDescription: `${description}\nCode: 1000948${n} · ${n} Drums x 16604 m`,
    moqKm: qty,
    quantityUom: 'KM',
    cuWeightKgPerKm: 297.59,
    alWeightKgPerKm: 0,
    unitSellingPrice: 17498.91,
    lineTotal: 17498.91 * qty,
  });
  return buildIssuedCommercialOfferDocument({
    quotationNumber: 'QUO26-00004',
    versionNo: 1,
    currency: 'USD',
    validUntil: new Date('2026-11-26T08:00:00.000Z'),
    issuedAt: new Date('2026-11-24T08:00:00.000Z'),
    incoterms: 'CIF',
    destination: 'NETHERLANDS / CIF / ROTTERDAM',
    paymentTerms: 'LC at sight',
    tolerancePercent: 5,
    copperBase: 13000,
    aluminiumBase: 2620,
    metalCurrency: 'USD',
    metalUnitBasis: 'per MT',
    financialOfferSnapshotId: 'fo-snap-layout',
    productsTotal: 1_049_934.57,
    shipmentTotal: 3100,
    grandTotal: 1_053_034.57,
    customerName: 'ELAND Cables',
    customerCountry: 'United Kingdom',
    contactPerson: 'Eng. David Smith',
    customerReference: 'INQ-26-11-000023',
    quotationOwner: 'Eng. Ahmed Hassan',
    ownerTitle: 'Export Sales Manager',
    ownerEmail: 'info@energyacables.com',
    ownerTelephone: '+20 2 2415 2371/2',
    ownerMobile: '+20 2 2415 2470',
    lines: [
      line(1, LONG, 20),
      line(2, 'Cu / XLPE / PVC 0.6/1 kV 3X120 mm2 SWA IEC 60502-1', 10),
      line(3, 'Al / XLPE / PVC 0.6/1 kV 4X185 mm2 IEC 60502-1 long wrapped description that needs two lines', 5),
    ],
  });
}

describe('Commercial offer PDF layout', () => {
  it('the Code line is the last description line and is split from the wrapped text', () => {
    assert.deepEqual(splitDescription(`${LONG}\n${CODE}`), { main: LONG, code: CODE });
    assert.deepEqual(splitDescription('Plain cable'), { main: 'Plain cable', code: '' });
  });

  it('cableRows_threeMultiLine_doNotOverlap: each row clears the one above and holds its Code line', () => {
    const descriptions = [`${LONG}\n${CODE}`, `Short cable\n${CODE}`, `${LONG} ${LONG}\n${CODE}`];
    let y = 200;
    const rows = descriptions.map((description) => {
      const row = layoutCableRow(metrics, y, description, DESCRIPTION_WIDTH, numbers);
      y = row.bottom;
      return row;
    });
    rows.forEach((row, i) => {
      assert.ok(row.mainHeight > 0 && row.codeText === CODE);
      assert.ok(row.mainTop + row.mainHeight <= row.codeTop, `row ${i}: Code line starts under the description`);
      assert.ok(row.codeBottom < row.bottom, `row ${i}: Code line sits above the row divider`);
      if (i > 0) assert.ok(rows[i - 1].bottom <= row.top, `row ${i - 1} ends before row ${i}`);
    });
    assert.ok(rows[0].height > rows[1].height, 'a wrapped description makes a taller row than a one-line one');
  });

  it('many different drum lengths wrap inside their own row, in the table and in the PDF', async () => {
    const drums = offerDrumsText(Array.from({ length: 14 }, (_, i) => ({ noOfDrums: i + 1, cuttingLengthM: 1465 - i * 35 })), { count: 0, metres: 0 });
    const description = `${LONG}\nCode: 10009489 · ${drums}`;
    const one = layoutCableRow(metrics, 200, `${LONG}\n${CODE}`, DESCRIPTION_WIDTH, numbers);
    const row = layoutCableRow(metrics, 200, description, DESCRIPTION_WIDTH, numbers);
    assert.ok(row.codeBottom - row.codeTop > 3 * (one.codeBottom - one.codeTop), 'the lengths take several lines');
    assert.ok(row.mainTop + row.mainHeight <= row.codeTop && row.codeBottom < row.bottom, 'under the description, above the divider');
    const offer = threeCableOffer();
    const { pageCount } = await renderCommercialOfferPdfWithGeometry({ ...offer, lines: offer.lines.map((l) => ({ ...l, itemDescription: description })) });
    assert.ok(pageCount <= 2, `pageCount ${pageCount}`);
  });

  it('totals_longShippingLabel: shipping clears the grand total bar and the bar holds its text', () => {
    const shipping = shippingLabel('CIF', 'NETHERLANDS / ROTTERDAM WITH A LONG PORT TERMINAL NAME');
    const grand = grandTotalLabel('CIF', 'NETHERLANDS / ROTTERDAM WITH A LONG PORT TERMINAL NAME');
    const { rows } = layoutTotals(
      metrics,
      500,
      [
        ['Grand Total (Products)', 'USD 349,978.19', false],
        [shipping, 'USD 3,100.00', false],
        [grand, 'USD 353,078.19', true],
      ],
      { x: 300, width: 267 }
    );
    const [products, ship, bar] = rows;
    assert.ok(ship.height > 16, 'the wrapped shipping label makes its row taller');
    assert.ok(ship.labelBottom <= ship.bottom, 'shipping text stays inside its row');
    assert.ok(ship.bottom <= bar.top, 'shippingBottom < grandTotalBarTop');
    assert.ok(products.bottom <= ship.top);
    assert.ok(bar.labelTop >= bar.top && bar.labelBottom <= bar.bottom, 'grandTotalTextBottom <= grandTotalBarBottom');
    assert.ok(bar.valueTop >= bar.top);
  });

  it('totals_labelsFitOneLine_whenTheyAreClean: the duplicate incoterm is gone', () => {
    assert.equal(grandTotalLabel('CIF', 'NETHERLANDS / CIF / ROTTERDAM'), 'Grand Total CIF NETHERLANDS / ROTTERDAM');
    assert.equal(shippingLabel('CIF', 'NETHERLANDS / CIF / ROTTERDAM'), 'Shipping (CIF NETHERLANDS / ROTTERDAM)');
    const { rows } = layoutTotals(
      metrics,
      500,
      [
        ['Grand Total (Products)', 'USD 349,978.19', false],
        [shippingLabel('CIF', 'NETHERLANDS / CIF / ROTTERDAM'), 'USD 3,100.00', false],
        [grandTotalLabel('CIF', 'NETHERLANDS / CIF / ROTTERDAM'), 'USD 353,078.19', true],
      ],
      { x: 300, width: 267 }
    );
    rows.forEach((row) => assert.ok(row.labelBottom - row.labelTop < 12, `${row.label} stays on one line`));
  });

  it('an empty address prints nothing, never "Not Set"', () => {
    assert.equal(offerAddressLines(null, ''), '');
    assert.equal(offerAddressLines('Not Set', null), '');
    assert.equal(offerAddressLines('Doncaster', null), 'Doncaster');
    assert.equal(offerAddressLines('Doncaster', 'United Kingdom'), 'Doncaster\nUnited Kingdom');
  });

  it('partyCards_greetingSignature: the signature block ends inside the card', () => {
    const offer = hydrateCommercialOfferDocument(threeCableOffer());
    const party = layoutPartyCards(metrics, {
      innerWidth: (595.28 - 2 * 28 - 12) / 3 - 16,
      customerName: offer.customer.customerName,
      destination: [offer.destination, offer.customer.country].join('\n'),
      attn: `Attn: ${offer.customer.contactPerson}`,
      reference: `Your Ref.: ${offer.customer.customerReference}`,
      greetingBody: offer.greeting.body,
      signOff: offer.greeting.signOff,
      signerName: offer.greeting.signerName,
      signerTitleAndCompany: `${offer.greeting.signerTitle}\n${offer.greeting.companyName}`,
    });
    assert.ok(party.greeting.bottom <= party.height);
    assert.ok(party.to.bottom <= party.height);
    assert.ok(party.greeting.bodyTop < party.greeting.signTop && party.greeting.signTop < party.greeting.titleTop);
  });
});

describe('Commercial offer PDF file', () => {
  it('renders three multi-line cables with a long incoterm label as a valid PDF', async () => {
    const pdf = await renderCommercialOfferPdf(threeCableOffer());
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(pdf.length > 5000);
  });
});

describe('Commercial offer PDF terms', () => {
  it('terms_threeCableOffer: all 12 clauses as cards on page 2, two side by side per row, no overlap, two pages', async () => {
    const { terms, pageCount } = await renderCommercialOfferPdfWithGeometry(threeCableOffer());
    assert.equal(terms.length, 12);
    assert.ok(pageCount <= 2, `pageCount ${pageCount}`);
    assert.ok(terms.every((slot) => slot.page === 1), 'the section stays together on page 2');
    assert.ok(terms[0].top < 100, `first clause starts near the top of page 2 (y=${terms[0].top})`);
    assert.ok(terms[0].right - terms[0].left > 500, 'the price adjustment clause takes the full width');
    // 2.2 | 2.3, 2.4 | 2.5 …: each pair shares a row, left card then right card.
    for (let i = 1; i + 1 < terms.length; i += 2) {
      const [l, r] = [terms[i], terms[i + 1]];
      assert.equal(l.top, r.top, `clauses ${i + 1} and ${i + 2} share a row`);
      assert.ok(l.right <= r.left, `clause ${i + 1} is left of clause ${i + 2}`);
      assert.ok(l.top >= terms[i - 1].bottom, `row of clause ${i + 1} starts below the row above`);
      assert.ok(l.top - terms[i - 1].bottom <= 40, `gap before clause ${i + 1} is ${l.top - terms[i - 1].bottom}pt`);
    }
    assert.ok(terms[11].top >= terms[10].bottom, 'the last clause sits below the last pair');
    assert.ok(terms[11].bottom <= 742, 'the last clause ends above the footer');
  });

  it('terms_veryLongClause: the section continues from the top margin of the next page, never mid-page', () => {
    const long = (n: number) => ({ code: n === 1 ? 'PRICE_ADJUSTMENT' : 'X', text: 'A very long clause sentence. '.repeat(120) });
    const layout = layoutTerms(metrics, [long(0), long(1), long(2), long(3)], {
      startY: 400,
      pageTop: 58,
      pageBottom: 742,
      width: 539,
      defsText: 'FP final price',
    });
    assert.equal(layout.startsOnNewPage, true);
    layout.placements.forEach((slot, i) => {
      // The card above in the same column (a full-width card belongs to both columns).
      const previous = layout.placements
        .slice(0, i)
        .reverse()
        .find((p) => p.fullWidth || slot.fullWidth || p.column === slot.column);
      if (previous && slot.page > previous.page) assert.equal(slot.top, 58, 'a continued clause starts at the top margin');
      if (previous && slot.page === previous.page) assert.ok(slot.top >= previous.bottom);
      assert.ok(slot.bottom <= 742 || slot.top === 58, 'a card ends above the footer unless it alone is taller than a page');
    });
  });
});
