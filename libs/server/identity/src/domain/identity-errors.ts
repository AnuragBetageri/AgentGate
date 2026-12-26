export class IdentityError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidCredentialsError extends IdentityError {
  constructor() {
    super('Invalid email or password', 'IDENTITY_INVALID_CREDENTIALS');
  }
}

export class DuplicateEmailError extends IdentityError {
  constructor() {
    super('A user with this email already exists', 'IDENTITY_EMAIL_EXISTS');
  }
}

export class UserNotFoundError extends IdentityError {
  constructor() {
    super('User not found', 'IDENTITY_USER_NOT_FOUND');
  }
}

export class AgentTokenNotFoundError extends IdentityError {
  constructor() {
    super('Agent token not found', 'IDENTITY_TOKEN_NOT_FOUND');
  }
}

export class InvalidTokenExpiryError extends IdentityError {
  constructor() {
    super('Agent token expiry must be in the future', 'IDENTITY_INVALID_TOKEN_EXPIRY');
  }
}

export class SelfDeactivationError extends IdentityError {
  constructor() {
    super('You cannot deactivate your own account', 'IDENTITY_SELF_DEACTIVATION');
  }
}

export class InvalidAgentTokenNameError extends IdentityError {
  constructor() {
    super('Agent token name must be between 1 and 100 characters', 'IDENTITY_INVALID_TOKEN_NAME');
  }
}

export class BootstrapUnavailableError extends IdentityError {
  constructor() {
    super(
      'Bootstrap admin is only available before the first user is created',
      'IDENTITY_BOOTSTRAP_UNAVAILABLE',
    );
  }
}

export class LastAdminDeactivationError extends IdentityError {
  constructor() {
    super('The last active admin cannot be deactivated', 'IDENTITY_LAST_ADMIN');
  }
}

export class PasswordReuseError extends IdentityError {
  constructor() {
    super('New password must be different from the current password', 'IDENTITY_PASSWORD_REUSE');
  }
}
