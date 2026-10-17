import { Module } from '@nestjs/common';

import { GithubApiModule } from '../github/github-api.module';
import { ScansModule } from '../scans/scans.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ExploreController } from './explore.controller';
import { ExploreService } from './explore.service';

@Module({
  imports: [ScansModule, WorkspacesModule, GithubApiModule],
  controllers: [ExploreController],
  providers: [ExploreService],
  exports: [ExploreService],
})
export class ExploreModule {}
