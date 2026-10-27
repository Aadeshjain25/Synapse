import { Module } from '@nestjs/common';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import appConfig from './config/app.config';
import authConfig from './config/auth.config';
import aiConfig from './config/ai.config';
import githubConfig from './config/github.config';
import notifyConfig from './config/notify.config';
import razorpayConfig from './config/razorpay.config';
import jobsConfig from './config/jobs.config';
import { validationOptions, validationSchema } from './config/env.validation';
import { PrismaModule } from './core/database/prisma.module';
import { JobsModule } from './core/jobs/jobs.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { GithubModule } from './modules/github/github.module';
import { ExploreModule } from './modules/explore/explore.module';
import { HealthModule } from './modules/health/health.module';
import { HistoryModule } from './modules/history/history.module';
import { McpModule } from './modules/mcp/mcp.module';
import { OAuthModule } from './modules/oauth/oauth.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { AdminModule } from './modules/admin/admin.controller';
import { BillingModule } from './modules/billing/billing.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PlansModule } from './modules/plans/plans.module';
import { PrBotModule } from './modules/pr-bot/pr-bot.module';
import { RepositoriesModule } from './modules/repositories/repositories.module';
import { ScansModule } from './modules/scans/scans.module';
import { PublicReposModule } from './modules/public-repos/public-repos.module';
import { WaitlistModule } from './modules/waitlist/waitlist.module';
import { WorkspacesModule } from './modules/workspaces/workspaces.module';

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      load: [
        appConfig,
        authConfig,
        githubConfig,
        jobsConfig,
        razorpayConfig,
        notifyConfig,
        aiConfig,
      ],
      validationSchema,
      validationOptions,
    }),
    // Global default: 100 requests / minute / IP. Auth endpoints are stricter.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),

    PrismaModule,
    JobsModule,
    AuthModule,
    WorkspacesModule,
    NotificationsModule,
    AdminModule,
    PlansModule,
    BillingModule,
    GithubModule,
    RepositoriesModule,
    ScansModule,
    HistoryModule,
    ExploreModule,
    PrBotModule,
    McpModule,
    OAuthModule,
    OnboardingModule,
    HealthModule,
    PublicReposModule,
    WaitlistModule,
  ],
  providers: [
    // Order matters: rate-limit first, then authenticate.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    // Reports unexpected errors (not 4xx) to Sentry when SENTRY_DSN is set.
    { provide: APP_FILTER, useClass: SentryGlobalFilter },
  ],
})
export class AppModule {}
