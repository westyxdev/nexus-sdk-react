import { describe, expect, it } from 'vitest';
import { configSignature, fingerprint } from '../src/config-signature';

const base = { baseUrl: 'https://blue-ocean-a5rx7.westyx.dev', apiKey: 'wxp_test_key' };

describe('configSignature', () => {
  it('never throws, whatever it is handed', () => {
    const throwing = new Proxy(
      {},
      {
        get() {
          throw new Error('boom');
        },
      },
    );
    for (const bad of [null, undefined, 42, 'wxp_key', [], throwing]) {
      expect(configSignature(bad)).toBe('invalid');
    }
  });

  it('tells NaN, Infinity, -Infinity, undefined, null and -0 apart', () => {
    const values = [NaN, Infinity, -Infinity, undefined, null, -0, 0];
    const signatures = new Set(values.map((ttlMs) => configSignature({ ...base, ttlMs })));
    expect(signatures.size).toBe(values.length);
  });

  it('tells booleans, bigints and symbols apart from each other and from strings', () => {
    const values: unknown[] = [true, false, 1n, 'true', Symbol('a'), Symbol('b')];
    const signatures = new Set(values.map((ttlMs) => configSignature({ ...base, ttlMs })));
    expect(signatures.size).toBe(values.length);
  });

  it('tells a number from the string spelling it', () => {
    expect(configSignature({ ...base, ttlMs: 5 })).not.toBe(configSignature({ ...base, ttlMs: '5' }));
  });

  it('encodes an array option by value, so an inline array is stable', () => {
    expect(configSignature({ ...base, sseReconnectCooldown: [5, 10] })).toBe(
      configSignature({ ...base, sseReconnectCooldown: [5, 10] }),
    );
    expect(configSignature({ ...base, sseReconnectCooldown: [5, 10] })).not.toBe(
      configSignature({ ...base, sseReconnectCooldown: [10, 5] }),
    );
  });

  it('encodes a non-array object option by identity', () => {
    const option = { minutes: 5 };
    expect(configSignature({ ...base, sseReconnectCooldown: option })).toBe(
      configSignature({ ...base, sseReconnectCooldown: option }),
    );
    expect(configSignature({ ...base, sseReconnectCooldown: option })).not.toBe(
      configSignature({ ...base, sseReconnectCooldown: { minutes: 5 } }),
    );
  });

  it('carries a digest of the key, never the key', () => {
    expect(configSignature(base)).not.toContain(base.apiKey);
    expect(configSignature(base)).not.toBe(configSignature({ ...base, apiKey: 'wxp_test_kez' }));
  });
});

describe('fingerprint', () => {
  it('is the length and a 64-bit hex digest', () => {
    expect(fingerprint('wxp_test_key')).toMatch(/^[0-9a-z]+:[0-9a-f]{16}$/);
  });

  it('differs for keys one character apart, and is deterministic', () => {
    expect(fingerprint('wxp_aaaa')).not.toBe(fingerprint('wxp_aaab'));
    expect(fingerprint('wxp_aaaa')).toBe(fingerprint('wxp_aaaa'));
  });
});
