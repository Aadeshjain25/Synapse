import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ExploreModule } from '../explore/explore.module';
import { GithubApiModule } from '../github/github-api.module';
import { HistoryModule } from '../history/history.module';
import { McpModule } from '../mcp/mcp.module';
import { ScansModule } from '../scans/scans.module';
import {
  PublicReposController,
  PublicReposListController,
} from './public-repos.controller';
import { PublicMcpController } from './public-mcp.controller';
import { AnswerCheckService } from './answer-check.service';
import { PublicEventsService } from './public-events.service';
import { PublicReposService } from './public-repos.service';

@Module({
  imports: [
    AuthModule,
    ExploreModule,
    GithubApiModule,
    HistoryModule,
    McpModule,
    ScansModule,
  ],
  controllers: [
    PublicReposListController,
    PublicReposController,
    PublicMcpController,
  ],
  providers: [PublicReposService, AnswerCheckService, PublicEventsService],
  exports: [PublicReposService],
})
export class PublicReposModule {}
