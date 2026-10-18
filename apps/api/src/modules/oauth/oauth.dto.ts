import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** Consent page → API: the user allowed the app. */
export class ApproveOAuthDto {
  @ApiProperty() @IsString() @MaxLength(200) clientId!: string;
  @ApiProperty() @IsString() @MaxLength(2000) redirectUri!: string;
  @ApiProperty() @IsString() @MaxLength(200) codeChallenge!: string;
  @ApiProperty({ enum: ['S256'] }) @IsIn(['S256']) codeChallengeMethod!: string;
  @ApiProperty() @IsUUID() workspaceId!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  state?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  scope?: string;
}

export class OAuthClientInfoDto {
  @ApiProperty() clientName!: string;
  @ApiProperty() redirectHost!: string;
}

export class OAuthRedirectDto {
  @ApiProperty() redirectTo!: string;
}

export class ConnectedAppDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'App name it registered with, e.g. "Claude"' })
  client!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) lastUsedAt!: Date | null;
}
