import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { REPO_ROOT, jsdomPackageDir, jsdomToolsDir } from './jsdomTools';

describe('jsdom tools folder for the click tests', () => {
  it('defaults to <repo>/.e2e-work/tools/node_modules, the e2e harness default', () => {
    assert.equal(jsdomToolsDir({}), path.join(REPO_ROOT, '.e2e-work', 'tools', 'node_modules'));
    assert.equal(jsdomPackageDir({}), path.join(REPO_ROOT, '.e2e-work', 'tools', 'node_modules', 'jsdom'));
    assert.ok(path.isAbsolute(REPO_ROOT));
    assert.equal(path.basename(path.join(REPO_ROOT, 'src')), 'src');
  });

  it('E2E_TOOLS and JSDOM_PATH override it; blank values do not', () => {
    assert.equal(jsdomToolsDir({ E2E_TOOLS: '/t/node_modules' }), '/t/node_modules');
    assert.equal(jsdomPackageDir({ E2E_TOOLS: '/t/node_modules' }), path.join('/t/node_modules', 'jsdom'));
    assert.equal(jsdomPackageDir({ E2E_TOOLS: '/t/node_modules', JSDOM_PATH: '/j/jsdom' }), '/j/jsdom');
    assert.equal(jsdomToolsDir({ E2E_TOOLS: '  ' }), path.join(REPO_ROOT, '.e2e-work', 'tools', 'node_modules'));
  });
});
