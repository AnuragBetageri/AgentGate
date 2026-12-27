import { IdentityError } from './identity-errors';

export class PasswordPolicyError extends IdentityError {
  constructor() {
    super('Password must be between 12 and 128 characters', 'IDENTITY_PASSWORD_POLICY');
  }
}

export function assertPasswordPolicy(password: string): void {
  const length = Array.from(password).length;
  if (length < 12 || length > 128) {
    throw new PasswordPolicyError();
  }
}
