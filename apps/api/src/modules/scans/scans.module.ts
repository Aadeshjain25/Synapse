import { Module } from '@nestjs/common';

import { GithubApiModule } from '../github/github-api.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { CleanupStep } from './pipeline/cleanup.step';
import { FetchRepositoryStep } from './pipeline/fetch-repository.step';
import { ParseGraphStep } from './pipeline/parse-graph.step';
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
    ParseGraphStep,
    CleanupStep,
    // The pipeline, in order: fetch → parse → analyse.
    {
      provide: SCAN_STEPS,
      inject: [FetchRepositoryStep, ParseGraphStep, CleanupStep],
      useFactory: (
        fetch: FetchRepositoryStep,
        parse: ParseGraphStep,
        cleanup: CleanupStep,
      ): ScanStep[] => [fetch, parse, cleanup],
    },
  ],
  exports: [ScansService],
})
export class ScansModule {}
