import { Module } from '@nestjs/common';

import { GithubApiModule } from '../github/github-api.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { FetchRepositoryStep } from './pipeline/fetch-repository.step';
import { SCAN_STEPS, type ScanStep } from './pipeline/scan-context';
import { ScanRunnerService } from './scan-runner.service';
import { ScansController } from './scans.controller';
import { ScansService } from './scans.service';

@Module({
  imports: [WorkspacesModule, GithubApiModule],
  controllers: [ScansController],
  providers: [
    ScansService,
    ScanRunnerService,
    FetchRepositoryStep,
    // The pipeline, in order: fetch → parse → analyse.
    {
      provide: SCAN_STEPS,
      inject: [FetchRepositoryStep],
      useFactory: (fetch: FetchRepositoryStep): ScanStep[] => [fetch],
    },
  ],
  exports: [ScansService],
})
export class ScansModule {}
