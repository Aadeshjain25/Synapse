import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RepositoryProvider } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

export class CreateRepositoryDto {
  @ApiProperty({ example: 'synapse' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'acme-labs' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  owner!: string;

  @ApiProperty({ enum: RepositoryProvider, example: RepositoryProvider.GITHUB })
  @IsEnum(RepositoryProvider)
  provider!: RepositoryProvider;

  @ApiProperty({ example: 'https://github.com/acme-labs/synapse' })
  @IsUrl()
  url!: string;

  @ApiProperty({ example: 'main' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  defaultBranch!: string;

  @ApiPropertyOptional({ example: '123456789' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  externalId?: string;

  @ApiPropertyOptional({ example: '987654321' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  installationId?: string;

  @ApiPropertyOptional({
    example: 'AI-powered developer intelligence platform',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isPrivate?: boolean;

  @ApiPropertyOptional({ example: false, default: false })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}
