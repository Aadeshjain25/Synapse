import { IsString, Length } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';

export class PublicUserDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() email!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) name!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  avatarUrl!: string | null;
  @ApiProperty({
    description: 'False until a password sign-up types its emailed code.',
  })
  emailVerified!: boolean;
}

export class AuthResponseDto {
  @ApiProperty({ type: PublicUserDto }) user!: PublicUserDto;

  @ApiProperty({
    description:
      'Also set as an httpOnly cookie. Returned for API clients and Swagger ("Authorize" → Bearer).',
  })
  accessToken!: string;

  @ApiProperty({
    example: 900,
    description: 'Seconds until the access token expires',
  })
  expiresIn!: number;
}

export class MembershipSummaryDto {
  @ApiProperty({ format: 'uuid' }) workspaceId!: string;
  @ApiProperty() workspaceName!: string;
  @ApiProperty() workspaceSlug!: string;
  @ApiProperty({ enum: WorkspaceRole }) role!: WorkspaceRole;
}

export class MeResponseDto extends PublicUserDto {
  @ApiProperty({ type: MembershipSummaryDto, isArray: true })
  memberships!: MembershipSummaryDto[];
}

export class VerifyEmailDto {
  @ApiProperty({ example: '123456', description: 'The 6-digit emailed code' })
  @IsString()
  @Length(6, 12)
  code!: string;
}
