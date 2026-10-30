import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmailVerificationService } from './email-verification.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { VerifiedEmailGuard } from './guards/verified-email.guard';
import { PasswordService } from './password.service';
import { SignupPolicyService } from './signup-policy.service';
import { TokenService } from './token.service';

@Module({
  // Secret/expiry are passed per call by TokenService (from validated config).
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    SignupPolicyService,
    JwtAuthGuard,
    EmailVerificationService,
    VerifiedEmailGuard,
  ],
  exports: [AuthService, TokenService, JwtAuthGuard, VerifiedEmailGuard],
})
export class AuthModule {}
