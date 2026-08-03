import { ApiProperty } from '@nestjs/swagger';

import { RepositoryEntity } from '../entities/repository.entity';

class PaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;
}

export class PaginatedRepositoriesResponseDto {
  @ApiProperty({ type: RepositoryEntity, isArray: true })
  data!: RepositoryEntity[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
