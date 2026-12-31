import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';

const CHANNEL = 'gateway_tools_changed';

/**
 * Listens for database changes that can alter an agent's visible tools and calls
 * `onChange` (debounced). Reconnects after connection errors.
 */
export class PostgresToolListChangeListener implements OnModuleInit, OnModuleDestroy {
  private client: PoolClient | undefined;
  private debounceTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    private readonly pool: Pool,
    private readonly onChange: () => unknown,
    private readonly debounceMs = 250,
    private readonly retryMs = 5_000,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.start().catch(() => this.scheduleRestart());
  }

  async start(): Promise<void> {
    if (this.stopped || this.client) {
      return;
    }
    const client = await this.pool.connect();
    try {
      await client.query(`LISTEN ${CHANNEL}`);
    } catch (error) {
      client.release(true);
      throw error;
    }
    client.on('notification', this.handleNotification);
    client.on('error', this.handleError);
    this.client = client;
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.debounceTimer);
    clearTimeout(this.retryTimer);
    const client = this.client;
    this.client = undefined;
    if (!client) {
      return;
    }
    client.removeListener('notification', this.handleNotification);
    client.removeListener('error', this.handleError);
    try {
      await client.query(`UNLISTEN ${CHANNEL}`);
      client.release();
    } catch {
      client.release(true);
    }
  }

  private readonly handleNotification = (): void => {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => void this.onChange(), this.debounceMs);
    this.debounceTimer.unref();
  };

  private readonly handleError = (): void => {
    const client = this.client;
    this.client = undefined;
    if (client) {
      client.removeListener('notification', this.handleNotification);
      client.removeListener('error', this.handleError);
      client.release(true);
    }
    this.scheduleRestart();
  };

  private scheduleRestart(): void {
    if (this.stopped) {
      return;
    }
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.start()
        // Changes made while disconnected may have been missed.
        .then(() => this.onChange())
        .catch(() => this.scheduleRestart());
    }, this.retryMs);
    this.retryTimer.unref();
  }
}
