import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH_BYTES = 32;
const NONCE_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

export interface EncryptedSecret {
  algorithm: typeof ALGORITHM;
  ciphertext: string;
  nonce: string;
  authTag: string;
  keyVersion: number;
}

export interface SecretCryptoOptions {
  masterKey?: string;
  keyVersion?: number;
}

function decodeMasterKey(encodedKey: string): Buffer {
  const value = encodedKey.trim();
  let key: Buffer;

  if (value.startsWith('hex:')) {
    key = Buffer.from(value.slice(4), 'hex');
  } else if (value.startsWith('base64:')) {
    key = Buffer.from(value.slice(7), 'base64');
  } else if (/^[0-9a-fA-F]{64}$/.test(value)) {
    key = Buffer.from(value, 'hex');
  } else {
    const base64Key = Buffer.from(value, 'base64');
    key = base64Key.length === KEY_LENGTH_BYTES ? base64Key : Buffer.from(value, 'utf8');
  }

  if (key.length !== KEY_LENGTH_BYTES) {
    throw new Error(
      'VORA_MASTER_KEY must decode to exactly 32 bytes (base64, hex, or 32 UTF-8 bytes)',
    );
  }

  return key;
}

function getMasterKey(override?: string): Buffer {
  const encodedKey = override ?? process.env.VORA_MASTER_KEY;

  if (!encodedKey) {
    throw new Error('VORA_MASTER_KEY is required to encrypt or decrypt secrets');
  }

  return decodeMasterKey(encodedKey);
}

function additionalAuthenticatedData(keyVersion: number): Buffer {
  return Buffer.from(`vora-secret:v${keyVersion}`, 'utf8');
}

export function encryptSecret(
  plaintext: string,
  options: SecretCryptoOptions = {},
): EncryptedSecret {
  const keyVersion = options.keyVersion ?? 1;

  if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) {
    throw new Error('Secret key version must be a positive integer');
  }

  const key = getMasterKey(options.masterKey);
  const nonce = randomBytes(NONCE_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  cipher.setAAD(additionalAuthenticatedData(keyVersion));

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    algorithm: ALGORITHM,
    ciphertext: ciphertext.toString('base64'),
    nonce: nonce.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion,
  };
}

export function decryptSecret(
  encrypted: EncryptedSecret,
  options: Omit<SecretCryptoOptions, 'keyVersion'> = {},
): string {
  if (encrypted.algorithm !== ALGORITHM) {
    throw new Error(`Unsupported secret encryption algorithm: ${encrypted.algorithm}`);
  }

  const key = getMasterKey(options.masterKey);
  const nonce = Buffer.from(encrypted.nonce, 'base64');
  const authTag = Buffer.from(encrypted.authTag, 'base64');

  if (nonce.length !== NONCE_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Encrypted secret has an invalid nonce or authentication tag');
  }

  const decipher = createDecipheriv(ALGORITHM, key, nonce, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAAD(additionalAuthenticatedData(encrypted.keyVersion));
  decipher.setAuthTag(authTag);

  return Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function secretValuesEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');

  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}
