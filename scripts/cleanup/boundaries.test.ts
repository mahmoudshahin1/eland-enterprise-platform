import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { brokenRule, findCrossings } from './boundaries.mjs';

describe('boundaries between the parts of the app', () => {
  it('keeps the business rules free of server, API client and screens', () => {
    assert.equal(brokenRule('src/domain/a.ts', 'src/server/b.ts'), 'rules imports server');
    assert.equal(brokenRule('src/platform/a.ts', 'src/services/b.ts'), 'rules imports client');
    assert.equal(brokenRule('src/server/a.ts', 'src/domain/b.ts'), null);
    assert.equal(brokenRule('src/components/sales/A.tsx', 'src/domain/b.ts'), null);
  });

  it('sees the parts outside the main folders', () => {
    assert.equal(brokenRule('src/domain/a.ts', 'src/context/AuthContext.tsx'), 'rules imports screens');
    assert.equal(brokenRule('src/domain/a.ts', 'src/auth/LoginPage.tsx'), 'rules imports screens');
    assert.equal(brokenRule('src/domain/a.ts', 'server.ts'), 'rules imports server');
    assert.equal(brokenRule('src/App.tsx', 'src/server/b.ts'), 'screens imports server');
    assert.equal(brokenRule('src/utils/a.ts', 'src/server/b.ts'), 'common imports server');
    assert.equal(brokenRule('src/domain/a.ts', 'src/types.ts'), null);
    assert.equal(brokenRule('src/api/a.ts', 'src/auth/tokenStorage.ts'), null);
  });

  it('keeps departments apart and lets them use shared parts', () => {
    assert.equal(brokenRule('src/components/sales/A.tsx', 'src/components/costing/B.tsx'), 'sales imports costing');
    assert.equal(brokenRule('src/components/sales/A.tsx', 'src/components/crm/B.tsx'), null);
    assert.equal(brokenRule('src/components/sales/A.tsx', 'src/components/ui/B.tsx'), null);
    assert.equal(brokenRule('src/components/ui/A.tsx', 'src/components/sales/B.tsx'), 'shared imports sales');
  });

  it('lets only VIP files import a VIP file', () => {
    assert.equal(brokenRule('src/server/a.ts', 'src/server/vipCalculateService.ts'), 'vip imported from outside');
    assert.equal(brokenRule('src/server/vipAutoCostService.ts', 'src/server/vipCalculateService.ts'), null);
    assert.equal(brokenRule('src/server/vipCalculateService.ts', 'src/server/a.ts'), null);
  });

  it('does not check tests', () => {
    assert.equal(brokenRule('src/domain/a.test.ts', 'src/server/b.ts'), null);
  });

  it('finds a crossing through any kind of import', () => {
    const root = mkdtempSync(join(tmpdir(), 'boundaries-'));
    const write = (file: string, text: string) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    try {
      write('src/server/b.ts', 'export const b = 1;');
      write('src/domain/plain.ts', "import { b } from '../server/b';\nexport const p = b;");
      write('src/domain/lazy.ts', "export const load = () => import('../server/b.js');");
      write('src/domain/again.ts', "export { b } from '@/src/server/b';");
      write('src/domain/typed.ts', "export type B = import('../server/b').B;");
      write('src/domain/fine.ts', "export const text = '../server/b';");
      assert.deepEqual(
        findCrossings(root),
        ['again', 'lazy', 'plain', 'typed'].map((name) => `rules imports server: src/domain/${name}.ts -> src/server/b.ts`),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
