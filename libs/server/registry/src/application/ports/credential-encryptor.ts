export interface EncryptedCredentials {
  readonly ciphertext: Buffer;
  readonly nonce: Buffer;
  readonly authTag: Buffer;
}

export abstract class CredentialEncryptor {
  abstract encrypt(credentials: Readonly<Record<string, string>>): EncryptedCredentials;
  abstract decrypt(encrypted: EncryptedCredentials): Record<string, string>;
}
