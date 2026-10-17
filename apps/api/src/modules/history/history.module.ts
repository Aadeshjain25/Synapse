import { Module } from '@nestjs/common';

import { GithubApiModule } from '../github/github-api.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { HistoryController } from './history.controller';
import { HistorySyncService } from './history-sync.service';

@Module({
  imports: [GithubApiModule, WorkspacesModule],
  controllers: [HistoryController],
  providers: [HistorySyncService],
  exports: [HistorySyncService],
})
export class HistoryModule {}
