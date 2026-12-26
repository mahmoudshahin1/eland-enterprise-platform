/** The labels of the 3D view keep one page element from opening to closing (jsdom draws no WebGL: the view itself is checked in the flow check). */
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, skip } from '../../dashboard/domTestHarness';
import { useSceneLabelLayer } from './SceneLabel';

let restore: (() => void) | null = null;
afterEach(() => restore?.());

it('the label layer is the same element on every render, and is still known while the view closes', { skip }, async () => {
  restore = installDom({ id: 'u', fullName: 'U', roles: [], permissions: {} }, () => undefined).restore;
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const seen: Array<{ current: HTMLDivElement | null }> = [];
  const View: React.FC<{ n: number }> = ({ n }) => {
    const labels = useSceneLabelLayer();
    seen.push(labels.layer);
    return <div data-n={n}>{labels.element}</div>;
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(<View n={1} />));
  const element = host.querySelector('[data-testid="scene-labels"]');
  assert.ok(element && seen[0].current === element);
  await act(async () => root.render(<View n={2} />));
  assert.ok(seen.every((layer) => layer === seen[0]) && seen[0].current === element);
  await act(async () => root.unmount());
  assert.equal(seen[0].current, element, 'the closing scene takes its labels out of the element they are in');
});
