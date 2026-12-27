import { Aes256GcmCredentialEncryptor } from './aes-256-gcm.credential-encryptor';

describe('Aes256GcmCredentialEncryptor', () => {
  const key = Buffer.alloc(32, 7).toString('base64');

  it('round-trips credentials while using a fresh nonce each time', () => {
    const encryptor = new Aes256GcmCredentialEncryptor(key);
    const credentials = { Authorization: 'Bearer test-secret' };

    const first = encryptor.encrypt(credentials);
    const second = encryptor.encrypt(credentials);

    expect(encryptor.decrypt(first)).toEqual(credentials);
    expect(second.nonce).not.toEqual(first.nonce);
    expect(first.ciphertext.toString('utf8')).not.toContain('test-secret');
  });

  it('rejects tampered ciphertext and authentication tags', () => {
    const encryptor = new Aes256GcmCredentialEncryptor(key);
    const encrypted = encryptor.encrypt({ token: 'secret' });
    const changed = Buffer.from(encrypted.ciphertext);
    changed[0] = (changed[0] ?? 0) ^ 1;

    expect(() => encryptor.decrypt({ ...encrypted, ciphertext: changed })).toThrow();
    expect(() => encryptor.decrypt({ ...encrypted, authTag: Buffer.alloc(16) })).toThrow();
  });

  it('rejects missing and malformed keys', () => {
    expect(() => new Aes256GcmCredentialEncryptor(undefined).encrypt({})).toThrow(
      'AG_CREDENTIAL_ENCRYPTION_KEY',
    );
    expect(() => new Aes256GcmCredentialEncryptor(Buffer.alloc(16).toString('base64'))).toThrow(
      'AG_CREDENTIAL_ENCRYPTION_KEY',
    );
  });
});
