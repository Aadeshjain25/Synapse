import {
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  HttpException,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import {
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import type { AppConfig } from '../../config/app.config';
import { setAuthCookies } from '../auth/auth.cookies';
import type { ClientInfo } from '../auth/auth.types';
import { Public } from '../auth/decorators/public.decorator';
import type { AuthConfig } from '../../config/auth.config';
import { GithubApiService } from './github-api.service';
import { GithubAuthService } from './github-auth.service';
import { GithubInstallationsService } from './github-installations.service';
import {
  GITHUB_NONCE_COOKIE,
  GithubStateService,
} from './github-state.service';
import {
  GithubWebhooksService,
  WebhookResult,
} from './github-webhooks.service';

/** Turn any failure into a short code the web app can show (?error=code). */
function errorCode(error: unknown): string {
  if (error instanceof HttpException) {
    const message = error.message;
    if (/^[a-z_]+$/.test(message)) return message; // already a code
    switch (error.getStatus()) {
      case 401:
        return 'invalid_state';
      case 403:
        return 'forbidden';
      case 409:
        return 'conflict';
      default:
        return 'github_error';
    }
  }
  return 'github_error';
}

/**
 * Browser-facing GitHub endpoints (redirects) + the webhook receiver.
 * All @Public: the browser arrives from github.com, and webhooks come from
 * GitHub's servers. Trust comes from the signed state / HMAC signature instead.
 */
@ApiTags('github')
@Controller()
export class GithubCallbacksController {
  private readonly logger = new Logger(GithubCallbacksController.name);
  private readonly webUrl: string;
  private readonly auth: AuthConfig;

  constructor(
    private readonly github: GithubApiService,
    private readonly state: GithubStateService,
    private readonly installations: GithubInstallationsService,
    private readonly githubAuth: GithubAuthService,
    private readonly webhooks: GithubWebhooksService,
    configService: ConfigService,
  ) {
    this.webUrl = configService.getOrThrow<AppConfig>('app').webUrl;
    this.auth = configService.getOrThrow<AuthConfig>('auth');
  }

  // ─── Sign in with GitHub ────────────────────────────────────────────────

  @Public()
  @Get('auth/github/login')
  @ApiOperation({
    summary: 'Sign in with GitHub — open in the browser (redirects to GitHub)',
  })
  login(@Res() res: Response): void {
    if (!this.github.enabled)
      return res.redirect(`${this.webUrl}/login?error=github_disabled`);
    const nonce = this.state.newNonce();
    res.cookie(GITHUB_NONCE_COOKIE, nonce, this.state.cookieOptions());
    res.redirect(
      this.github.authorizeUrl(this.state.sign({ purpose: 'login', nonce })),
    );
  }

  /**
   * One OAuth callback for two purposes, told apart by the signed state:
   *  • login → sign the user in
   *  • link  → prove the user can access an installation, then link it
   */
  @Public()
  @Get('auth/github/callback')
  @ApiExcludeEndpoint()
  async oauthCallback(
    @Query('code') code: string | undefined,
    @Query('state') stateParam: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const cookieNonce = this.nonceFrom(req);
    res.clearCookie(GITHUB_NONCE_COOKIE, this.state.cookieOptions());

    // Peek at the purpose to know where to send errors; verify() below is the real check.
    const purpose = stateParam?.includes('.')
      ? this.peekPurpose(stateParam)
      : undefined;

    if (purpose === 'link') {
      let workspaceId = '';
      try {
        const state = this.state.verify(stateParam, cookieNonce, 'link');
        workspaceId = state.workspaceId ?? '';
        if (oauthError || !code) throw new HttpException('denied', 400);
        const token = await this.github.exchangeCode(code);
        await this.installations.link(
          state.userId ?? '',
          workspaceId,
          state.installationId ?? '',
          token,
        );
        return res.redirect(
          `${this.webUrl}/workspaces/${workspaceId}?github=connected`,
        );
      } catch (error) {
        this.logger.warn(`GitHub link failed: ${String(error)}`);
        return res.redirect(
          `${this.webUrl}/workspaces/${workspaceId}?github_error=${errorCode(error)}`,
        );
      }
    }

    try {
      this.state.verify(stateParam, cookieNonce, 'login');
      if (oauthError || !code) throw new HttpException('denied', 400);
      const token = await this.github.exchangeCode(code);
      const issued = await this.githubAuth.login(token, this.client(req));
      setAuthCookies(res, issued, {
        secure: this.auth.cookieSecure,
        accessTtlSeconds: issued.expiresIn,
      });
      return res.redirect(`${this.webUrl}/workspaces`);
    } catch (error) {
      this.logger.warn(`GitHub login failed: ${String(error)}`);
      return res.redirect(`${this.webUrl}/login?error=${errorCode(error)}`);
    }
  }

  // ─── App installation ───────────────────────────────────────────────────

  /**
   * GitHub's "Setup URL": the browser lands here after installing the app.
   * We don't trust installation_id yet — we bounce through OAuth so we can
   * verify the user really has access to it (see GithubInstallationsService.link).
   */
  @Public()
  @Get('github/installations/callback')
  @ApiExcludeEndpoint()
  installationCallback(
    @Query('installation_id') installationId: string | undefined,
    @Query('setup_action') setupAction: string | undefined,
    @Query('state') stateParam: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): void {
    const cookieNonce = this.nonceFrom(req);
    try {
      const state = this.state.verify(stateParam, cookieNonce, 'install');
      if (setupAction === 'request') {
        return res.redirect(
          `${this.webUrl}/workspaces/${state.workspaceId}?github=pending_approval`,
        );
      }
      if (!installationId || !/^\d+$/.test(installationId)) {
        throw new HttpException('missing_installation', 400);
      }
      const linkState = this.state.sign({
        purpose: 'link',
        nonce: state.nonce,
        userId: state.userId,
        workspaceId: state.workspaceId,
        installationId,
      });
      return res.redirect(this.github.authorizeUrl(linkState));
    } catch (error) {
      this.logger.warn(`GitHub install callback failed: ${String(error)}`);
      return res.redirect(`${this.webUrl}/?github_error=${errorCode(error)}`);
    }
  }

  // ─── Webhooks ───────────────────────────────────────────────────────────

  @Public()
  @SkipThrottle()
  @Post('github/webhooks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'GitHub webhook receiver (HMAC-SHA256 verified, idempotent)',
  })
  @ApiOkResponse({
    description: '{ result: "processed" | "duplicate" | "ignored" }',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing or invalid X-Hub-Signature-256.',
  })
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-event') event: string | undefined,
    @Headers('x-github-delivery') deliveryId: string | undefined,
  ): Promise<{ result: WebhookResult }> {
    this.github.assertEnabled();
    this.webhooks.verifySignature(req.rawBody, signature);
    if (!event || !deliveryId) {
      throw new HttpException('Missing GitHub event headers.', 400);
    }
    const result = await this.webhooks.handle(
      deliveryId,
      event,
      (req.body ?? {}) as Record<string, unknown>,
    );
    return { result };
  }

  // ─── helpers ────────────────────────────────────────────────────────────

  private nonceFrom(req: Request): string | undefined {
    const cookies = req.cookies as Record<string, string> | undefined;
    return cookies?.[GITHUB_NONCE_COOKIE];
  }

  private peekPurpose(state: string): string | undefined {
    try {
      const [, body] = state.split('.');
      const json = JSON.parse(Buffer.from(body, 'base64url').toString()) as {
        purpose?: string;
      };
      return json.purpose;
    } catch {
      return undefined;
    }
  }

  private client(req: Request): ClientInfo {
    return { userAgent: req.headers['user-agent'], ipAddress: req.ip };
  }
}
