import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';

import { Public } from '../auth/decorators/public.decorator';
import { HealthReport, HealthService } from './health.service';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  /**
   * Liveness only: answers without touching the database, so Render's health
   * checks and uptime monitors don't keep a serverless database (Neon) awake
   * around the clock. Use GET /health for the full check.
   */
  @Get('live')
  @ApiOperation({ summary: 'Liveness only (no database query)' })
  @ApiOkResponse({ description: 'The API process is up.' })
  live(): { status: 'ok'; service: string; timestamp: string } {
    return {
      status: 'ok',
      service: 'Synapse API',
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  @ApiOperation({ summary: 'Liveness + dependency check' })
  @ApiOkResponse({ description: 'API and database are up.' })
  @ApiServiceUnavailableResponse({
    description: 'A dependency (e.g. the database) is down.',
  })
  async check(): Promise<HealthReport> {
    const report = await this.healthService.check();

    if (report.status !== 'ok') {
      throw new ServiceUnavailableException(report);
    }

    return report;
  }
}
