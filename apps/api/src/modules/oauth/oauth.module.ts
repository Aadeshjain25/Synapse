import { Module } from '@nestjs/common';

import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ConnectedAppsController, OAuthController } from './oauth.controller';
import { OAuthService } from './oauth.service';

/** "Sign in with Synapse" for MCP clients (OAuth 2.1 + PKCE + DCR). */
@Module({
  imports: [WorkspacesModule],
  controllers: [OAuthController, ConnectedAppsController],
  providers: [OAuthService],
  exports: [OAuthService],
})
export class OAuthModule {}
