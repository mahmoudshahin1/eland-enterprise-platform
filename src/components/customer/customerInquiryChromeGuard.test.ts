import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const read = (...parts: string[]) => readFileSync(join(process.cwd(), 'src', ...parts), 'utf8');

describe('Customer inquiry page chrome stays compact and top-aligned', () => {
  it('hero has no decorative spin animation, glass blur or gradient banner', () => {
    const src = read('components', 'customer', 'CustomerInquiryDetailChrome.tsx');
    assert.doesNotMatch(src, /animate-spin|backdrop-blur|bg-gradient-to-r/);
  });

  it('header cards are top-anchored, not stretched with justify-between', () => {
    const src = read('components', 'inquiry-quotation', 'InquiryHeaderForm.tsx');
    const match = src.match(/const customerCardClass =\s*'([^']+)'/);
    assert.ok(match, 'customerCardClass not found');
    assert.doesNotMatch(match![1], /justify-between/);
    assert.match(src, /lg:grid-cols-2 gap-4 items-start/);
  });

  it('customer shell allows the wide workspace', () => {
    // Full window width: neither the customer's main area nor the box inside it caps the width.
    const app = read('App.tsx');
    assert.match(app, /shellMode === 'customer'\s*\?\s*'(?![^']*max-w-)[^']*'/);
    assert.match(app, /<div className=\{costingWorkspace \? '' : 'w-full'\}>/);
    assert.match(app, /className=\{`flex-1 min-w-0 \$\{/);
  });

  it('configurator has no leftover duplicate verdict badge or dead selection components', () => {
    const base = join('components', 'cable-configurator', 'v2', 'components');
    assert.equal(existsSync(join(process.cwd(), 'src', base, 'SelectionModeCardV2.tsx')), false);
    assert.equal(existsSync(join(process.cwd(), 'src', base, 'MatchingCablesGridV2.tsx')), false);
    assert.doesNotMatch(read(base, 'CableConfiguratorV2.tsx'), /Existing approved cable found/);
  });
});
