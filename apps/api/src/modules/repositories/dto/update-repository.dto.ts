import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { RepositoryStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

import { CreateRepositoryDto } from './create-repository.dto';

/** The workspace and GitHub id of a repository never change after creation. */
export class UpdateRepositoryDto extends PartialType(
  OmitType(CreateRepositoryDto, ['workspaceId', 'githubRepoId'] as const),
) {
  @ApiPropertyOptional({ enum: RepositoryStatus })
  @IsOptional()
  @IsEnum(RepositoryStatus)
  status?: RepositoryStatus;
}
