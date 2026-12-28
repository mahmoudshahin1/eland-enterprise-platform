import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDemoFallbackAllowed } from './demoMode';

describe('DEMO_MODE gate for no-database fallbacks', () => {
  it('is off unless DEMO_MODE=true is explicit', () => {
    assert.equal(isDemoFallbackAllowed({} as NodeJS.ProcessEnv), false);
    assert.equal(isDemoFallbackAllowed({ NODE_ENV: 'development' } as NodeJS.ProcessEnv), false);
    assert.equal(isDemoFallbackAllowed({ DEMO_MODE: '1' } as NodeJS.ProcessEnv), false);
    assert.equal(isDemoFallbackAllowed({ DEMO_MODE: 'TRUE' } as NodeJS.ProcessEnv), false);
  });

  it('is on with DEMO_MODE=true outside production', () => {
    assert.equal(isDemoFallbackAllowed({ DEMO_MODE: 'true' } as NodeJS.ProcessEnv), true);
    assert.equal(isDemoFallbackAllowed({ DEMO_MODE: 'true', NODE_ENV: 'development' } as NodeJS.ProcessEnv), true);
  });

  it('is always off in production, even with DEMO_MODE=true', () => {
    assert.equal(isDemoFallbackAllowed({ DEMO_MODE: 'true', NODE_ENV: 'production' } as NodeJS.ProcessEnv), false);
  });

  it('no fallback site is gated on NODE_ENV alone any more', () => {
    for (const file of [
      'identityService.ts',
      'commercialRepository.ts',
      'commercialCommitmentRepository.ts',
      'customerServiceRepository.ts',
      'v2InquiryConfigurationRepository.ts',
    ]) {
      const src = readFileSync(join(process.cwd(), 'src', 'server', file), 'utf8');
      assert.doesNotMatch(src, /if \(process\.env\.NODE_ENV === 'production'\) (\{|return null;)/, file);
      assert.match(src, /isDemoFallbackAllowed\(\)/, file);
    }
  });

  it('demo login accepts only the persona password', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'server', 'identityService.ts'), 'utf8');
    assert.doesNotMatch(src, /password\.length >= 6/);
    // The persona's password comes from the environment (S1, seedPasswordPolicy.test.ts); an unset one matches nothing.
    assert.match(src, /const isPasswordValid = samePassword\(personaPassword\(match\.passwordKey\), password\);\s+if \(!isPasswordValid\) \{\s+throw/);
    assert.match(src, /function samePassword\([^)]*\)[^{]*\{\s+if \(!expected\) return false;/);
  });
});
