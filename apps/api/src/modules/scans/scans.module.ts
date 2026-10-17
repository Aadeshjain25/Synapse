import { Module } from '@nestjs/common';

import { WorkspacesModule } from '../workspaces/workspaces.module';
import { SCAN_STEPS, type ScanStep } from './pipeline/scan-context';
import { ScanRunnerService } from './scan-runner.service';
import { ScansController } from './scans.controller';
import { ScansService } from './scans.service';

@Module({
  imports: [WorkspacesModule],
  controllers: [ScansController],
  providers: [
    ScansService,
    ScanRunnerService,
    // The pipeline, in order. Steps are added as Phase 2 lands (fetch → parse → analyse).
    { provide: SCAN_STEPS, useFactory: (): ScanStep[] => [] },
  ],
  exports: [ScansService],
})
export class ScansModule {}
