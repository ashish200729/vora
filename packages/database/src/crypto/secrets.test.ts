import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from './secrets.js';

function createMasterKey(): string {
  return `base64:${randomBytes(32).toString('base64')}`;
}

describe('secret encryption', () => {
  it('round-trips plaintext with AES-256-GCM', () => {
    const masterKey = createMasterKey();
    const encrypted = encryptSecret('super-secret-value', {
      masterKey,
      keyVersion: 3,
    });

    expect(encrypted.algorithm).toBe('aes-256-gcm');
    expect(encrypted.keyVersion).toBe(3);
    expect(encrypted.ciphertext).not.toContain('super-secret-value');
    expect(decryptSecret(encrypted, { masterKey })).toBe('super-secret-value');
  });

  it('uses a unique nonce for every encryption', () => {
    const masterKey = createMasterKey();
    const first = encryptSecret('same-value', { masterKey });
    const second = encryptSecret('same-value', { masterKey });

    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it('rejects tampered ciphertext', () => {
    const masterKey = createMasterKey();
    const encrypted = encryptSecret('secret', { masterKey });
    const ciphertext = Buffer.from(encrypted.ciphertext, 'base64');
    ciphertext[0] = (ciphertext[0] ?? 0) ^ 1;

    expect(() =>
      decryptSecret(
        {
          ...encrypted,
          ciphertext: ciphertext.toString('base64'),
        },
        { masterKey },
      ),
    ).toThrow();
  });

  it('rejects invalid master key lengths', () => {
    expect(() => encryptSecret('secret', { masterKey: 'too-short' })).toThrow(/32 bytes/);
  });
});
