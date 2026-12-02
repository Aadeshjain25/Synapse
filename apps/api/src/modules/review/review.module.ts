import { Module } from '@nestjs/common';

import { GithubApiModule } from '../github/github-api.module';
import { AiReviewService } from './ai-review.service';
import { SynapseChatService } from './chat.service';
import { ReviewLlmService } from './review-llm.service';

/**
 * The review engine on pull requests: AI review for the PR bot and the
 * `@synapse` chat worker. Off unless REVIEW_PR_BOT=1.
 */
@Module({
  imports: [GithubApiModule],
  providers: [ReviewLlmService, AiReviewService, SynapseChatService],
  exports: [AiReviewService, ReviewLlmService],
})
export class ReviewModule {}
