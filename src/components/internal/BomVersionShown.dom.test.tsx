/** R13-17, in a real DOM (jsdom): the BOM grid and the request drawer's BOM table say which BOM version they show. */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { buildCableWorkbook, parseCableWorkbook } from '../../domain/cableWorkbook';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { BomTable } from '../custom-cable/CustomCableDrawerSections';
import { BomGrid } from './masterData/BomGrid';

const user: TestUser = { id: 't1', fullName: 'Tamer TO', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } };
const line = { rawMaterialCode: 'CR01', rawMaterialName: 'Copper', quantity: 12, unit: 'kg', processStage: 'CONDUCTOR' };
const row = { id: 'b1', customerCode: 'N2XH', cableMaterialNumber: '10009487', rawMaterial: 'CR01', weight: 12, unitKm: 'kg' };

describe('R13-17 the BOM version on screen', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });
  const show = async (node: React.ReactElement) => {
    dom = installDom(user, () => undefined);
    ui = await mount(node, '/internal/master-data');
    return ui;
  };

  it('the Master Data grid has a BOM version column and says one version per cable is shown', async () => {
    const screen = await show(<BomGrid boms={[{ ...row, bomVersion: 2 }]} q="" setQ={() => undefined} />);
    assert.match(screen.byTestId('bom-grid-version-note').textContent ?? '', /one version.*in force/);
    const heads = [...screen.host.querySelectorAll('th')].map((th) => th.textContent);
    const cells = [...screen.host.querySelectorAll('tbody td')].map((td) => td.textContent);
    assert.equal(cells[heads.indexOf('BOM version')], '2');
  });

  it('a row that names no version shows a dash, not a made-up number', async () => {
    const screen = await show(<BomGrid boms={[row]} q="" setQ={() => undefined} />);
    assert.equal(screen.host.querySelectorAll('tbody td')[1].textContent, '—');
  });

  it('the drawer table says whether it shows the line\'s own version or the one in force', async () => {
    const own = await show(<BomTable bom={[line]} version={{ versionNo: 1, basis: 'LINE' }} />);
    assert.equal(own.byTestId('bom-version-shown').textContent, 'BOM version 1: the one this quotation line is made with.');
    await own.unmount();
    dom!.restore();
    const inForce = await show(<BomTable bom={[line]} version={{ versionNo: 3, basis: 'IN_FORCE' }} />);
    assert.equal(inForce.byTestId('bom-version-shown').textContent, 'BOM version 3: the one in force.');
  });

  it('a cable with no version in force is said so, never "the one in force", and each line carries its version', async () => {
    const screen = await show(<BomGrid boms={[{ ...row, bomVersion: 1, noBomVersionInForce: true }, { ...row, id: 'b2', bomVersion: 2, noBomVersionInForce: true }]} q="" setQ={() => undefined} />);
    assert.deepEqual([...screen.host.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[1].textContent), ['1 (none in force)', '2 (none in force)']);
    await screen.unmount();
    dom!.restore();
    const drawer = await show(<BomTable bom={[{ ...line, bomVersion: 1 }, { ...line, bomVersion: 2 }]} version={{ versionNo: null, basis: 'NONE_IN_FORCE' }} />);
    assert.match(drawer.byTestId('bom-version-shown').textContent ?? '', /^No BOM version in force: all lines/);
    assert.ok(!/the one in force/.test(drawer.host.textContent ?? ''));
    assert.deepEqual([...drawer.host.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[5].textContent), ['1', '2']);
  });

  it('a cable\'s only BOM version is named plainly: no warning, no Version column; the drawer export adds the column only for several versions', async () => {
    const screen = await show(<BomTable bom={[{ ...line, bomVersion: 1 }]} version={{ versionNo: 1, basis: 'ONLY' }} />);
    assert.equal(screen.byTestId('bom-version-shown').textContent, 'BOM version 1.');
    assert.ok(![...screen.host.querySelectorAll('th')].some((th) => th.textContent === 'Version'));
    const book = (versions: number[]) =>
      buildCableWorkbook({
        materialNumber: 'M1', description: 'Cable', itemCode: 'I1', specificationCode: '', outerDiameterMm: 10, weightKgKm: 100, attributes: {}, parameters: {},
        bomLines: versions.map((bomVersion, i) => ({ rawMaterialCode: `CR0${i}`, consumption: 1, uom: 'kg', stage: 'CONDUCTOR', bomVersion })),
      });
    const bomSheet = (versions: number[]) => book(versions).find((s) => s.name === 'Cable Materials')!.rows;
    assert.ok(!bomSheet([2, 2])[0].includes('BOM Version'));
    assert.deepEqual(bomSheet([1, 2]).map((r) => r[5]), ['BOM Version', 1, 2]);
    const read = parseCableWorkbook(book([1, 2]));
    assert.deepEqual([read.errors, read.cables[0].bomLines.map((l) => l.rawMaterialCode)], [[], ['CR00', 'CR01']], 'the file still reads back');
  });

  it('a table with no lines or no version names no version', async () => {
    const screen = await show(<BomTable bom={[]} version={{ versionNo: 1, basis: 'IN_FORCE' }} />);
    assert.equal(screen.host.querySelector('[data-testid="bom-version-shown"]'), null);
    assert.match(screen.host.textContent ?? '', /No BOM lines yet/);
  });
});
