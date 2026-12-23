import { Module } from '@nestjs/common';
import { DATABASE_CLIENT, DatabaseModule, type DatabaseClient } from '@agentgate/server-db';
import { IdentityModule } from '@agentgate/server-identity';
import { loadEnvironment } from '@agentgate/server-platform';
import { CredentialEncryptor } from './application/ports/credential-encryptor';
import { McpClientFactory } from './application/ports/mcp-client-factory';
import { ServerRegistryRepository } from './application/ports/server-registry.repository';
import { ServerRegistryService } from './application/server-registry.service';
import { Aes256GcmCredentialEncryptor } from './infrastructure/aes-256-gcm.credential-encryptor';
import { McpSdkClientFactory } from './infrastructure/mcp-sdk.client-factory';
import { PostgresServerRegistryRepository } from './infrastructure/postgres-server-registry.repository';
import { ServerRegistryController } from './interface/server-registry.controller';

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [ServerRegistryController],
  providers: [
    {
      provide: ServerRegistryRepository,
      useFactory: (database: DatabaseClient) => new PostgresServerRegistryRepository(database.pool),
      inject: [DATABASE_CLIENT],
    },
    {
      provide: CredentialEncryptor,
      useFactory: () => new Aes256GcmCredentialEncryptor(loadEnvironment().credentialEncryptionKey),
    },
    { provide: McpClientFactory, useClass: McpSdkClientFactory },
    {
      provide: ServerRegistryService,
      useFactory: (
        repository: ServerRegistryRepository,
        encryptor: CredentialEncryptor,
        clientFactory: McpClientFactory,
      ) => new ServerRegistryService(repository, encryptor, clientFactory),
      inject: [ServerRegistryRepository, CredentialEncryptor, McpClientFactory],
    },
  ],
  exports: [ServerRegistryService],
})
export class RegistryModule {}
