import { ApiPropertyOptional } from '@nestjs/swagger';
import { RepositoryProvider, RepositoryStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListRepositoriesQueryDto {
  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: RepositoryProvider })
  @IsOptional()
  @IsEnum(RepositoryProvider)
  provider?: RepositoryProvider;

  @ApiPropertyOptional({ enum: RepositoryStatus })
  @IsOptional()
  @IsEnum(RepositoryStatus)
  status?: RepositoryStatus;

  @ApiPropertyOptional({ example: 'synapse' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;
}
