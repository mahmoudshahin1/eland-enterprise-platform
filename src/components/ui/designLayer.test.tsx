import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { renderToString } from 'react-dom/server';
import { Card } from './Card';
import { StatusBadge } from './Badge';
import { Table, TBody, Td, Th, THead, Tr } from './Table';
import { Tabs } from './Tabs';
import { DashboardStatCard, countUpTarget } from '../common/DashboardStatCard';

// The shared classes of the approved look live in styles/shape-a.css, imported by index.css.
const css = readFileSync('src/index.css', 'utf8') + readFileSync('src/styles/shape-a.css', 'utf8');
const read = (path: string) => readFileSync(path, 'utf8');
// The customer register was split into files in one folder (item 10.6); checks read all of them.
const CUSTOMER_REGISTER_FILES = [
  'src/components/customer/CustomerInquiryList.tsx',
  'src/components/customer/useCustomerInquiryList.ts',
  'src/components/customer/CustomerInquiryListControls.tsx',
  'src/components/customer/CustomerInquiryListParts.tsx',
  'src/components/customer/CustomerInquiryCards.tsx',
  'src/components/customer/CustomerInquiryTable.tsx',
  'src/components/customer/CustomerQuotationListViews.tsx',
  'src/components/customer/CustomerInquiryExpandPanel.tsx',
];
const readCustomerRegister = () => CUSTOMER_REGISTER_FILES.map(read).join('\n');

function block(selector: string): string {
  // The rule of this selector alone: at the start of its line, not as the end of a longer selector.
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = css.search(new RegExp(`(?<=^[ \\t]*)${escaped} \\{`, 'm'));
  assert.ok(start >= 0, `${selector} is defined`);
  return css.slice(start, css.indexOf('}', start));
}

describe('item 9.3: one radius, one panel padding, one shadow', () => {
  it('defines the three panel tokens once', () => {
    for (const token of ['--panel-radius:', '--panel-padding:', '--panel-shadow:']) {
      assert.equal(css.split(token).length - 1, 1, `${token} is defined exactly once`);
    }
  });

  it('every shared card and panel surface reads the tokens, not literals', () => {
    for (const selector of ['.eq-card', '.eq-panel', '.customer-portal .customer-home-card', '.customer-portal .epc-card']) {
      const body = block(selector);
      assert.match(body, /border-radius: var\(--panel-radius\)/, `${selector} radius`);
      assert.match(body, /box-shadow: var\(--panel-shadow\)/, `${selector} shadow`);
    }
    assert.match(block('.eq-panel-pad'), /padding: var\(--panel-padding\)/);
    const card = renderToString(<Card title="T">Body</Card>);
    assert.match(card, /class="eq-panel eq-panel-in"/);
    assert.match(card, /class="eq-panel-pad"/);
    assert.ok(!/rounded-|shadow-|\bp-4\b/.test(read('src/components/ui/Card.tsx').split('export const Card')[1]));
    assert.match(renderToString(<Table><tbody /></Table>), /class="eq-panel overflow-auto/);
    assert.match(renderToString(<DashboardStatCard label="Open" value="—" />), /eq-panel eq-panel-in/);
  });
});

describe('item 9.4: the motion layer, CSS only', () => {
  it('keeps every motion under 200ms through one duration token', () => {
    const match = css.match(/--motion-fast:\s*(\d+)ms/);
    assert.ok(match);
    assert.ok(Number(match![1]) < 200);
    assert.match(css, /@keyframes eq-panel-in[\s\S]*translateY\(8px\)/);
    assert.match(block('.eq-panel-in'), /animation: eq-panel-in var\(--motion-fast\)/);
    assert.match(block('.eq-lift'), /transition: transform var\(--motion-fast\)/);
    assert.match(block('.eq-tab-indicator'), /transition: transform var\(--motion-fast\)/);
    assert.match(block('.eq-countup'), /animation: eq-count-up var\(--motion-fast\)/);
  });

  it('turns all four off under prefers-reduced-motion', () => {
    const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
    assert.ok(start >= 0);
    const reduced = css.slice(start);
    for (const cls of ['.eq-panel-in', '.eq-countup', '.eq-lift', '.eq-tab-indicator']) {
      assert.ok(reduced.includes(cls), `${cls} is in the reduced-motion block`);
    }
    assert.match(reduced, /animation: none !important/);
    assert.match(reduced, /transition: none !important/);
  });

  it('adds no dependency to package.json', () => {
    let baseText: string;
    try {
      baseText = execSync('git show 0df7c50:package.json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      // A shallow clone may not hold the base commit; the check then has nothing to compare against.
      return;
    }
    const base = JSON.parse(baseText);
    const now = JSON.parse(read('package.json'));
    // Dependencies added later on purpose by other work, not by the motion layer:
    // pdfjs-dist reads cable lists from PDF files (VIP Custom Cables document reader).
    // pdf-lib cuts the pages of one cable out of a combined TDS (approved by the owner, 27 December 2026).
    const addedLaterOnPurpose = new Set(['pdfjs-dist', 'pdf-lib']);
    const nowDeps = Object.keys(now.dependencies || {}).filter((name) => !addedLaterOnPurpose.has(name));
    assert.deepEqual(nowDeps.sort(), Object.keys(base.dependencies || {}).sort());
    assert.deepEqual(Object.keys(now.devDependencies || {}).sort(), Object.keys(base.devDependencies || {}).sort());
  });

  it('counts a whole number up and keeps the number in the page as text', () => {
    assert.equal(countUpTarget(12), 12);
    assert.equal(countUpTarget('1,200'), null);
    assert.equal(countUpTarget(2.5), null);
    const html = renderToString(<DashboardStatCard label="Open" value={12} />);
    assert.match(html, /class="eq-countup"/);
    assert.match(html, /--eq-count-to:12/);
    assert.match(html, /<span class="sr-only">12<\/span>/);
    assert.match(renderToString(<DashboardStatCard label="Value" value="1,200 EGP" />), /1,200 EGP/);
  });

  it('keeps the label, the number and the subtitle apart when the card is read as text', () => {
    const html = renderToString(<DashboardStatCard size="compact" label="Done today" value={6} subtitle="6 Sales · 0 VIP" onViewAll={() => undefined} />);
    const text = html.replace(/<[^>]+>/g, '').replace(/<!-- -->/g, '');
    assert.match(text, /Done today 6 6 Sales · 0 VIP/);
    assert.doesNotMatch(text, /today6|66 Sales/);
  });

  it('a clickable card lifts on hover and a plain one does not', () => {
    assert.match(renderToString(<Card onClick={() => undefined}>x</Card>), /eq-lift/);
    assert.ok(!/eq-lift/.test(renderToString(<Card>x</Card>)));
  });

  it('the tab bar draws the active underline before it is measured', () => {
    const html = renderToString(
      <Tabs items={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} activeId="b" onChange={() => undefined} />
    );
    assert.match(html, /aria-selected="true"[^>]*class="[^"]*border-brand-500/);
    assert.ok(read('src/components/inquiry-quotation/CommercialInquiryDetail.tsx').includes('<Tabs'));
  });
});

describe('item 9.2: stage colour on the card, the dot and the chart', () => {
  it('defines the five stage tints once, from the existing palette', () => {
    const pairs: Array<[string, string, string]> = [
      ['cables', 'slate-50', 'slate-400'],
      ['drums', 'aluminium-50', 'aluminium-500'],
      ['calculate', 'warning-50', 'warning-700'],
      ['offer', 'brand-50', 'brand-500'],
      ['submit', 'success-50', 'success-500'],
    ];
    for (const [stage, bg, fg] of pairs) {
      assert.match(css, new RegExp(`--stage-${stage}-bg: var\\(--color-${bg}\\);`));
      assert.match(css, new RegExp(`--stage-${stage}-fg: var\\(--color-${fg}\\);`));
    }
    assert.ok(!/--stage-[a-z]+-(bg|fg): var\(--color-accent/.test(css), 'orange is not a stage tint');
    const fgs = pairs.map(([, , fg]) => fg);
    assert.equal(new Set(fgs).size, fgs.length, 'each stage has its own colour');
    // Owner decision 6: the stages differ in the actual shade, not only in the token name.
    const hex = (token: string) => {
      const m = css.match(new RegExp(`--color-${token}: (#[0-9a-fA-F]{6});`));
      assert.ok(m, token);
      return m![1].toLowerCase();
    };
    for (const index of [1, 2] as const) {
      const shades = pairs.map((pair) => hex(pair[index]));
      assert.equal(new Set(shades).size, shades.length, `stage ${index === 1 ? 'backgrounds' : 'colours'} differ: ${shades}`);
    }
  });

  it('the card band and the status dot carry the same stage attribute', () => {
    assert.match(renderToString(<Card stage="drums">x</Card>), /eq-stage-band" data-stage="drums"/);
    const badge = renderToString(<StatusBadge status="DRAFT" label="Draft" stage="drums" />);
    assert.match(badge, /class="eq-stage-dot " data-stage="drums"/);
    assert.ok(!/eq-stage-dot/.test(renderToString(<StatusBadge status="DRAFT" />)));
  });

  it('the dashboard chart series come from the same stage rule and tokens', () => {
    // Item 30: /internal is now the read-only company overview; its one chart is "where the quotations are now".
    const dash = read('src/components/internal/InternalDashboard.tsx');
    assert.match(dash, /data\.flow\.map/);
    assert.match(read('src/server/companyOverviewService.ts'), /flow: \[/);
    assert.match(read('src/server/commercialRoutes.ts'), /stage: inquiryStage\(inquiry\)/);
  });
});

describe('item 9.5: calmer tables', () => {
  it('defines one calm table: 44px rows, 13px sentence-case labels, tabular right-aligned figures', () => {
    const th = block('.eq-table th');
    assert.match(th, /height: 40px/);
    assert.match(th, /font-size: 13px/);
    assert.doesNotMatch(th, /text-transform: uppercase/);
    assert.match(block('.eq-table td'), /height: 44px/);
    assert.match(css, /\.eq-table \.eq-num \{ text-align: right; font-variant-numeric: tabular-nums; \}/);
  });

  it('the shared primitives render the calm table and figure cells', () => {
    const html = renderToString(
      <Table>
        <THead><Tr><Th>Name</Th><Th numeric>Value</Th></Tr></THead>
        <TBody><Tr><Td>A</Td><Td numeric>1,000</Td></Tr></TBody>
      </Table>
    );
    assert.match(html, /<table class="eq-table min-w-full"/);
    assert.match(html, /<th scope="col" class="eq-num">Value<\/th>/);
    assert.match(html, /<td class="eq-num text-ink">1,000<\/td>/);
  });

  it('the registers use it without styling a table of their own', () => {
    const files = [
      'src/components/inquiry-quotation/CommercialInquiryList.tsx',
      'src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx',
    ];
    for (const file of files) {
      const src = read(file);
      assert.ok(src.includes('className="eq-table"') || /<Table[\s>]/.test(src), `${file} uses the shared table`);
      assert.ok(!/<th [^>]*className="[^"]*\bp[xy]-\d/.test(src), `${file} has no own header padding`);
      assert.ok(!/<thead className=/.test(src), `${file} has no own header styling`);
    }
    assert.match(read(files[0]), /stage=\{inquiryRowStage\(row\)\}/);
  });
});

describe('review pass 1 fixes', () => {
  it('9.4: the entrance animation does not hold its end state, so the hover lift can move the card', () => {
    const rule = css.slice(css.indexOf('.eq-panel-in {'), css.indexOf('}', css.indexOf('.eq-panel-in {')));
    assert.match(rule, /\bbackwards\b/);
    assert.ok(!/\b(both|forwards)\b/.test(rule), 'the animation does not fill forwards');
    assert.match(block('.eq-lift:hover'), /box-shadow: var\(--panel-shadow-hover\)/);
  });

  it('9.3: the screens in scope use the shared panel classes, not their own radius, shadow or padding', () => {
    const files = [
      'src/components/inquiry-quotation/CommercialInquiryDetail.tsx',
      'src/components/inquiry-quotation/CommercialInquiryList.tsx',
      ...CUSTOMER_REGISTER_FILES,
      'src/components/customer/CustomerInquiryDetailChrome.tsx',
      'src/components/customer/CustomerInquiryPrimaryActions.tsx',
      'src/components/customer/CustomerInquiryFooterKpis.tsx',
      'src/components/technical-office/TicketCard.tsx',
      'src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx',
      'src/components/technical-office/TechnicalOfficeDashboardS1.tsx',
      'src/components/technical-office/TechnicalOfficeRequestDetailS3.tsx',
      'src/components/technical-office/TechnicalManagerOverviewS5.tsx',
      'src/components/technical-office/TechnicalOfficeMyWorkS6.tsx',
      'src/components/technical-office/CustomerMessagesPanel.tsx',
      'src/components/technical-office/IdenticalBomsPanel.tsx',
      'src/components/technical-office/RequestCommentsPanel.tsx',
    ];
    for (const file of files) {
      const src = read(file);
      // A panel is a white box with a border; it must take the shared panel class, not its own literals.
      const panels = src.match(/className="[^"]*\bbg-white\b[^"]*\bborder\b[^"]*"|className="[^"]*\bborder\b[^"]*\bbg-white\b[^"]*"/g) || [];
      for (const cls of panels) {
        // Buttons (hover background) are controls and dialogs (max-w-md) are modals, not panels.
        if (/hover:bg-|max-w-md/.test(cls)) continue;
        if (/\b(rounded-none|shadow-sm)\b/.test(cls) && /\bp-\d/.test(cls)) {
          assert.fail(`${file}: a panel with its own radius/shadow/padding: ${cls}`);
        }
      }
      assert.ok(!/eq-card p-[45]\b/.test(src), `${file}: eq-card takes the shared padding`);
    }
  });

  it('9.1: the customer card opens with value, drums and length', () => {
    const src = read('src/components/customer/CustomerInquiryCards.tsx');
    const card = src.slice(src.indexOf('data-testid="inquiry-card"'));
    const lead = card.indexOf('data-testid="inquiry-card-lead"');
    assert.ok(lead > 0);
    // The final design's order (owner, 28 December): the first cable drawn, the number and status, then value, drums and length.
    const drawing = card.indexOf('<CableFace');
    assert.ok(drawing > 0 && drawing < card.indexOf('type="checkbox"'), 'the cable is drawn above the number row');
    assert.ok(card.indexOf('<InquiryStatusBadge') < lead, 'the lead line comes after the number and status');
    assert.ok(lead < card.indexOf('<dl'), 'the lead line comes before the other facts');
  });

  it('9.5: a status cell with no inquiry stage still shows a dot in its tone', () => {
    const html = renderToString(<StatusBadge status="PENDING_ASSIGNMENT" label="PENDING_ASSIGNMENT" dot />);
    assert.match(html, /class="eq-status-dot" data-tone="warning"/);
    // Item 12 moved the queue's State cell to the Technical Office status dot with a plain label.
    assert.match(read('src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx'), /<WorkStatusDot tone=\{technicalOfficeStateLabel\(r\.state\)\.tone\}/);
    assert.match(read('src/components/technical-office/TechnicalOfficeWorkTable.tsx'), /className="eq-status-dot" data-tone=\{tone\}/);
    assert.match(read('src/components/inquiry-quotation/CommercialInquiryDetail.tsx'), /<table className="eq-table min-w-\[900px\][^"]*">/);
  });

  it('the tab underline is brand blue, since orange is kept for Approved', () => {
    assert.match(block('.eq-tab-indicator'), /background: var\(--color-brand-500\)/);
    assert.ok(!read('src/components/ui/Tabs.tsx').includes('accent-500'));
  });
});

describe('review pass 2 fixes', () => {
  it('R1: the Grand Total card stays a light panel with dark text (no navy fill)', () => {
    const src = read('src/components/customer/CustomerInquiryFooterKpis.tsx');
    assert.ok(!/isGrandTotal \? '[^']*\bbg-brand-500/.test(src), 'the grand total card has no navy fill');
    assert.match(src, /isGrandTotal \? 'text-emerald-900/);
  });

  it('R2: the customer inquiry card opens on click and lifts; its controls keep their own action', async () => {
    const { shouldOpenOnRowClick } = await import('./rowClick');
    const card = { contains: (el: unknown) => el === button || el === checkbox } as unknown as Element;
    const button = { closest: () => button } as unknown as Element;
    const checkbox = { closest: () => checkbox } as unknown as Element;
    const text = { closest: () => null } as unknown as Element;
    assert.equal(shouldOpenOnRowClick({ target: text, currentTarget: card }), true);
    assert.equal(shouldOpenOnRowClick({ target: button, currentTarget: card }), false);
    assert.equal(shouldOpenOnRowClick({ target: checkbox, currentTarget: card }), false);
    // Either line ending: a Windows checkout has CRLF.
    const src = read('src/components/customer/CustomerInquiryCards.tsx').replace(/\r\n/g, '\n');
    const cardTag = src.slice(src.indexOf('<Card\n'), src.indexOf('>', src.indexOf('data-testid="inquiry-card"')));
    assert.match(cardTag, /shouldOpenOnRowClick\(event\)\) openInquiry\(row\.id\)/);
    assert.ok(!/interactive=\{false\}/.test(cardTag));
    assert.match(renderToString(<Card onClick={() => undefined} stage="offer">x</Card>), /eq-lift/);
  });

  it('R4: register version text comes from the shared version label', () => {
    const list = readCustomerRegister();
    assert.ok(!/\{row\.versionLabel\}/.test(list), 'no screen writes its own version text');
    assert.ok((list.match(/<VersionLabel [^>]*?version=\{row\.versionRow\}/g) || []).length >= 4);
    assert.match(read('src/components/inquiry-quotation/CommercialInquiryList.tsx'), /case 'versionNo':[\s\S]{0,120}inquiryVersionLabel\(inquiry\)\.text/);
    assert.ok(!/`V\$\{inquiry\.versionNo/.test(read('src/components/inquiry-quotation/CommercialInquiryList.tsx')));
  });

  it('S2: no screen in scope builds its own version text', () => {
    for (const file of [
      ...CUSTOMER_REGISTER_FILES,
      'src/components/inquiry-quotation/CommercialInquiryList.tsx',
      'src/components/inquiry-quotation/CommercialInquiryDetail.tsx',
    ]) {
      const src = read(file);
      assert.ok(!src.includes('portalVersionLabel('), `${file} uses the shared VersionLabel`);
      assert.ok(!/V\$\{row\.versionNo/.test(src), `${file} writes no " - V{n}" of its own`);
    }
    // The staff register shows the version once, in its Version column, not again beside the number.
    const register = read('src/components/inquiry-quotation/CommercialInquiryList.tsx');
    // Anchor on the table cell itself (": col.id === ... ? ("), not the column-header wording helper that also names the column.
    const numberCell = register.slice(register.indexOf(": col.id === 'inquiryNumber' ? ("), register.indexOf(": col.id === 'customerReference' ? ("));
    assert.ok(numberCell.length > 0);
    assert.ok(!numberCell.includes('VersionLabel'));
  });
});
