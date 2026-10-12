import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { SLUG_PATTERN } from '../../../common/slug';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Acme Labs' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({
    example: 'acme-labs',
    description:
      'Lower-case letters, digits and hyphens (3–40). Generated from the name if omitted.',
  })
  @IsOptional()
  @Matches(SLUG_PATTERN, {
    message: 'slug must be 3–40 lower-case letters, digits or hyphens',
  })
  slug?: string;
}

export class UpdateWorkspaceDto {
  @ApiProperty({ example: 'Acme Labs Engineering' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;
}

export class WorkspaceDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({
    enum: WorkspaceRole,
    description: 'Your role in this workspace',
  })
  role!: WorkspaceRole;
  @ApiProperty() memberCount!: number;
  @ApiProperty() createdAt!: Date;
}

export class MemberDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() email!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) name!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String })
  avatarUrl!: string | null;
  @ApiProperty({ enum: WorkspaceRole }) role!: WorkspaceRole;
  @ApiProperty() joinedAt!: Date;
}

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: WorkspaceRole })
  @IsIn(Object.values(WorkspaceRole))
  role!: WorkspaceRole;
}

/** Invitations can grant ADMIN or MEMBER. Ownership is transferred explicitly, never by invite. */
export const INVITABLE_ROLES = [
  WorkspaceRole.ADMIN,
  WorkspaceRole.MEMBER,
] as const;

export class CreateInvitationDto {
  @ApiProperty({ example: 'teammate@example.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({ enum: INVITABLE_ROLES, default: WorkspaceRole.MEMBER })
  @IsOptional()
  @IsIn(INVITABLE_ROLES)
  role?: (typeof INVITABLE_ROLES)[number];
}

export class AcceptInvitationDto {
  @ApiProperty({ description: 'The token from the invitation link' })
  @IsString()
  @MinLength(20)
  @MaxLength(200)
  token!: string;
}

export class InvitationDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ enum: WorkspaceRole }) role!: WorkspaceRole;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty() createdAt!: Date;
}

export class CreatedInvitationDto extends InvitationDto {
  @ApiProperty({
    description:
      'Link to send to the invitee. Shown once — only a hash of the token is stored. (Email delivery comes later.)',
  })
  acceptUrl!: string;
}
