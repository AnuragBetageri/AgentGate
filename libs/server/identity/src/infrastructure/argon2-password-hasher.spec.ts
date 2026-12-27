import { Argon2PasswordHasher } from './argon2-password-hasher';

describe('Argon2PasswordHasher', () => {
  it('stores an Argon2id hash and verifies only the matching password', async () => {
    const hasher = new Argon2PasswordHasher();
    const password = 'correct horse battery staple';

    const passwordHash = await hasher.hash(password);

    expect(passwordHash).toMatch(/^\$argon2id\$/);
    await expect(hasher.verify(passwordHash, password)).resolves.toBe(true);
    await expect(hasher.verify(passwordHash, 'wrong password')).resolves.toBe(false);
  });
});
