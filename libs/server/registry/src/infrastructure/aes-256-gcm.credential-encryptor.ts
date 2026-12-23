import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  CredentialEncryptor,
  type EncryptedCredentials,
} from '../application/ports/credential-encryptor';

export class Aes256GcmCredentialEncryptor extends CredentialEncryptor {
  private readonly key: Buffer | undefined;

  constructor(encodedKey: string | undefined) {
    super();
    if (encodedKey === undefined) {
      this.key = undefined;
      return;
    }
    if (!/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)) {
      throw new Error('AG_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
    }
    const key = Buffer.from(encodedKey, 'base64');
    if (key.length !== 32) {
      throw new Error('AG_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
    }
    this.key = key;
  }

  encrypt(credentials: Readonly<Record<string, string>>): EncryptedCredentials {
    const key = this.requireKey();
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(credentials), 'utf8'),
      cipher.final(),
    ]);
    return { ciphertext, nonce, authTag: cipher.getAuthTag() };
  }

  decrypt(encrypted: EncryptedCredentials): Record<string, string> {
    const decipher = createDecipheriv('aes-256-gcm', this.requireKey(), encrypted.nonce);
    decipher.setAuthTag(encrypted.authTag);
    const plaintext = Buffer.concat([
      decipher.update(encrypted.ciphertext),
      decipher.final(),
    ]).toString('utf8');
    const credentials: unknown = JSON.parse(plaintext);
    if (
      typeof credentials !== 'object' ||
      credentials === null ||
      Array.isArray(credentials) ||
      !Object.values(credentials).every((value) => typeof value === 'string')
    ) {
      throw new Error('Decrypted MCP credentials have an invalid format');
    }
    return Object.fromEntries(Object.entries(credentials));
  }

  private requireKey(): Buffer {
    if (!this.key) {
      throw new Error('AG_CREDENTIAL_ENCRYPTION_KEY is required to store or use MCP credentials');
    }
    return this.key;
  }
}
