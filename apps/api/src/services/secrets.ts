import { desc, eq } from 'drizzle-orm';
import { encryptSecret, insertOutboxEvent, secrets, type DatabaseConnection } from '@vora/database';
import type { SecretScope } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { notFound } from '../lib/errors.js';

export interface SecretInput {
  name: string;
  scope: SecretScope;
  scopeId?: string | null;
  value: string;
  description?: string | null;
}

type SecretRow = typeof secrets.$inferSelect;
export type SecretMetadata = Omit<SecretRow, 'encryptedValue' | 'nonce' | 'authTag'> & {
  configured: true;
};

function metadata(row: SecretRow): SecretMetadata {
  const { encryptedValue: _encryptedValue, nonce: _nonce, authTag: _authTag, ...safe } = row;
  return { ...safe, configured: true };
}

export class SecretsService {
  constructor(
    private readonly connection: DatabaseConnection,
    private readonly masterKey?: string,
  ) {}

  async list(): Promise<SecretMetadata[]> {
    const db = productDatabase(this.connection);
    return (await db.select().from(secrets).orderBy(desc(secrets.updatedAt))).map(metadata);
  }

  async get(id: string): Promise<SecretMetadata> {
    const db = productDatabase(this.connection);
    const [secret] = await db.select().from(secrets).where(eq(secrets.id, id)).limit(1);
    if (!secret) throw notFound('SECRET_NOT_FOUND', 'Secret');
    return metadata(secret);
  }

  async create(input: SecretInput): Promise<SecretMetadata> {
    const db = productDatabase(this.connection);
    const encrypted = encryptSecret(input.value, { masterKey: this.masterKey });
    return db.transaction(async (tx) => {
      const [secret] = await tx
        .insert(secrets)
        .values({
          name: input.name,
          scope: input.scope,
          scopeId: input.scopeId,
          description: input.description,
          encryptedValue: encrypted.ciphertext,
          nonce: encrypted.nonce,
          authTag: encrypted.authTag,
          keyVersion: encrypted.keyVersion,
        })
        .returning();
      if (!secret) throw new Error('Secret insert returned no row');
      await insertOutboxEvent(tx, {
        aggregateType: 'secret',
        aggregateId: secret.id,
        eventType: 'secret.created',
        payload: { secretId: secret.id, name: secret.name, scope: secret.scope },
      });
      return metadata(secret);
    });
  }

  async update(
    id: string,
    input: Partial<Omit<SecretInput, 'value'>> & { value?: string },
  ): Promise<SecretMetadata> {
    const db = productDatabase(this.connection);
    const encrypted = input.value
      ? encryptSecret(input.value, { masterKey: this.masterKey })
      : undefined;
    const [secret] = await db
      .update(secrets)
      .set({
        name: input.name,
        scope: input.scope,
        scopeId: input.scopeId,
        description: input.description,
        encryptedValue: encrypted?.ciphertext,
        nonce: encrypted?.nonce,
        authTag: encrypted?.authTag,
        keyVersion: encrypted?.keyVersion,
        updatedAt: new Date(),
      })
      .where(eq(secrets.id, id))
      .returning();
    if (!secret) throw notFound('SECRET_NOT_FOUND', 'Secret');
    return metadata(secret);
  }

  async remove(id: string): Promise<void> {
    const db = productDatabase(this.connection);
    const [secret] = await db.delete(secrets).where(eq(secrets.id, id)).returning();
    if (!secret) throw notFound('SECRET_NOT_FOUND', 'Secret');
  }
}
