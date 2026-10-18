/** An MCP tool: name, description for the agent, JSON Schema for its input. */
export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const REPOSITORY_ARG = {
  type: 'string',
  description:
    'Repository as "owner/name" (or just "name"). Optional when the workspace has one repository.',
};

const PATH_ARG = { type: 'string', description: 'Repo-relative file path.' };

const HEAD_ARG = {
  type: 'string',
  description:
    'Your current commit (`git rev-parse HEAD`). Synapse then flags files changed since its last scan and reads them at your HEAD.',
};

/**
 * What the agent sees in tools/list. Descriptions are sent with every
 * request, so they stay short; `instructions` (initialize) says when to use
 * each one.
 */
export const MCP_TOOLS: McpTool[] = [
  {
    name: 'plan_change',
    title: 'Plan a code change',
    description:
      'Call BEFORE writing code for a task. Returns the files, functions and line ranges to change (with their signatures and key lines), code to reuse, decisions not to break, tests to run and small steps. From the code graph, not guesses.',
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description:
            'What you are about to do, in plain words (e.g. "add rate limiting to the refresh token endpoint").',
        },
        repository: REPOSITORY_ARG,
        head: HEAD_ARG,
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Files or folders you already know are involved.',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'read_code',
    title: 'Read one function, or a file outline',
    description:
      "Read code without opening whole files. With `symbol`: just that function, method or class (numbered lines). Without: the file's outline (every declaration with its signature and line range). Use instead of reading a full file.",
    inputSchema: {
      type: 'object',
      properties: {
        path: PATH_ARG,
        symbol: {
          type: 'string',
          description:
            'Function, method or class name, e.g. "refresh" or "AuthController.refresh".',
        },
        repository: REPOSITORY_ARG,
        head: HEAD_ARG,
      },
      required: ['path'],
    },
  },
  {
    name: 'why',
    title: 'Why is this code like this?',
    description:
      'Reasons behind a file or line: decisions from PRs, reviews and reverts, the commit that last changed the line (with its message), the function there and who knows the code. Use before changing or deleting code that looks odd.',
    inputSchema: {
      type: 'object',
      properties: {
        path: PATH_ARG,
        line: { type: 'number', description: 'Optional line number.' },
        repository: REPOSITORY_ARG,
        head: HEAD_ARG,
      },
      required: ['path'],
    },
  },
  {
    name: 'blast_radius',
    title: 'What breaks if this changes',
    description:
      'Every call site of a file or one of its functions, with the calling line of code, plus importers and tests. Use before changing a signature or deleting code.',
    inputSchema: {
      type: 'object',
      properties: {
        path: PATH_ARG,
        symbol: {
          type: 'string',
          description: 'Optional function/class/method name in that file.',
        },
        repository: REPOSITORY_ARG,
        head: HEAD_ARG,
      },
      required: ['path'],
    },
  },
  {
    name: 'find_existing',
    title: 'Find existing code to reuse',
    description:
      'Search existing functions, classes and methods by what they do (e.g. "format currency"). Use before writing a new helper.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What the code should do.' },
        repository: REPOSITORY_ARG,
      },
      required: ['query'],
    },
  },
  {
    name: 'tests_for',
    title: 'Which tests to run',
    description:
      'The test files that cover the given files (direct importers, same-name tests, and tests one import away), so you run only those instead of the whole suite.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Files you changed.',
        },
        repository: REPOSITORY_ARG,
      },
      required: ['paths'],
    },
  },
  {
    name: 'repo_map',
    title: 'Map of the repository',
    description:
      'One screen on an unfamiliar repo: main areas with their most used code, entry points, API routes and pages, where tests live, and the stack. Call once instead of exploring folders.',
    inputSchema: {
      type: 'object',
      properties: { repository: REPOSITORY_ARG },
    },
  },
  {
    name: 'show_pattern',
    title: 'How this repo does X',
    description:
      'A real example of how this codebase already does something (e.g. "rate limit an endpoint", "send an email", "validate a request body"): the definition and how it is used, so you follow the house pattern on the first try.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What you want to do.' },
        repository: REPOSITORY_ARG,
      },
      required: ['query'],
    },
  },
  {
    name: 'check_change',
    title: 'Check a change before finishing',
    description:
      'Pass your `git diff`. Flags removed or re-signed code still used elsewhere (with callers), decisions the change touches, functions duplicating existing ones, calls inside loops, unused new exports, and the tests to run.',
    inputSchema: {
      type: 'object',
      properties: {
        diff: {
          type: 'string',
          description:
            'Unified diff, e.g. the output of `git diff` (or `git diff HEAD`).',
        },
        repository: REPOSITORY_ARG,
        head: HEAD_ARG,
      },
      required: ['diff'],
    },
  },
  {
    name: 'list_repositories',
    title: 'List repositories',
    description:
      'Repositories connected to this Synapse workspace, with when each was last scanned.',
    inputSchema: { type: 'object', properties: {} },
  },
];

/** Sent once per session in `initialize`; tells the agent when to use what. */
export const MCP_INSTRUCTIONS = [
  "Synapse is this team's memory of the codebase (code graph + PR and commit history). Use it to work faster and with fewer tokens:",
  '0. New to this repository: call repo_map once instead of exploring folders.',
  '1. Starting a task: call plan_change first. To follow how the codebase already does something, show_pattern.',
  "2. Looking at code: use read_code (one function by name, or a file's outline) instead of opening whole files. Open a full file only right before you edit it.",
  '3. Before changing a signature or deleting code: blast_radius (it shows each calling line, so you rarely need to open the callers).',
  '4. Before writing a helper: find_existing.',
  '5. Before changing or deleting code that looks odd: why.',
  '6. Before you finish: check_change with your `git diff`, then run only the tests it (or tests_for) lists, not the whole suite.',
  'Pass `head` (the output of `git rev-parse HEAD`) to Synapse tools: answers then say which files changed since the last scan and quote those at your HEAD. Every answer ends with a line saying how current it is; trust line numbers only when it says "up to date".',
].join('\n');
