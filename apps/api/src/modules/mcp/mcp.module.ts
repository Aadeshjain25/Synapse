import { Module } from '@nestjs/common';

import { ExploreModule } from '../explore/explore.module';
import { GithubApiModule } from '../github/github-api.module';
import { OAuthModule } from '../oauth/oauth.module';
import { ReviewModule } from '../review/review.module';
import { ScansModule } from '../scans/scans.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ApiTokensController } from './api-tokens.controller';
import { ApiTokensService } from './api-tokens.service';
import { CommitHistoryService } from './commit-history.service';
import { McpController } from './mcp.controller';
import { McpToolsService } from './mcp-tools.service';

/** Phase 3: MCP server for AI agents (Claude Code, Cursor…) + their tokens. */
@Module({
  imports: [
    ExploreModule,
    GithubApiModule,
    OAuthModule,
    ReviewModule,
    ScansModule,
    WorkspacesModule,
  ],
  controllers: [ApiTokensController, McpController],
  providers: [ApiTokensService, CommitHistoryService, McpToolsService],
  exports: [McpToolsService],
})
export class McpModule {}
