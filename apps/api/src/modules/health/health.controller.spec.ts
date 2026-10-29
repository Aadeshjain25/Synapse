import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { HealthController } from './health.controller';
import { HealthReport, HealthService } from './health.service';

const report = (status: HealthReport['status']): HealthReport => ({
  status,
  service: 'Synapse API',
  version: '0.1.0',
  timestamp: new Date().toISOString(),
  checks: { database: status === 'ok' ? 'up' : 'down' },
});

describe('HealthController', () => {
  let controller: HealthController;
  const healthService = { check: jest.fn<Promise<HealthReport>, []>() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: HealthService, useValue: healthService }],
    }).compile();

    controller = module.get(HealthController);
  });

  it('answers liveness without checking the database', () => {
    healthService.check.mockClear();
    expect(controller.live()).toMatchObject({ status: 'ok' });
    expect(healthService.check).not.toHaveBeenCalled();
  });

  it('returns the report when healthy', async () => {
    healthService.check.mockResolvedValue(report('ok'));

    await expect(controller.check()).resolves.toMatchObject({ status: 'ok' });
  });

  it('responds 503 when a dependency is down', async () => {
    healthService.check.mockResolvedValue(report('degraded'));

    await expect(controller.check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
