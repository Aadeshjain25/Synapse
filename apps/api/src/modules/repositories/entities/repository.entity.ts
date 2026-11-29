import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Repository,
  RepositoryStatus,
  RepositoryVisibility,
} from '@prisma/client';

export class RepositoryEntity implements Repository {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  installationId!: string | null;

  @ApiProperty({ example: '123456789' })
  githubRepoId!: string;

  @ApiProperty({ example: 'acme-labs' })
  owner!: string;

  @ApiProperty({ example: 'synapse' })
  name!: string;

  @ApiProperty({ example: 'acme-labs/synapse' })
  fullName!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  description!: string | null;

  @ApiProperty({ example: 'main' })
  defaultBranch!: string;

  @ApiProperty({ enum: RepositoryVisibility })
  visibility!: RepositoryVisibility;

  @ApiPropertyOptional({ nullable: true, type: String })
  htmlUrl!: string | null;

  @ApiProperty({ enum: RepositoryStatus })
  status!: RepositoryStatus;

  @ApiPropertyOptional({ nullable: true, type: Date })
  lastScannedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  historySyncedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  historySyncError!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: Date,
    description:
      'Heartbeat of the history sync running now; null when none runs.',
  })
  historySyncBeatAt!: Date | null;

  @ApiProperty({ description: 'PR bot comments on pull requests' })
  prBotEnabled!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}
