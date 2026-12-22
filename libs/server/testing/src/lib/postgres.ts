import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { configureContainerRuntime } from './container-runtime';

export async function startTestPostgres(): Promise<StartedPostgreSqlContainer> {
  configureContainerRuntime();
  return new PostgreSqlContainer('postgres:17-alpine').start();
}
