/** Test, story and fixture files: usage from here doesn't count as production use. */
export function isTestPath(path: string): boolean {
  return (
    /(^|\/)(__tests__|__mocks__|__fixtures__|test|tests|e2e|cypress|playwright|fixtures)\//.test(
      path,
    ) ||
    /\.(test|spec|e2e-spec|e2e|stories|story)\.[cm]?[jt]sx?$/.test(path) ||
    // pytest / unittest: test_users.py, users_test.py, conftest.py
    /(^|\/)(test_[^/]+|[^/]+_test|conftest)\.py$/.test(path)
  );
}

/** Tool configuration and type declarations: loaded by tools, never imported. */
export function isConfigPath(path: string): boolean {
  return (
    path.endsWith('.d.ts') ||
    /(^|\/)(setup|noxfile|fabfile)\.py$/.test(path) ||
    /(^|\/)docs\/conf\.py$/.test(path) ||
    /(^|\/)[^/]+\.config\.[cm]?[jt]s$/.test(path) ||
    /(^|\/)(\.eslintrc|\.prettierrc|babel\.config|jest\.setup|vitest\.setup|setupTests|commitlint)[^/]*$/.test(
      path,
    )
  );
}

const NEXT_SPECIAL =
  /(^|\/)app\/(.*\/)?(page|layout|template|loading|error|global-error|not-found|default|route|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.[cm]?[jt]sx?$/;

/**
 * Files a framework or runtime loads by convention (Next.js routes, entry
 * points, scripts). Their exports are used even though nothing imports them.
 */
export function isConventionalEntry(path: string): boolean {
  return (
    NEXT_SPECIAL.test(path) ||
    /(^|\/)pages\//.test(path) ||
    /(^|\/)(middleware|proxy|instrumentation|instrumentation-client)\.[cm]?[jt]s$/.test(
      path,
    ) ||
    // Static files served as-is (downloads, scripts users fetch).
    /(^|\/)public\//.test(path) ||
    /(^|\/)(scripts|bin|seeds?)\//.test(path) ||
    /(^|\/)prisma\/seed\.[cm]?[jt]s$/.test(path) ||
    /(^|\/)(main|server)\.[cm]?[jt]sx?$/.test(path) ||
    // Python entry points, Django conventions, Alembic/Django migrations.
    // A package's __init__.py is its public API (what `import pkg` exposes).
    /(^|\/)(__init__|__main__|main|app|wsgi|asgi|manage|settings|urls|admin|apps|celery|tasks)\.py$/.test(
      path,
    ) ||
    /(^|\/)(migrations|alembic)\//.test(path)
  );
}

/** Next.js route files: mostly markup, so similar shapes aren't shared logic. */
export function isRouteFile(path: string): boolean {
  return NEXT_SPECIAL.test(path);
}

/** Methods frameworks call for you (NestJS, React classes, Angular, Express…). */
export const LIFECYCLE_METHODS = new Set([
  'onModuleInit',
  'onModuleDestroy',
  'onApplicationBootstrap',
  'onApplicationShutdown',
  'beforeApplicationShutdown',
  'canActivate',
  'intercept',
  'transform',
  'catch',
  'use',
  'validate',
  'handle',
  'resolve',
  'render',
  'componentDidMount',
  'componentDidUpdate',
  'componentWillUnmount',
  'shouldComponentUpdate',
  'getDerivedStateFromProps',
  'getDerivedStateFromError',
  'componentDidCatch',
  'ngOnInit',
  'ngOnDestroy',
  'ngOnChanges',
  'ngAfterViewInit',
  'toJSON',
  'toString',
  'valueOf',
  'connectedCallback',
  'disconnectedCallback',
  // Python: unittest hooks and framework-called methods (Django, DRF).
  'setUp',
  'tearDown',
  'setUpClass',
  'tearDownClass',
  'save',
  'clean',
  'dispatch',
  'get_queryset',
  'get_serializer_class',
  'get_context_data',
  'perform_create',
  'perform_update',
  'run',
]);

/** Example apps, demos and benchmarks: code to read, rarely the code to change. */
const DEMO_PATH =
  /(^|\/)(integration|samples?|examples?|demos?|playground|benchmarks?)\//;
export const isDemoPath = (path: string): boolean => DEMO_PATH.test(path);

/**
 * Files that only declare types (types.ts, *.d.ts, types/ folders): they
 * mention every concept by name but do none of the work.
 */
export function isTypesPath(path: string): boolean {
  return /\.d\.[cm]?ts$|(^|\/)types?\.[cm]?ts$|(^|\/)types\/[^/]+\.[cm]?ts$/.test(
    path,
  );
}

/**
 * Code that is copied on purpose and never edited together: versioned
 * migration scripts (1.13.0.ts, migrations/), generated SDK clients.
 * Similar logic there isn't duplication anyone should merge.
 */
export function isFrozenCopy(path: string): boolean {
  return (
    /(^|\/)(migrations?|alembic)\//.test(path) ||
    /(^|\/)v?\d+\.\d+\.\d+[\w.-]*\.[cm]?[jt]s$/.test(path) ||
    /(^|\/)(generated|__generated__|codegen)\//.test(path) ||
    /(^|\/)sdk\/(.*\/)?[\w-]+_client\//.test(path)
  );
}
