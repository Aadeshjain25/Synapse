import { Module } from '@nestjs/common';

import { WorkspacesModule } from '../workspaces/workspaces.module';
import {
  OnboardingController,
  OnboardingService,
} from './onboarding.controller';

@Module({
  imports: [WorkspacesModule],
  controllers: [OnboardingController],
  providers: [OnboardingService],
})
export class OnboardingModule {}
