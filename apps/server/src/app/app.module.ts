import { Module } from '@nestjs/common';
import { PlatformModule } from '@agentgate/server-platform';
import { McpProxyModule } from '@agentgate/server-mcp-proxy';

// Composition root: feature modules from libs/server/* are imported here and hold all logic.
@Module({
  imports: [PlatformModule, McpProxyModule],
})
export class AppModule {}
