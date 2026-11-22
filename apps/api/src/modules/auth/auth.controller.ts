import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import type { AuthConfig } from '../../config/auth.config';
import { REFRESH_TOKEN_COOKIE } from './auth.constants';
import { clearAuthCookies, setAuthCookies } from './auth.cookies';
import { AuthService, IssuedSession } from './auth.service';
import type { AuthenticatedUser, ClientInfo } from './auth.types';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import {
  AuthResponseDto,
  MeResponseDto,
  VerifyEmailDto,
} from './dto/auth-response.dto';
import { EmailVerificationService } from './email-verification.service';
import {
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SignupDto,
} from './dto/signup.dto';
import { PrismaService } from '../../core/database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { claimReferral, parseRef, REF_COOKIE } from './referral';

/** 5 attempts per minute per IP on credential endpoints (brute-force protection). */
const CREDENTIAL_LIMIT = { default: { limit: 5, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly config: AuthConfig;

  constructor(
    private readonly auth: AuthService,
    private readonly verification: EmailVerificationService,
    private readonly prisma: PrismaService,
    configService: ConfigService,
    @Optional() private readonly notify?: NotificationsService,
  ) {
    this.config = configService.getOrThrow<AuthConfig>('auth');
  }

  @Public()
  @Throttle(CREDENTIAL_LIMIT)
  @Post('signup')
  @ApiOperation({
    summary: 'Create an account (+ personal workspace) and log in',
  })
  @ApiCreatedResponse({ type: AuthResponseDto })
  @ApiConflictResponse({ description: 'Email already registered.' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded.' })
  async signup(
    @Body() dto: SignupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    const issued = await this.auth.signup(dto, this.client(req));
    // The welcome email waits until the code is typed (see verifyEmail).
    await this.verification
      .send(issued.user.id, { force: true })
      .catch(() => undefined);
    return this.respond(res, issued);
  }

  @Public()
  @Throttle(CREDENTIAL_LIMIT)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in with email and password' })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid email or password.' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded.' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    return this.respond(res, await this.auth.login(dto, this.client(req)));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate the refresh token (cookie) and get a new access token',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, expired or reused refresh token.',
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    try {
      return this.respond(
        res,
        await this.auth.refresh(this.refreshCookie(req), this.client(req)),
      );
    } catch (error) {
      clearAuthCookies(res, this.config.cookieSecure);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke the current session and clear cookies' })
  @ApiNoContentResponse()
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(this.refreshCookie(req));
    clearAuthCookies(res, this.config.cookieSecure);
  }

  @Post('referral')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Attach the creator referral code (synapse_ref cookie) to a new account',
  })
  async referral(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ applied: boolean }> {
    const ref = parseRef(
      (req.cookies as Record<string, unknown>)?.[REF_COOKIE],
    );
    const applied = ref
      ? await claimReferral(this.prisma, user.id, ref)
      : false;
    // One try per account: the code has done its job either way.
    res.clearCookie(REF_COOKIE, { path: '/' });
    return { applied };
  }

  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Delete your account. Workspaces where you are the only member are deleted with it.',
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({
    description: 'You own a workspace that has other members.',
  })
  async deleteAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.deleteAccount(user.id);
    clearAuthCookies(res, this.config.cookieSecure);
  }

  @Public()
  @Throttle(CREDENTIAL_LIMIT)
  @Post('forgot-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Email a password reset code. Always 204, so it never reveals whether an account exists.',
  })
  @ApiNoContentResponse()
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });
    if (!user) return;
    // A second request within a minute keeps the first code: still 204.
    await this.verification
      .send(user.id, { purpose: 'reset' })
      .catch(() => undefined);
  }

  @Public()
  @Throttle(CREDENTIAL_LIMIT)
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Set a new password with the emailed code; signs out every other session and signs you in',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });
    if (!user) throw new BadRequestException('code_invalid');
    await this.verification.consume(user.id, dto.code, 'reset');
    const updated = await this.auth.setPassword(user.id, dto.password);
    return this.respond(
      res,
      await this.auth.startSessionFor(updated, this.client(req)),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-email')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Confirm your email with the 6-digit emailed code' })
  @ApiNoContentResponse()
  async verifyEmail(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: VerifyEmailDto,
  ): Promise<void> {
    const wasVerified = (await this.auth.me(user.id)).emailVerified;
    await this.verification.verify(user.id, dto.code);
    if (!wasVerified) void this.notify?.welcome(user.id);
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('verify-email/resend')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Email a new sign-up code' })
  @ApiNoContentResponse()
  async resendEmailCode(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.verification.send(user.id);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The logged-in user and their workspaces' })
  @ApiOkResponse({ type: MeResponseDto })
  @ApiUnauthorizedResponse()
  me(@CurrentUser() user: AuthenticatedUser): Promise<MeResponseDto> {
    return this.auth.me(user.id);
  }

  private respond(res: Response, issued: IssuedSession): AuthResponseDto {
    setAuthCookies(res, issued, {
      secure: this.config.cookieSecure,
      accessTtlSeconds: issued.expiresIn,
    });
    const { user, accessToken, expiresIn } = issued;
    return { user, accessToken, expiresIn };
  }

  private refreshCookie(req: Request): string | undefined {
    const cookies = req.cookies as Record<string, string> | undefined;
    return cookies?.[REFRESH_TOKEN_COOKIE];
  }

  private client(req: Request): ClientInfo {
    return { userAgent: req.headers['user-agent'], ipAddress: req.ip };
  }
}
