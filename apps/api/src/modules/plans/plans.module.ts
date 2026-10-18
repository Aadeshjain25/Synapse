import { Global, Module } from '@nestjs/common';

import { WorkspacesModule } from '../workspaces/workspaces.module';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';

/** Global so any module can check limits without importing this one. */
@Global()
@Module({
  imports: [WorkspacesModule],
  controllers: [PlansController],
  providers: [PlansService],
  exports: [PlansService],
})
export class PlansModule {}
