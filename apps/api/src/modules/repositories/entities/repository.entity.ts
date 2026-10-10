import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RepositoryProvider, RepositoryStatus } from '@prisma/client';

export class RepositoryEntity {
  @ApiProperty({ example: 'cm0abc123xyz987654321' })
  id!: string;

  @ApiProperty({ example: 'synapse' })
  name!: string;

  @ApiProperty({ example: 'acme-labs' })
  owner!: string;

  @ApiProperty({ example: 'acme-labs/synapse' })
  fullName!: string;

  @ApiProperty({ enum: RepositoryProvider })
  provider!: RepositoryProvider;

  @ApiProperty({ example: 'https://github.com/acme-labs/synapse' })
  url!: string;

  @ApiProperty({ example: 'main' })
  defaultBranch!: string;

  @ApiProperty({ enum: RepositoryStatus })
  status!: RepositoryStatus;

  @ApiPropertyOptional({ example: '123456789' })
  externalId!: string | null;

  @ApiPropertyOptional({ example: '987654321' })
  installationId!: string | null;

  @ApiPropertyOptional({
    example: 'AI-powered developer intelligence platform',
  })
  description!: string | null;

  @ApiProperty({ example: true })
  isPrivate!: boolean;

  @ApiProperty({ example: false })
  isArchived!: boolean;

  @ApiPropertyOptional({ example: '2026-08-02T18:29:30.000Z' })
  lastScannedAt!: Date | null;

  @ApiProperty({ example: '2026-08-02T18:29:30.000Z' })
  createdAt!: Date;

  @ApiProperty({ example: '2026-08-02T18:29:30.000Z' })
  updatedAt!: Date;
}
