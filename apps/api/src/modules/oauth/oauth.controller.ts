import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Membership } from '@prisma/client';
import type { Response } from 'express';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import {
  ApproveOAuthDto,
  ConnectedAppDto,
  OAuthClientInfoDto,
  OAuthRedirectDto,
} from './oauth.dto';
import { OAuthError, OAuthService } from './oauth.service';

/** RFC 6749 §5.2 error body; tokens and errors are never cached. */
function sendOAuth(res: Response, run: () => Promise<unknown>, status = 200) {
  res.set('Cache-Control', 'no-store').set('Pragma', 'no-cache');
  return run().then(
    (body) => res.status(status).json(body),
    (error: unknown) => {
      if (error instanceof OAuthError)
        return res
          .status(error.status)
          .json({ error: error.error, error_description: error.description });
      throw error;
    },
  );
}

/**
 * OAuth 2.1 for MCP clients. Discovery documents are also served at the web
 * origin's /.well-known/ paths (the web app rewrites them here).
 */
@ApiTags('oauth')
@Controller('oauth')
export class OAuthController {
  constructor(private readonly oauth: OAuthService) {}

  @Public()
  @SkipThrottle()
  @Get('metadata')
  @ApiExcludeEndpoint()
  metadata() {
    return this.oauth.authorizationServer();
  }

  @Public()
  @SkipThrottle()
  @Get('protected-resource')
  @ApiExcludeEndpoint()
  protectedResource() {
    return this.oauth.protectedResource();
  }

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiExcludeEndpoint()
  async register(
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    await sendOAuth(res, () => this.oauth.register(body ?? {}), 201);
  }

  @Public()
  @Post('token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiExcludeEndpoint()
  async token(
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    await sendOAuth(res, () => this.oauth.token(body ?? {}));
  }

  @Public()
  @Get('authorize/check')
  @ApiOperation({ summary: 'Consent page: which app is asking' })
  @ApiOkResponse({ type: OAuthClientInfoDto })
  check(
    @Query('client_id') clientId: string,
    @Query('redirect_uri') redirectUri: string,
  ): Promise<OAuthClientInfoDto> {
    return this.oauth.describe(clientId ?? '', redirectUri ?? '');
  }

  @Post('authorize')
  @ApiBearerAuth()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Consent page: the user allowed the app' })
  @ApiOkResponse({ type: OAuthRedirectDto })
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ApproveOAuthDto,
  ): Promise<OAuthRedirectDto> {
    return this.oauth.approve(user.id, dto);
  }
}

@ApiTags('oauth')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/connected-apps')
export class ConnectedAppsController {
  constructor(private readonly oauth: OAuthService) {}

  @Get()
  @ApiOperation({ summary: 'Apps I connected with "Sign in with Synapse"' })
  @ApiOkResponse({ type: ConnectedAppDto, isArray: true })
  list(
    @CurrentMembership() membership: Membership,
  ): Promise<ConnectedAppDto[]> {
    return this.oauth.list(membership.workspaceId, membership.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect an app' })
  @ApiNoContentResponse()
  async revoke(
    @CurrentMembership() membership: Membership,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.oauth.revoke(membership.workspaceId, membership.userId, id);
  }
}
