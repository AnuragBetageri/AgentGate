import { assertPasswordPolicy } from '../domain/password-policy';
import { IdentityRepository, PasswordHasher, type UserProfile } from './ports/identity.repository';

export class BootstrapAdminUseCase {
  constructor(
    private readonly repository: IdentityRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async execute(email: string, temporaryPassword: string): Promise<UserProfile> {
    assertPasswordPolicy(temporaryPassword);
    return this.repository.bootstrapAdmin({
      email: email.trim().toLowerCase(),
      passwordHash: await this.passwordHasher.hash(temporaryPassword),
      consoleRole: 'admin',
    });
  }
}
