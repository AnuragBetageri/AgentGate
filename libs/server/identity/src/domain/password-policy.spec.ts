import { assertPasswordPolicy } from './password-policy';

describe('password policy', () => {
  it('accepts a password at the minimum length', () => {
    expect(() => assertPasswordPolicy('123456789012')).not.toThrow();
  });

  it('accepts a password at the maximum length', () => {
    expect(() => assertPasswordPolicy('a'.repeat(128))).not.toThrow();
  });

  it.each(['short', 'a'.repeat(129)])('rejects passwords outside the length range', (password) => {
    expect(() => assertPasswordPolicy(password)).toThrow('between 12 and 128 characters');
  });
});
