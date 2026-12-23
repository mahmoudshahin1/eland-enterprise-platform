/**
 * R13-6: the warning before leaving a page that holds unsaved changes. jsdom: closing or reloading asks the browser,
 * and a click on a link to another page asks first and leaves the link unfollowed when the answer is no.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip } from '../cable-build/jsdomHarness';
import { leavesThePage, useUnsavedChangesGuard } from './useUnsavedChangesGuard';

const Guarded: React.FC<{ dirty: boolean }> = ({ dirty }) => {
  useUnsavedChangesGuard(dirty);
  return (
    <div>
      <a href="/internal/technical-office" data-testid="to-box">Technical Office</a>
      <a href="#top" data-testid="same-page">Top</a>
      <a href="https://example.org/x" data-testid="elsewhere">Elsewhere</a>
      <a href="/internal/technical-office" target="_blank" data-testid="new-tab">New tab</a>
    </div>
  );
};

describe('R13-6 unsaved changes guard', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    restore = installDom(() => undefined).restore;
  });
  after(() => restore());

  const here = { pathname: '/internal/technical-office/quotations/q1', search: '', origin: 'http://localhost' };
  const clickEvent = (target: Element, init: MouseEventInit = {}) => {
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
    Object.defineProperty(e, 'target', { value: target });
    return e;
  };

  it('decides which clicks leave the page', async () => {
    const page = await mount(<Guarded dirty={false} />);
    const link = (id: string) => page.byTestId(id);
    assert.equal(leavesThePage(clickEvent(link('to-box')), here), true, 'a link to another page of the app');
    assert.equal(leavesThePage(clickEvent(link('same-page')), here), false, 'an anchor on the same page');
    assert.equal(leavesThePage(clickEvent(link('elsewhere')), here), false, 'another site is the browser\'s question (beforeunload)');
    assert.equal(leavesThePage(clickEvent(link('new-tab')), here), false, 'a new tab leaves nothing behind');
    assert.equal(leavesThePage(clickEvent(link('to-box'), { ctrlKey: true }), here), false, 'ctrl-click opens a new tab');
    assert.equal(leavesThePage(clickEvent(link('to-box'), { button: 1 }), here), false, 'middle click too');
    await page.unmount();
  });

  it('dirty: reload or close is held for the browser to confirm; clean: nothing is held', async () => {
    const dirty = await mount(<Guarded dirty />);
    const held = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(held);
    assert.equal(held.defaultPrevented, true);
    await dirty.unmount();
    const clean = await mount(<Guarded dirty={false} />);
    const free = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(free);
    assert.equal(free.defaultPrevented, false);
    await clean.unmount();
    const afterUnmount = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(afterUnmount);
    assert.equal(afterUnmount.defaultPrevented, false, 'the guard is removed with the page');
  });

  it('dirty: a link to another page asks; No leaves the link unfollowed, Yes lets it through', async () => {
    const page = await mount(<Guarded dirty />);
    const asked: string[] = [];
    let answer = false;
    (window as unknown as { confirm: (q: string) => boolean }).confirm = (q: string) => {
      asked.push(q);
      return answer;
    };
    const link = page.byTestId('to-box');
    const refused = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(refused);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /unsaved changes/i);
    assert.equal(refused.defaultPrevented, true, 'No: the link is not followed');
    answer = true;
    const allowed = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    // jsdom does not navigate; a prevented default is what would stop the browser.
    link.addEventListener('click', (e) => e.preventDefault(), { once: true });
    link.dispatchEvent(allowed);
    assert.equal(asked.length, 2);
    // A link that stays on the page asks nothing.
    page.byTestId('same-page').addEventListener('click', (e) => e.preventDefault(), { once: true });
    page.byTestId('same-page').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    assert.equal(asked.length, 2);
    await page.unmount();
  });

  it('clean: a link to another page asks nothing', async () => {
    const page = await mount(<Guarded dirty={false} />);
    let asked = 0;
    (window as unknown as { confirm: () => boolean }).confirm = () => {
      asked += 1;
      return false;
    };
    const link = page.byTestId('to-box');
    link.addEventListener('click', (e) => e.preventDefault(), { once: true });
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    assert.equal(asked, 0);
    await page.unmount();
  });
});
