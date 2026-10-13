import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export const TEAM_SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'];

export class JoinWaitlistDto {
  @ApiProperty({ example: 'you@company.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({ example: 'Aadesh Jain' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: 'Acme' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  company?: string;

  @ApiPropertyOptional({ example: 'Engineering manager' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  role?: string;

  @ApiPropertyOptional({ enum: TEAM_SIZES })
  @IsOptional()
  @IsIn(TEAM_SIZES)
  teamSize?: string;

  @ApiPropertyOptional({ example: 'Onboarding takes us 6 weeks.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  message?: string;

  @ApiPropertyOptional({ example: 'landing' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  source?: string;
}

export class JoinWaitlistResponseDto {
  @ApiProperty({ example: true })
  ok!: true;
}
