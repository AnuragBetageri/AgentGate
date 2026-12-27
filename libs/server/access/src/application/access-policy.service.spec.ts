import { AccessPolicyService } from './access-policy.service';
import { AccessRepository, type AccessPolicySnapshot } from './ports/access.repository';

class TestAccessRepository extends AccessRepository {
  snapshot: AccessPolicySnapshot = {
    roleDepths: { INTERN: 0 },
    permissions: [
      { role: 'INTERN', toolPattern: 'github__*', effect: 'ALLOW' },
      { role: 'INTERN', toolPattern: 'pgprod__*', effect: 'DENY' },
    ],
  };

  override async loadPolicySnapshot(): Promise<AccessPolicySnapshot> {
    return this.snapshot;
  }

  override async listRoles() {
    return [];
  }

  override async listPermissions() {
    return [];
  }

  override async createPermission(): Promise<string | undefined> {
    return undefined;
  }

  override async deletePermission(): Promise<boolean> {
    return false;
  }

  override async assignUserRole(): Promise<boolean> {
    return false;
  }

  override async revokeUserRole(): Promise<boolean> {
    return false;
  }
}

describe('AccessPolicyService', () => {
  it('evaluates a user against their role snapshot with default deny', async () => {
    const service = new AccessPolicyService(new TestAccessRepository());

    await expect(
      service.evaluate('user-1', 'github__get_file_contents', {}),
    ).resolves.toMatchObject({
      effect: 'ALLOW',
    });
    await expect(service.evaluate('user-1', 'pgprod__query', {})).resolves.toMatchObject({
      effect: 'DENY',
    });
    await expect(service.evaluate('user-1', 'tickets__delete', {})).resolves.toMatchObject({
      effect: 'DENY',
    });
    await expect(service.isToolVisible('user-1', 'github__get_file_contents')).resolves.toBe(true);
    await expect(service.isToolVisible('user-1', 'tickets__delete')).resolves.toBe(false);
  });
});
