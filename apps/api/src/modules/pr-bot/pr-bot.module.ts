import { Module } from '@nestjs/common';

import { ExploreModule } from '../explore/explore.module';
import { GithubApiModule } from '../github/github-api.module';
import { ScansModule } from '../scans/scans.module';
import { PrReviewService } from './pr-review.service';

/** Phase 3: the PR bot (comment worker). Webhooks enqueue `pr-review` jobs. */
@Module({
  imports: [GithubApiModule, ScansModule, ExploreModule],
  providers: [PrReviewService],
  exports: [PrReviewService],
})
export class PrBotModule {}
