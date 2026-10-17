import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { AuthModule } from '../auth/auth.module';
import { ScansModule } from '../scans/scans.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { GithubApiService } from './github-api.service';
import { GithubAuthService } from './github-auth.service';
import { GithubCallbacksController } from './github-callbacks.controller';
import { GithubInstallationsService } from './github-installations.service';
import { GithubStateService } from './github-state.service';
import { GithubWebhooksService } from './github-webhooks.service';
import { GithubWorkspaceController } from './github-workspace.controller';

@Module({
  imports: [JwtModule.register({}), AuthModule, WorkspacesModule, ScansModule],
  controllers: [GithubWorkspaceController, GithubCallbacksController],
  providers: [
    GithubApiService,
    GithubStateService,
    GithubInstallationsService,
    GithubAuthService,
    GithubWebhooksService,
  ],
})
export class GithubModule {}
