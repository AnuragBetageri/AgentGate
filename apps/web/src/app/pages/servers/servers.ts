import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConsoleApi, errorMessage } from '../../core/console-api';
import { FilterListPipe, listFilterThreshold } from '../../core/filter-list.pipe';

@Component({
  selector: 'app-servers',
  imports: [FilterListPipe, FormsModule],
  templateUrl: './servers.html',
})
export class Servers {
  private readonly api = inject(ConsoleApi);
  private readonly changeDetector = inject(ChangeDetectorRef);
  servers: RegistryServer[] = [];
  tools: RegistryTool[] = [];
  serverFilter = '';
  toolFilter = '';
  protected readonly filterThreshold = listFilterThreshold;
  protected readonly serverText = (server: RegistryServer) =>
    `${server.name} ${server.prefix} ${server.environment} ${server.configuration.transport}`;
  protected readonly toolText = (tool: RegistryTool) =>
    `${tool.name} ${tool.description ?? ''} ${tool.riskLevel ?? 'unrated'} ${tool.enabled ? 'enabled' : 'disabled'}`;
  selectedServerId = '';
  credentialServerId = '';
  credentialServerName = '';
  replacementCredentials = '{}';
  serverName = '';
  prefix = '';
  environment: 'development' | 'staging' | 'production' = 'development';
  transport: 'http' | 'stdio' = 'http';
  url = 'http://localhost:4000/mcp';
  command = 'node';
  args = '[]';
  credentials = '{}';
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
      this.servers = await this.api.get<RegistryServer[]>('/servers');
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  async register(): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      const credentials = parseStringRecord(this.credentials);
      const configuration =
        this.transport === 'http'
          ? { transport: 'http', url: this.url }
          : { transport: 'stdio', command: this.command, args: parseStringArray(this.args) };
      await this.api.post('/servers', {
        name: this.serverName,
        prefix: this.prefix,
        environment: this.environment,
        configuration,
        credentials,
      });
      this.message = 'MCP server registered. Discover its tools to review them.';
      this.serverName = '';
      this.prefix = '';
      this.credentials = '{}';
      await this.load();
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async discover(server: RegistryServer): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      this.tools = await this.api.post<RegistryTool[]>(`/servers/${server.id}/discover`, {});
      this.selectedServerId = server.id;
      this.message = `Discovered ${this.tools.length} tools from ${server.name}.`;
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async showTools(server: RegistryServer): Promise<void> {
    this.error = '';
    this.selectedServerId = server.id;
    try {
      this.tools = await this.api.get<RegistryTool[]>(`/servers/${server.id}/tools`);
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  selectCredentialServer(server: RegistryServer): void {
    this.credentialServerId = server.id;
    this.credentialServerName = server.name;
    this.replacementCredentials = '{}';
  }

  async replaceCredentials(): Promise<void> {
    this.error = '';
    this.message = '';
    try {
      await this.api.put(`/servers/${this.credentialServerId}/credentials`, {
        credentials: parseStringRecord(this.replacementCredentials),
      });
      this.message = `Credentials updated for ${this.credentialServerName}.`;
      this.replacementCredentials = '{}';
      this.credentialServerId = '';
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }

  async updateTool(tool: RegistryTool): Promise<void> {
    if (!this.selectedServerId) {
      return;
    }
    const serverId = this.selectedServerId;
    this.error = '';
    try {
      await this.api.patch(`/servers/${serverId}/tools/${encodeURIComponent(tool.name)}`, {
        enabled: tool.enabled,
        riskLevel: tool.riskLevel ?? 'LOW',
      });
      this.message = `${tool.name} updated.`;
      this.tools = await this.api.get<RegistryTool[]>(`/servers/${serverId}/tools`);
    } catch (error) {
      this.error = errorMessage(error);
    } finally {
      this.changeDetector.markForCheck();
    }
  }
}

interface RegistryServer {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly environment: string;
  readonly configuration: { readonly transport: 'http' | 'stdio' };
}

interface RegistryTool {
  readonly name: string;
  readonly description?: string;
  readonly enabled: boolean;
  readonly riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null;
}

function parseStringRecord(input: string): Record<string, string> {
  const parsed: unknown = JSON.parse(input);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    !Object.values(parsed).every((value) => typeof value === 'string')
  ) {
    throw new TypeError('Credentials must be a JSON object with string values.');
  }
  const credentials: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') {
      throw new TypeError('Credentials must be a JSON object with string values.');
    }
    credentials[key] = value;
  }
  return credentials;
}

function parseStringArray(input: string): string[] {
  const parsed: unknown = JSON.parse(input);
  if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === 'string')) {
    throw new TypeError('Arguments must be a JSON array of strings.');
  }
  return parsed;
}
