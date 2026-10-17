import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateApiTokenDto {
  @ApiProperty({ example: 'Claude Code on my laptop' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;
}

export class ApiTokenDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ example: 'syn_AbC1' }) prefix!: string;
  @ApiPropertyOptional({ nullable: true, type: Date })
  lastUsedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class CreatedApiTokenDto extends ApiTokenDto {
  @ApiProperty({
    description: 'The full token. Shown once; Synapse stores only a hash.',
  })
  token!: string;
}
