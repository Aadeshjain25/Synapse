import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class PublicRepoStateDto {
  @ApiProperty({ example: 'pallets' }) owner!: string;
  @ApiProperty({ example: 'flask' }) name!: string;
  @ApiProperty({ example: 'pallets/flask' }) fullName!: string;
  @ApiPropertyOptional({ type: String, nullable: true })
  description!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  htmlUrl!: string | null;
  @ApiProperty({ enum: ['queued', 'running', 'ready', 'failed'] })
  status!: 'queued' | 'running' | 'ready' | 'failed';
  @ApiPropertyOptional({ type: String, nullable: true }) error!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  scannedAt!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  commitSha!: string | null;
  @ApiProperty({
    description:
      'PR history has been read. Code results are available before it is.',
  })
  historyReady!: boolean;
}

export class PublicRepoSummaryDto {
  @ApiProperty({ example: 'pallets' }) owner!: string;
  @ApiProperty({ example: 'flask' }) name!: string;
  @ApiProperty({ example: 'pallets/flask' }) fullName!: string;
  @ApiPropertyOptional({ type: String, nullable: true })
  description!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  scannedAt!: string | null;
}

export class AnswerDto {
  @ApiProperty({ description: 'The answer, as Markdown.' }) markdown!: string;
}

export class CheckedPickDto {
  @ApiProperty() path!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) symbol!: string | null;
  @ApiProperty() startLine!: number;
  @ApiProperty() endLine!: number;
  @ApiProperty() why!: string;
}

export class AiCheckDto {
  @ApiProperty({
    enum: ['checked', 'limit', 'busy', 'off', 'error'],
    description:
      'checked: an AI model read the code and picked these; otherwise the answer is engine-only (limit = today’s free checks are used up).',
  })
  status!: 'checked' | 'limit' | 'busy' | 'off' | 'error';
  @ApiProperty() notSure!: boolean;
  @ApiProperty() summary!: string;
  @ApiProperty({ type: [CheckedPickDto] }) picks!: CheckedPickDto[];
}

export class AskAnswerDto {
  @ApiProperty({
    enum: ['change', 'overview', 'flow', 'tests', 'cleanup', 'history'],
    description:
      'change: where to work (edit map); overview: the whole repository (repo map); flow: a traced call path; tests, cleanup, history: from those tools.',
  })
  kind!: 'change' | 'overview' | 'flow' | 'tests' | 'cleanup' | 'history';
  @ApiProperty({ description: "The engine's edit map, as Markdown." })
  markdown!: string;
  @ApiProperty({ enum: ['high', 'medium', 'low'] })
  confidence!: 'high' | 'medium' | 'low';
  @ApiProperty({ type: AiCheckDto }) ai!: AiCheckDto;
  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'Send it back with 👍/👎 (POST …/feedback).',
  })
  eventId?: string | null;
}

export class FeedbackDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  eventId!: string;
  @ApiProperty({ enum: [1, -1] })
  @IsIn([1, -1])
  vote!: 1 | -1;
}

export class AskQueryDto {
  @ApiProperty({ example: 'Where would I add rate limiting?' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  q!: string;
}

export class WhyQueryDto {
  @ApiProperty({ example: 'src/flask/app.py' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  path!: string;

  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  line?: number;
}
