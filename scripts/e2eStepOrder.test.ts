import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// fresh.sh removes every quotation (resetFlow.mts) and then runs the steps in ORDER_DEFAULT. A read-only step that
// needs data must come after the step that makes it, or it finds nothing: on the first run on Ehab's machine,
// elandStageTrack ran before any step had made an Eland customer request and saw 0 requests.
const e2e = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'handoff', 'e2e');

function defaultOrder(): string[] {
  const text = fs.readFileSync(path.join(e2e, 'fresh.sh'), 'utf8');
  const line = /^ORDER_DEFAULT=(.+)$/m.exec(text);
  assert.ok(line, 'fresh.sh sets ORDER_DEFAULT');
  return line[1].trim().split(',').filter(Boolean);
}

function stepFileOf(step: string): string | undefined {
  const dir = path.join(e2e, 'steps');
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mjs'))
    .find((f) => new RegExp(`export async function ${step}\\(ctx, report\\)`).test(fs.readFileSync(path.join(dir, f), 'utf8')));
}

describe('e2e fresh.sh step order (a read-only step runs after the step that makes its data)', () => {
  it('elandStageTrack runs after r2Customer, the only step that makes an Eland customer request', () => {
    const order = defaultOrder();
    const stage = order.indexOf('elandStageTrack');
    const customer = order.indexOf('r2Customer');
    assert.ok(stage >= 0, 'elandStageTrack is in ORDER_DEFAULT');
    assert.ok(customer >= 0, 'r2Customer is in ORDER_DEFAULT');
    assert.ok(stage > customer, `elandStageTrack (${stage}) comes after r2Customer (${customer})`);
  });

  it('both steps exist in steps/*.mjs (eland.mjs and roles2.mjs)', () => {
    assert.equal(stepFileOf('elandStageTrack'), 'eland.mjs');
    assert.equal(stepFileOf('r2Customer'), 'roles2.mjs');
  });

  it('every step in ORDER_DEFAULT appears once', () => {
    const order = defaultOrder();
    assert.deepEqual(order.filter((s, i) => order.indexOf(s) !== i), []);
  });
});
