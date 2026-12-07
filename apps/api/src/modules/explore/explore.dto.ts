import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CodeSymbolKind,
  DecisionSource,
  DecisionStatus,
  FindingConfidence,
  FindingType,
  PullRequestState,
  SymbolEdgeKind,
} from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

import { ScanDto } from '../scans/dto/scan.dto';

export class LanguageShareDto {
  @ApiProperty({ example: 'python' }) language!: string;
  @ApiProperty({ example: 0.78 }) share!: number;
  @ApiProperty({ description: 'Synapse builds the code graph for it.' })
  understood!: boolean;
}

export class ExploreOverviewDto {
  @ApiPropertyOptional({
    type: ScanDto,
    nullable: true,
    description: 'Newest successful scan (what Explore shows).',
  })
  scan!: ScanDto | null;

  @ApiPropertyOptional({
    type: ScanDto,
    nullable: true,
    description: 'Newest scan of any status (queued/running/failed).',
  })
  latest!: ScanDto | null;

  @ApiProperty({ example: { DEAD_CODE: 12, DUPLICATE: 3, API_CALL: 1 } })
  findings!: Record<string, number>;

  @ApiProperty({ example: 212 })
  pullRequests!: number;

  @ApiProperty({ example: 44 })
  decisions!: number;

  @ApiPropertyOptional({ nullable: true, type: Date })
  historySyncedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  historySyncError!: string | null;

  @ApiProperty({
    type: [LanguageShareDto],
    description: 'Code by language in the latest scan, largest first.',
  })
  languages!: LanguageShareDto[];

  @ApiProperty({
    example: 0.92,
    description:
      'Share of lines in languages the code graph understands (TypeScript, JavaScript and Python today).',
  })
  understoodShare!: number;
}

export class ExploreFileDto {
  @ApiProperty({ example: 'apps/api/src/main.ts' }) path!: string;
  @ApiProperty({ example: 'typescript' }) language!: string;
  @ApiProperty() loc!: number;
  @ApiProperty() symbols!: number;
  @ApiProperty() findings!: number;
}

export class FilePathQueryDto {
  @ApiProperty({ example: 'apps/api/src/main.ts' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  path!: string;
}

export class FindingsQueryDto {
  @ApiPropertyOptional({ enum: FindingType })
  @IsOptional()
  @IsEnum(FindingType)
  type?: FindingType;

  @ApiPropertyOptional({ enum: FindingConfidence })
  @IsOptional()
  @IsEnum(FindingConfidence)
  confidence?: FindingConfidence;
}

export class SymbolSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() qualifiedName!: string;
  @ApiProperty({ enum: CodeSymbolKind }) kind!: CodeSymbolKind;
  @ApiProperty() startLine!: number;
  @ApiProperty() endLine!: number;
  @ApiProperty() exported!: boolean;
  @ApiProperty({ description: 'Distinct symbols that call/reference it' })
  usedBy!: number;
  @ApiProperty({ description: 'Distinct symbols it calls/references' })
  uses!: number;
}

export class CallSiteDto {
  @ApiProperty({ example: 'AuthController.refresh' }) symbol!: string;
  @ApiProperty({
    description: 'The symbol in this file it uses',
    example: 'AuthService.refresh',
  })
  target!: string;
  @ApiProperty() line!: number;
  @ApiProperty({ enum: SymbolEdgeKind }) kind!: SymbolEdgeKind;
}

export class CallerFileDto {
  @ApiProperty({ example: 'apps/api/src/modules/auth/auth.controller.ts' })
  path!: string;
  @ApiProperty({ type: [CallSiteDto] }) calls!: CallSiteDto[];
}

export class FindingDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: FindingType }) type!: FindingType;
  @ApiProperty({ enum: FindingConfidence }) confidence!: FindingConfidence;
  @ApiProperty() message!: string;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: 'call_in_loop',
  })
  reason!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) path!: string | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) line!: number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) symbol!: string | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) similarity!:
    number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) relatedPath!:
    string | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) relatedLine!:
    number | null;
}

export class PullRequestSummaryDto {
  @ApiProperty() number!: number;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: PullRequestState }) state!: PullRequestState;
  @ApiPropertyOptional({ nullable: true, type: String }) author!: string | null;
  @ApiPropertyOptional({ nullable: true, type: Date }) mergedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: String }) url!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "The PR's own words: its Why section or first paragraph",
  })
  excerpt!: string | null;
}

export class OwnerDto {
  @ApiProperty({ example: 'riya' }) login!: string;
  @ApiProperty({ description: 'Merged PRs touching this file' })
  pullRequests!: number;
}

export class DecisionDto {
  @ApiProperty() id!: string;
  @ApiProperty() summary!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) rationale!:
    string | null;
  @ApiProperty({ enum: DecisionSource }) source!: DecisionSource;
  @ApiProperty({ enum: DecisionStatus }) status!: DecisionStatus;
  @ApiPropertyOptional({ nullable: true, type: Number }) startLine!:
    number | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) endLine!:
    number | null;
  @ApiPropertyOptional({ nullable: true, type: Number }) pullRequest!:
    number | null;
  @ApiPropertyOptional({ nullable: true, type: String }) url!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'When the decision was made (its PR merged, else recorded)',
  })
  decidedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: String }) symbolName!:
    string | null;
}

export class FileStoryDto {
  @ApiProperty({ type: ExploreFileDto }) file!: ExploreFileDto;
  @ApiProperty({ type: [SymbolSummaryDto] }) symbols!: SymbolSummaryDto[];
  @ApiProperty({
    type: [CallerFileDto],
    description: 'Blast radius: call sites in other files, grouped by file',
  })
  usedBy!: CallerFileDto[];
  @ApiProperty({ description: 'Number of call sites in other files' })
  usedByPlaces!: number;
  @ApiProperty({ type: [String] }) imports!: string[];
  @ApiProperty({ type: [String] }) importedBy!: string[];
  @ApiProperty({ type: [FindingDto] }) findings!: FindingDto[];
  @ApiProperty({
    type: [DecisionDto],
    description: 'The why: decisions linked to this file',
  })
  decisions!: DecisionDto[];
  @ApiProperty({
    type: [OwnerDto],
    description: 'Who knows this file (no blame: context)',
  })
  owners!: OwnerDto[];
  @ApiProperty({ type: [PullRequestSummaryDto] })
  pullRequests!: PullRequestSummaryDto[];
}

export class SourceDto {
  @ApiProperty() path!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) commitSha!:
    string | null;
  @ApiProperty({
    type: [String],
    description: 'File contents, one entry per line',
  })
  lines!: string[];
}
