import type { DatabaseClient } from '@agentgate/server-db';

export class PostgresGatewayRateLimit {
  constructor(private readonly pool: DatabaseClient['pool']) {}

  async consume(userId: string): Promise<boolean> {
    const result = await this.pool.query<{ allowed: boolean }>(
      `WITH bucket AS (
         SELECT date_trunc('minute', statement_timestamp()) AS start
       ), personal AS (
         INSERT INTO gateway_rate_counters AS counter (scope, window_start, hits)
         SELECT $1, start, 1 FROM bucket
         ON CONFLICT (scope) DO UPDATE SET
           window_start = greatest(counter.window_start, excluded.window_start),
           hits = CASE WHEN counter.window_start >= excluded.window_start
                       THEN least(counter.hits + 1, 121) ELSE 1 END
         RETURNING hits
       ), shared AS (
         INSERT INTO gateway_rate_counters AS counter (scope, window_start, hits)
         SELECT 'gateway', start, 1 FROM bucket, personal WHERE personal.hits <= 120
         ON CONFLICT (scope) DO UPDATE SET
           window_start = greatest(counter.window_start, excluded.window_start),
           hits = CASE WHEN counter.window_start >= excluded.window_start
                       THEN least(counter.hits + 1, 1201) ELSE 1 END
         RETURNING hits
       )
       SELECT EXISTS (SELECT 1 FROM shared WHERE hits <= 1200) AS allowed`,
      [`user:${userId}`],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Gateway rate limiter did not return a decision');
    }
    return row.allowed;
  }
}
