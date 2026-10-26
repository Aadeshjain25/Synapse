import { isConfigPath, isConventionalEntry, isTestPath } from './paths';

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
