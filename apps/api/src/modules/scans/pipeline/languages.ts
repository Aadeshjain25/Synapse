/** File extension → language. Only files with a known language are stored. */
const BY_EXTENSION: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  pyi: 'python',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  rb: 'ruby',
  rs: 'rust',
  php: 'php',
  cs: 'csharp',
  swift: 'swift',
  scala: 'scala',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
  vue: 'vue',
  svelte: 'svelte',
  sql: 'sql',
  prisma: 'prisma',
  graphql: 'graphql',
  sh: 'shell',
};

/** Languages the code graph understands today. */
export const PARSED_LANGUAGES = new Set([
  'typescript',
  'javascript',
  'python',
  // Single-file components: only their <script> blocks are parsed.
  'vue',
  'svelte',
]);

/** Directories that are build output, dependencies or tooling, never source. */
const SKIPPED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.vercel',
  '.cache',
  'coverage',
  'vendor',
  'target',
  'bin',
  'obj',
  '__pycache__',
  '.venv',
  'venv',
  'bower_components',
  '.idea',
  '.vscode',
]);

const SKIPPED_SUFFIXES = [
  '.min.js',
  '.min.mjs',
  '.bundle.js',
  '.map',
  '.d.ts.map',
];

export function languageOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (SKIPPED_SUFFIXES.some((suffix) => name.endsWith(suffix))) return null;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return BY_EXTENSION[name.slice(dot + 1)] ?? null;
}

export function isSkippedPath(path: string): boolean {
  return path.split('/').some((segment) => SKIPPED_DIRS.has(segment));
}
