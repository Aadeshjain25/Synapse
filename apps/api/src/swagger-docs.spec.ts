import './testing/test-env';

import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';

import { AppModule } from './app.module';
import { PrismaService } from './core/database/prisma.service';

/**
 * Regression test: every route under /workspaces/{workspaceId} must document
 * the workspaceId path parameter, otherwise Swagger shows "No parameters" and
 * the endpoint can't be tried from the docs.
 */
describe('Swagger docs', () => {
  let app: INestApplication;
  let doc: OpenAPIObject;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ $connect: jest.fn(), $disconnect: jest.fn() })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    doc = SwaggerModule.createDocument(app, new DocumentBuilder().build());
  });

  afterAll(async () => {
    await app.close();
  });

  it('documents {workspaceId} on every workspace-scoped route', () => {
    const missing: string[] = [];

    for (const [path, item] of Object.entries(doc.paths)) {
      if (!path.includes('{workspaceId}')) continue;
      for (const [method, operation] of Object.entries(item)) {
        const params = (
          operation as { parameters?: { name: string; in: string }[] }
        ).parameters;
        const documented = params?.some(
          (p) => p.name === 'workspaceId' && p.in === 'path',
        );
        if (!documented) missing.push(`${method.toUpperCase()} ${path}`);
      }
    }

    expect(missing).toEqual([]);
  });
});
