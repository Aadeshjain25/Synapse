import { Module } from '@nestjs/common';

import { ExploreModule } from '../explore/explore.module';
import { ScansModule } from '../scans/scans.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ApiTokensController } from './api-tokens.controller';
import { ApiTokensService } from './api-tokens.service';
import { McpController } from './mcp.controller';
import { McpToolsService } from './mcp-tools.service';

/** Phase 3: MCP server for AI agents (Claude Code, Cursor…) + their tokens. */
@Module({
  imports: [ExploreModule, ScansModule, WorkspacesModule],
  controllers: [ApiTokensController, McpController],
  providers: [ApiTokensService, McpToolsService],
})
export class McpModule {}
