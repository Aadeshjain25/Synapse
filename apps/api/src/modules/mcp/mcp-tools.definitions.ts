/** An MCP tool: name, description for the agent, JSON Schema for its input. */
export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** MCP tool annotations; Claude's connector directory requires them. */
  annotations?: {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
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
const TOOLS: McpTool[] = [
  {
    name: 'plan_change',
    title: 'Plan a code change',
    description:
      'Call ONCE at the start of a coding task. A complete brief: files and line ranges to change, the key functions in full with their callers, the existing pattern to follow, decisions not to break and the only tests to run. From the code graph, not guesses.',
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
        detail: {
          type: 'string',
          enum: ['map', 'full'],
          description:
            'map: a short edit map (files, line ranges, pattern, unit tests); full: also the key functions in full. Default: map for code changes, full for plans and questions.',
        },
        targets: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Real names in this repo the task is about (functions, classes, constants, files), from the vocabulary in the server instructions, e.g. ["AuthController.refresh"].',
        },
        terms: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Words this codebase would use for the task, e.g. ["throttle"] for "rate limiting", ["revoke", "grant"] for "disconnect apps".',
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
    name: 'review_change',
    title: 'AI review of a change',
    description:
      "Pass your `git diff` for a code review by Synapse's PR reviewer: real bugs only (logic, nulls, async, errors, security, broken contracts), each with file, line and the concrete failure. Uses the team's code graph for callers. Counts as one AI review.",
    inputSchema: {
      type: 'object',
      properties: {
        diff: {
          type: 'string',
          description: 'Unified diff, e.g. the output of `git diff HEAD`.',
        },
        task: {
          type: 'string',
          description: 'One line on what the change is for (optional).',
        },
        repository: REPOSITORY_ARG,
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

/**
 * Every Synapse tool only reads: none writes or deletes. review_change asks
 * an AI model, so it is neither idempotent nor closed-world.
 */
export const MCP_TOOLS: McpTool[] = TOOLS.map((tool) => ({
  ...tool,
  annotations: {
    title: tool.title,
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: tool.name !== 'review_change',
    openWorldHint: tool.name === 'review_change',
  },
}));

/** Sent once per session in `initialize`; tells the agent when to use what. */
export const MCP_INSTRUCTIONS = [
  "Synapse is this team's memory of the codebase (code graph + PR and commit history). Use it to get a change right the first time:",
  "1. At the start of a coding task, call plan_change ONCE with the task, `head` (the output of `git rev-parse HEAD`), and the repo's own names for it in `targets` and `terms` (see the vocabulary below, if present). For a code change it returns an edit map: files and line ranges, callers, the pattern to copy, decisions not to break and the unit tests; for a plan or question, the key code in full.",
  "2. Trust it: don't grep or search for what it lists.",
  "3. That one call is usually all you need. Open only the line ranges it gives (Read with offset/limit). Call another Synapse tool only for something it doesn't cover: why (code that looks odd), blast_radius (a signature change), read_code (one more function).",
  '4. Run the unit tests it lists once. check_change is optional, for changes to shared signatures.',
  'Each answer ends with a line saying how current it is; if it says files changed since the scan, re-check line numbers in those files before editing.',
].join('\n');
