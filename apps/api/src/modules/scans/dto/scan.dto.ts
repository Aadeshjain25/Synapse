import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ScanStatus, ScanTrigger } from '@prisma/client';

export class ScanDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  repositoryId!: string;

  @ApiProperty({ enum: ScanStatus })
  status!: ScanStatus;

  @ApiProperty({ enum: ScanTrigger })
  trigger!: ScanTrigger;

  @ApiPropertyOptional({ nullable: true, type: String, example: 'main' })
  branch!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  commitSha!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: Object,
    example: { files: 412, symbols: 2310, edges: 5120, findings: 37 },
  })
  stats!: Record<string, number> | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  error!: string | null;

  @ApiProperty()
  queuedAt!: Date;

  @ApiPropertyOptional({ nullable: true, type: Date })
  startedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  finishedAt!: Date | null;
}
