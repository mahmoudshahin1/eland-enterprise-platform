/** The e2e harness on Windows: the steps' `npx tsx` calls run the project's own tsx with the current Node (docs/handoff/e2e/npxTsx.mjs). */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
type Helper = {
  spawnTarget: (command: string, args: string[], platform: string, appRoot: string) => [string, string[]];
  runTsxThroughNode: (appRoot: string, platform?: string) => () => void;
};
const load = async () => (await import(pathToFileURL(path.join(root, 'docs', 'handoff', 'e2e', 'npxTsx.mjs')).href)) as Helper;

describe('e2e harness: npx tsx on Windows', () => {
  it('on Windows `npx tsx file` becomes this Node running the project\'s tsx, with the same arguments', async () => {
    const { spawnTarget } = await load();
    assert.deepEqual(spawnTarget('npx', ['tsx', 'seed.mts', 'box'], 'win32', 'C:/app'), [process.execPath, [path.join('C:/app', 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'seed.mts', 'box']]);
  });

  it('nothing changes on Linux, or for another command on Windows', async () => {
    const { spawnTarget } = await load();
    assert.deepEqual(spawnTarget('npx', ['tsx', 'seed.mts'], 'linux', '/app'), ['npx', ['tsx', 'seed.mts']]);
    assert.deepEqual(spawnTarget('npx', ['vite', 'build'], 'win32', 'C:/app'), ['npx', ['vite', 'build']]);
    assert.deepEqual(spawnTarget('node', ['tsx'], 'win32', 'C:/app'), ['node', ['tsx']]);
  });

  it('once loaded, a named import of spawnSync really runs a .mts file that way', async () => {
    const { runTsxThroughNode } = await load();
    const undo = runTsxThroughNode(root, 'win32');
    try {
      const result = spawnSync('npx', ['tsx', '--version'], { encoding: 'utf8', timeout: 120000 });
      assert.equal(result.error, undefined);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /tsx v\d/);
    } finally {
      undo();
    }
  });
});
