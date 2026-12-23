import type { EncryptedCredentials } from './credential-encryptor';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export const registryEnvironments = ['development', 'staging', 'production'] as const;
export type RegistryEnvironment = (typeof registryEnvironments)[number];
export const toolRiskLevels = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type ToolRiskLevel = (typeof toolRiskLevels)[number];

export interface HttpServerConfiguration {
  readonly transport: 'http';
  readonly url: string;
}

export interface StdioServerConfiguration {
  readonly transport: 'stdio';
  readonly command: string;
  readonly args: readonly string[];
}

export type ServerConfiguration = HttpServerConfiguration | StdioServerConfiguration;

export interface RegisterServerInput {
  readonly name: string;
  readonly prefix: string;
  readonly environment: RegistryEnvironment;
  readonly configuration: ServerConfiguration;
}

export interface RegistryServer extends RegisterServerInput {
  readonly id: string;
  readonly createdAt: Date;
}

export interface ServerConnection extends RegistryServer {
  readonly credentials: Readonly<Record<string, string>>;
}

export interface RegistryTool extends Tool {
  readonly enabled: boolean;
  readonly riskLevel: ToolRiskLevel | null;
  readonly discoveredAt: Date;
}

export interface EnabledRegistryTool {
  readonly server: RegistryServer;
  readonly tool: RegistryTool;
}

export abstract class ServerRegistryRepository {
  abstract registerServer(
    server: RegisterServerInput,
    credentials: EncryptedCredentials,
  ): Promise<RegistryServer>;
  abstract listServers(): Promise<RegistryServer[]>;
  abstract findServer(serverId: string): Promise<RegistryServer | undefined>;
  abstract findConnection(
    serverId: string,
  ): Promise<
    { readonly server: RegistryServer; readonly credentials: EncryptedCredentials } | undefined
  >;
  abstract replaceCredentials(
    serverId: string,
    credentials: EncryptedCredentials,
  ): Promise<boolean>;
  abstract saveDiscoveredTools(serverId: string, tools: readonly Tool[]): Promise<boolean>;
  abstract listTools(serverId: string): Promise<RegistryTool[] | undefined>;
  abstract setToolState(
    serverId: string,
    toolName: string,
    enabled: boolean,
    riskLevel: ToolRiskLevel,
  ): Promise<boolean>;
  abstract listEnabledTools(): Promise<EnabledRegistryTool[]>;
  abstract findEnabledTool(
    prefix: string,
    toolName: string,
  ): Promise<EnabledRegistryTool | undefined>;
}
