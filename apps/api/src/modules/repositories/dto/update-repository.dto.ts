import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { RepositoryStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';

import { CreateRepositoryDto } from './create-repository.dto';

/** The GitHub id of a repository never changes after creation. */
export class UpdateRepositoryDto extends PartialType(
  OmitType(CreateRepositoryDto, ['githubRepoId'] as const),
) {
  @ApiPropertyOptional({ enum: RepositoryStatus })
  @IsOptional()
  @IsEnum(RepositoryStatus)
  status?: RepositoryStatus;

  @ApiPropertyOptional({
    description: 'Post Synapse context comments on pull requests',
  })
  @IsOptional()
  @IsBoolean()
  prBotEnabled?: boolean;
}
