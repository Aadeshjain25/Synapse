import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InstallationStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
  Matches,
} from 'class-validator';

export class InstallUrlDto {
  @ApiProperty({
    description:
      'Open this in the browser. After installing, GitHub returns to Synapse, which verifies you and links the installation.',
  })
  url!: string;
}

export class InstallationDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: '12345678' }) installationId!: string;
  @ApiProperty({ example: 'Aadeshjain25' }) accountLogin!: string;
  @ApiProperty({ example: 'User' }) accountType!: string;
  @ApiProperty({ enum: InstallationStatus }) status!: InstallationStatus;
  @ApiProperty() createdAt!: Date;
}

export class AvailableRepositoryDto {
  @ApiProperty({ example: '123456789' }) githubRepoId!: string;
  @ApiProperty({ example: 'acme/api' }) fullName!: string;
  @ApiProperty() owner!: string;
  @ApiProperty() name!: string;
  @ApiProperty() private!: boolean;
  @ApiProperty() defaultBranch!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) description!:
    | string
    | null;
  @ApiProperty() htmlUrl!: string;
  @ApiProperty({ description: 'Already connected to this workspace' })
  connected!: boolean;
}

export class ConnectRepositoriesDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Synapse installation id (from GET …/github/installations)',
  })
  @IsUUID()
  installationId!: string;

  @ApiProperty({
    example: ['123456789'],
    description: 'GitHub repository ids to connect (max 50)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @Matches(/^\d{1,20}$/, {
    each: true,
    message: 'each githubRepoId must be numeric',
  })
  githubRepoIds!: string[];
}
