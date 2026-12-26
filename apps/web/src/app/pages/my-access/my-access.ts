import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { ConsoleApi, errorMessage } from '../../core/console-api';

@Component({
  selector: 'app-my-access',
  imports: [DatePipe, FormsModule],
  templateUrl: './my-access.html',
})
export class MyAccess {
  private readonly api = inject(ConsoleApi);
  private readonly changeDetector = inject(ChangeDetectorRef);
  roles: { key: string; depth: number }[] = [];
  permissions: {
    role: string;
    toolPattern: string;
    effect: string;
    approverRole?: string;
    reason?: string;
  }[] = [];
  tokens: AgentToken[] = [];
  tokenName = '';
  expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
  newToken = '';
  error = '';
  message = '';
  loading = true;

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.error = '';
    this.loading = true;
    try {
      const [access, tokens] = await Promise.all([
        this.api.get<CurrentAccess>('/access/me'),
        this.api.get<AgentToken[]>('/agent-tokens'),
      ]);
      this.roles = access.roles;
      this.permissions = access.permissions;
      this.tokens = tokens;
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  async createToken(): Promise<void> {
    this.error = '';
    this.message = '';
    this.newToken = '';
    try {
      const result = await this.api.post<{ token: string; record: AgentToken }>('/agent-tokens', {
        name: this.tokenName,
        expiresAt: new Date(this.expiresAt).toISOString(),
      });
      this.newToken = result.token;
      this.tokenName = '';
      this.message = 'Token created. Copy it now; it will not be shown again.';
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async revokeToken(tokenId: string): Promise<void> {
    this.error = '';
    try {
      await this.api.delete(`/agent-tokens/${tokenId}`);
      this.message = 'Token revoked.';
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async copyConnection(snippet: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(snippet);
      this.message = 'Connection settings copied.';
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  get vsCodeSnippet(): string {
    return JSON.stringify(
      {
        servers: {
          AgentGate: {
            type: 'http',
            url: 'http://localhost:3000/mcp',
            headers: { Authorization: `Bearer ${this.newToken}` },
          },
        },
      },
      null,
      2,
    );
  }

  get cursorSnippet(): string {
    return JSON.stringify(this.mcpServersConfig, null, 2);
  }

  get claudeSnippet(): string {
    return JSON.stringify(this.mcpServersConfig, null, 2);
  }

  private get mcpServersConfig() {
    return {
      mcpServers: {
        agentgate: {
          url: 'http://localhost:3000/mcp',
          headers: { Authorization: `Bearer ${this.newToken}` },
        },
      },
    };
  }
}

interface AgentToken {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

interface CurrentAccess {
  readonly roles: { key: string; depth: number }[];
  readonly permissions: MyAccess['permissions'];
}
