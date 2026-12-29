import type { OnModuleDestroy } from '@nestjs/common';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { AuthenticatedAgent } from '@agentgate/server-identity';
import { createHash, randomUUID } from 'node:crypto';
import type { McpGatewayDependencies } from '../interface/mcp-gateway.dependencies';
import { createMcpGatewayServer, listVisibleTools } from './mcp-gateway-server';

export interface McpSession {
  id: string;
  readonly agentId: string;
  readonly tokenId: string;
  readonly server: Server;
  readonly transport: StreamableHTTPServerTransport;
  lastActivity: number;
  openStreams: number;
  /** Fingerprint of the tool list the client last received; undefined until it lists tools. */
  listedFingerprint: string | undefined;
}

export interface McpSessionStoreOptions {
  readonly idleTimeoutMs: number;
  readonly sweepIntervalMs: number;
  readonly maxSessionsPerToken: number;
  readonly maxSessions: number;
}

const DEFAULT_OPTIONS: McpSessionStoreOptions = {
  idleTimeoutMs: 30 * 60_000,
  sweepIntervalMs: 60_000,
  maxSessionsPerToken: 16,
  maxSessions: 10_000,
};

/**
 * In-memory MCP sessions for this gateway instance. Sessions let the gateway push
 * `notifications/tools/list_changed` when a client's visible tool list changes.
 */
export class McpSessionStore implements OnModuleDestroy {
  private readonly sessions = new Map<string, McpSession>();
  private readonly options: McpSessionStoreOptions;
  private readonly sweepTimer: NodeJS.Timeout;
  private refreshing: Promise<void> | undefined;
  private refreshAgain = false;
  private closed = false;

  constructor(
    private readonly dependencies: McpGatewayDependencies,
    options: Partial<McpSessionStoreOptions> = {},
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.sweepTimer = setInterval(() => void this.refresh(), this.options.sweepIntervalMs);
    this.sweepTimer.unref();
  }

  /** Returns the session only when it belongs to the token presenting it. */
  find(sessionId: string, agent: AuthenticatedAgent): McpSession | undefined {
    const session = this.sessions.get(sessionId);
    if (!session || session.tokenId !== agent.tokenId || session.agentId !== agent.agentId) {
      return undefined;
    }
    session.lastActivity = Date.now();
    return session;
  }

  /** Creates a session-capable server and transport; it is stored once initialization succeeds. */
  async open(agent: AuthenticatedAgent): Promise<McpSession> {
    // The callbacks below run only after `session` is initialized (during request handling).
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      onsessioninitialized: (sessionId) => {
        session.id = sessionId;
        this.register(session);
      },
    });
    const server = createMcpGatewayServer(
      agent.agentId,
      agent.tokenId,
      this.dependencies.registry,
      this.dependencies.auditWriter,
      this.dependencies.accessPolicy,
      this.dependencies.approvals,
      (tools) => {
        session.listedFingerprint = fingerprint(tools);
      },
    );
    const session: McpSession = {
      id: '',
      agentId: agent.agentId,
      tokenId: agent.tokenId,
      server,
      transport,
      lastActivity: Date.now(),
      openStreams: 0,
      listedFingerprint: undefined,
    };
    server.onclose = () => {
      if (this.sessions.get(session.id) === session) {
        this.sessions.delete(session.id);
      }
    };
    await server.connect(transport);
    return session;
  }

  async close(session: McpSession): Promise<void> {
    if (this.sessions.get(session.id) === session) {
      this.sessions.delete(session.id);
    }
    await session.server.close().catch(() => undefined);
  }

  get size(): number {
    return this.sessions.size;
  }

  /**
   * Expires idle sessions, closes sessions whose token is no longer usable, and notifies
   * clients whose visible tool list differs from the one they last received.
   */
  refresh(): Promise<void> {
    if (this.closed) {
      return Promise.resolve();
    }
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.refreshAgain = false;
        try {
          await this.refreshOnce();
        } catch {
          // A failed refresh is retried on the next change notification or sweep.
        }
      } while (this.refreshAgain && !this.closed);
    })().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  async onModuleDestroy(): Promise<void> {
    this.closed = true;
    clearInterval(this.sweepTimer);
    await Promise.all([...this.sessions.values()].map((session) => this.close(session)));
  }

  private register(session: McpSession): void {
    this.sessions.set(session.id, session);
    const forToken = [...this.sessions.values()].filter(
      (candidate) => candidate.tokenId === session.tokenId,
    );
    this.evictLeastRecentlyUsed(forToken, this.options.maxSessionsPerToken);
    this.evictLeastRecentlyUsed([...this.sessions.values()], this.options.maxSessions);
  }

  private evictLeastRecentlyUsed(sessions: McpSession[], limit: number): void {
    const excess = sessions.length - limit;
    if (excess <= 0) {
      return;
    }
    sessions
      .sort((left, right) => left.lastActivity - right.lastActivity)
      .slice(0, excess)
      .forEach((session) => void this.close(session));
  }

  private async refreshOnce(): Promise<void> {
    const now = Date.now();
    for (const session of [...this.sessions.values()]) {
      if (session.openStreams === 0 && now - session.lastActivity > this.options.idleTimeoutMs) {
        await this.close(session);
      }
    }
    if (this.sessions.size === 0) {
      return;
    }

    const activeTokens = await this.dependencies.authenticator.activeTokenIds([
      ...new Set([...this.sessions.values()].map((session) => session.tokenId)),
    ]);
    for (const session of [...this.sessions.values()]) {
      if (!activeTokens.has(session.tokenId)) {
        await this.close(session);
      }
    }

    const listed = [...this.sessions.values()].filter(
      (session) => session.listedFingerprint !== undefined,
    );
    if (listed.length === 0) {
      return;
    }
    const tools = await this.dependencies.registry.listEnabledTools();
    const fingerprints = new Map<string, string>();
    for (const session of listed) {
      let current = fingerprints.get(session.agentId);
      if (current === undefined) {
        current = fingerprint(
          await listVisibleTools(session.agentId, tools, this.dependencies.accessPolicy),
        );
        fingerprints.set(session.agentId, current);
      }
      // The stored fingerprint only changes when the client lists tools again, so a
      // notification missed while its stream was reconnecting is sent on the next refresh.
      if (current !== session.listedFingerprint && this.sessions.get(session.id) === session) {
        await session.server.sendToolListChanged().catch(() => undefined);
      }
    }
  }
}

function fingerprint(tools: readonly Tool[]): string {
  return createHash('sha256').update(JSON.stringify(tools)).digest('hex');
}
