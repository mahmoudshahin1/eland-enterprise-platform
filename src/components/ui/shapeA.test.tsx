/** The shared pieces of the approved look: docs/design/SHAPE_A.md. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { rowTone } from './rowTone';
import { Row, RowList, RowNumber } from './Row';
import { Steps } from './Steps';
import { PICTURES, Picture } from './Picture';
import { Table, TBody, Td, Tr } from './Table';
import { Modal } from './Modal';
import { BarList, DayPage, DayTable, dayPage, Ring, StageTiles } from '../dashboard/DashboardCharts';
import { moveClasses, moveSource } from '../../../scripts/design/applyShapeA.mjs';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe('the colour of a row', () => {
  it('late wins over returned, and returned over the rest', () => {
    assert.equal(rowTone({ late: true, returned: true, done: true }), 'late');
    assert.equal(rowTone({ returned: true, urgent: true }), 'returned');
    assert.equal(rowTone({ nearLimit: true, active: true }), 'near');
    assert.equal(rowTone({ done: true }), 'ok');
    assert.equal(rowTone({}), 'none');
  });

  it('a list and a raised table carry the same row and the same colour', () => {
    const list = html(<RowList label="Quotations"><Row tone="late"><RowNumber>Q-1</RowNumber></Row></RowList>);
    assert.match(list, /<ul class="eq-rows" aria-label="Quotations"><li class="eq-row" data-tone="late">/);
    const table = html(<Table raised><TBody><Tr tone="returned"><Td>Q-1</Td></Tr></TBody></Table>);
    assert.match(table, /class="eq-table min-w-full eq-table-rows"/);
    assert.match(table, /<tr class="eq-row" data-tone="returned">/);
  });
});

describe('steps', () => {
  it('marks the current step for screen readers and keeps the note beside it', () => {
    const out = html(<Steps items={[{ title: 'Sales', state: 'done', note: '2 Dec' }, { title: 'Technical Office', state: 'now' }, { title: 'Costing', state: 'todo' }]} />);
    assert.equal((out.match(/aria-current="step"/g) || []).length, 1);
    assert.match(out, /data-state="now" aria-current="step"/);
    assert.match(out, /2 Dec/);
  });
});

describe('pictures', () => {
  it('every named picture has its file, and it is hidden from screen readers', () => {
    for (const name of PICTURES) assert.ok(existsSync(`public/brand/pictures/icon-${name}.webp`), name);
    for (const day of ['1', '2', '3', 'h', 'l']) assert.ok(existsSync(`public/brand/pictures/day-${day}.webp`), day);
    assert.match(html(<Picture name={PICTURES[0]} />), /alt=""/);
  });
});

describe('dashboard shapes', () => {
  it('a ring draws only the parts that have something and says them in words', () => {
    const out = html(<Ring total={7} caption="open quotations" parts={[{ key: 'a', label: 'Late', value: 2 }, { key: 'b', label: 'On time', value: 5 }, { key: 'c', label: 'On hold', value: 0 }]} />);
    assert.equal((out.match(/<circle/g) || []).length, 3, 'the track and two parts');
    assert.match(out, /aria-label="open quotations: Late 2, On time 5"/);
    assert.match(html(<Ring total={0} caption="open quotations" parts={[]} />), /nothing yet/);
  });

  it('a stage tile opens its list only when it can, and shows late in words', () => {
    const out = html(<StageTiles stages={[{ key: 's', label: 'Sales', value: 3, late: 1, onPick: () => undefined }, { key: 't', label: 'Technical Office', value: 0 }]} />);
    assert.equal((out.match(/<button/g) || []).length, 1);
    assert.match(out, />1 late</);
    assert.match(out, /None late/);
  });

  it('the day page turns red only past the allowed days', () => {
    assert.deepEqual([dayPage(0, 3), dayPage(1, 3), dayPage(2, 3), dayPage(3, 3), dayPage(4, 3)], ['1', '1', '2', '3', 'l']);
    assert.match(html(<DayPage day="l" top="Late" number={5} label="5 days, late" />), /role="img" aria-label="5 days, late"/);
  });

  it('the day table says the difference in words', () => {
    const out = html(<DayTable days={[{ key: '1', label: 'Sun', came: 4, left: 1 }, { key: '2', label: 'Mon', came: 0, left: 2 }, { key: '3', label: 'Tue', came: 2, left: 2 }]} />);
    assert.match(out, /\+3 waiting/);
    assert.match(out, /-2 waiting/);
    assert.match(out, />Even</);
  });

  it('a bar list writes every name and number outside the bar', () => {
    const out = html(<BarList data={[{ key: 'a', label: 'A long customer name', value: 4 }, { key: 'b', label: 'Nobody', value: 0 }]} />);
    assert.match(out, /A long customer name/);
    assert.equal((out.match(/eq-bar-x/g) || []).length, 1);
  });
});

describe('the script that moves old class names', () => {
  it('names the colours, rounds the corners, drops the capitals and keeps the rest', () => {
    assert.equal(moveClasses('flex border border-[#ccdcec] rounded-none uppercase tracking-wide p-4 text-[#3373b5]', 'div'), 'flex border border-line rounded-panel p-4 text-muted');
    assert.equal(moveClasses('rounded-none px-2', 'input'), 'rounded-field px-2');
  });

  it('changes class names only, never text or test ids', () => {
    const before = `const A = () => <div data-testid="uppercase" className="uppercase font-bold">uppercase rounded-none</div>;`;
    const after = moveSource(before, 'a.tsx');
    const text: string = after;
    assert.match(text, /data-testid="uppercase"/);
    assert.match(text, />uppercase rounded-none</);
    assert.match(text, /className="font-bold"/);
    const quiet = `const B = () => <i data-testid={"uppercase rounded-none"} title="rounded-none uppercase">{say("must be uppercase letters")}</i>;`;
    assert.equal(moveSource(quiet, 'b.tsx'), quiet);
  });
});

describe('the look itself', () => {
  it('serves its own font and names it first', () => {
    const css = readFileSync('src/index.css', 'utf8');
    assert.match(css, /--font-sans: ["']Figtree Variable["']/);
    assert.ok(existsSync('public/fonts/figtree-latin-wght-normal.woff2'));
  });
});

describe('windows', () => {
  it('a window has a name, can hold the focus, and is not there when closed', () => {
    const out = html(<Modal open title="Return the offer" onClose={() => undefined}>x</Modal>);
    const id = /role="dialog"[^>]*aria-labelledby="([^"]+)"/.exec(out)?.[1];
    assert.ok(id && out.includes(`id="${id}"`), 'named by its title');
    assert.match(out, /tabindex="-1" role="dialog"/);
    assert.equal(html(<Modal open={false} title="x" onClose={() => undefined}>x</Modal>), '');
  });
});
