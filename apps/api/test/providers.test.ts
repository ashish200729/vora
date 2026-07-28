import { describe, expect, it } from 'vitest';
import {
  assertProviderBaseUrlAllowed,
  normalizeProviderBaseUrl,
} from '../src/services/providers.js';
import { ApiError } from '../src/lib/errors.js';

describe('normalizeProviderBaseUrl', () => {
  it('appends /v1 when the URL has no path', () => {
    expect(normalizeProviderBaseUrl('https://api.groq.com')).toBe('https://api.groq.com/v1');
  });

  it('preserves an explicit /v1 path and strips trailing slash', () => {
    expect(normalizeProviderBaseUrl('https://api.openai.com/v1/')).toBe(
      'https://api.openai.com/v1',
    );
  });

  it('preserves custom gateway paths', () => {
    expect(normalizeProviderBaseUrl('https://gateway.example.com/openai/v1')).toBe(
      'https://gateway.example.com/openai/v1',
    );
  });

  it('does not append /v1 for native provider endpoints', () => {
    expect(normalizeProviderBaseUrl('http://127.0.0.1:11434', false)).toBe(
      'http://127.0.0.1:11434',
    );
  });

  it('rejects non-http protocols', () => {
    expect(() => normalizeProviderBaseUrl('ftp://example.com')).toThrow(ApiError);
  });
});

describe('assertProviderBaseUrlAllowed', () => {
  it('blocks private hosts by default', () => {
    expect(() => assertProviderBaseUrlAllowed('http://127.0.0.1:11434/v1')).toThrow(ApiError);
  });

  it('allows private hosts when opted in', () => {
    expect(() => assertProviderBaseUrlAllowed('http://127.0.0.1:11434/v1', true)).not.toThrow();
  });
});
