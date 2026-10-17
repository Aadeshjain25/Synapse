import { Module } from '@nestjs/common';

import { ScansModule } from '../scans/scans.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ExploreController } from './explore.controller';
import { ExploreService } from './explore.service';

@Module({
  imports: [ScansModule, WorkspacesModule],
  controllers: [ExploreController],
  providers: [ExploreService],
})
export class ExploreModule {}
