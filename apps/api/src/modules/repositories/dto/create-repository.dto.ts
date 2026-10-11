import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RepositoryVisibility } from '@prisma/client';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

/**
 * Temporary shape until Part 4: `workspaceId` is sent by the client.
 * Part 4 takes it from the authenticated membership instead, and Part 5
 * creates repositories from the GitHub App rather than by hand.
 */
export class CreateRepositoryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workspaceId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'GithubInstallation id',
  })
  @IsOptional()
  @IsUUID()
  installationId?: string;

  @ApiProperty({
    example: '123456789',
    description: 'GitHub numeric repository id',
  })
  @Matches(/^\d{1,20}$/, { message: 'githubRepoId must be a numeric string' })
  githubRepoId!: string;

  @ApiProperty({ example: 'acme-labs' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  owner!: string;

  @ApiProperty({ example: 'synapse' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'main' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  defaultBranch!: string;

  @ApiProperty({
    enum: RepositoryVisibility,
    example: RepositoryVisibility.PRIVATE,
  })
  @IsEnum(RepositoryVisibility)
  visibility!: RepositoryVisibility;

  @ApiPropertyOptional({ example: 'Engineering intelligence platform' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ example: 'https://github.com/acme-labs/synapse' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  htmlUrl?: string;
}
