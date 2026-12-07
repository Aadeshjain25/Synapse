import {
  isConfigPath,
  isConventionalEntry,
  isFrozenCopy,
  isRouteFile,
  isTestPath,
} from './paths';

describe('paths: Python', () => {
  it('knows pytest files', () => {
    expect(isTestPath('app/test_users.py')).toBe(true);
    expect(isTestPath('app/users_test.py')).toBe(true);
    expect(isTestPath('conftest.py')).toBe(true);
    expect(isTestPath('app/testing.py')).toBe(false);
    expect(isTestPath('app/latest_users.py')).toBe(false);
  });

  it('knows entry points and config files', () => {
    expect(isConventionalEntry('manage.py')).toBe(true);
    expect(isConventionalEntry('shop/urls.py')).toBe(true);
    expect(isConventionalEntry('app/main.py')).toBe(true);
    expect(isConventionalEntry('alembic/versions/1_init.py')).toBe(true);
    expect(isConventionalEntry('app/services.py')).toBe(false);
    expect(isConfigPath('setup.py')).toBe(true);
    expect(isConfigPath('docs/conf.py')).toBe(true);
  });
});

describe('paths: framework-loaded files', () => {
  it('knows files nothing imports but the framework or the browser loads', () => {
    expect(isConventionalEntry('apps/web/instrumentation-client.ts')).toBe(
      true,
    );
    expect(isConventionalEntry('apps/web/proxy.ts')).toBe(true);
    expect(isConventionalEntry('apps/web/public/synapse-hook.mjs')).toBe(true);
    expect(isConventionalEntry('apps/web/lib/publicity.ts')).toBe(false);
  });

  it('knows Next.js route files', () => {
    expect(isRouteFile('apps/web/app/terms/page.tsx')).toBe(true);
    expect(isRouteFile('apps/web/components/legal.tsx')).toBe(false);
  });
});

describe('isFrozenCopy', () => {
  it('matches versioned migrations and generated SDK clients only', () => {
    expect(isFrozenCopy('server/setup/scriptsPg/1.13.0.ts')).toBe(true);
    expect(isFrozenCopy('db/migrations/0001_init.ts')).toBe(true);
    expect(
      isFrozenCopy('packages/sdk/python/superglue_client/client.py'),
    ).toBe(true);
    expect(isFrozenCopy('server/lib/billing/usageService.ts')).toBe(false);
    expect(isFrozenCopy('src/api/client.ts')).toBe(false);
  });
});
