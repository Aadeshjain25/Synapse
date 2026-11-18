import { MCP_TOOLS, type McpTool } from '../mcp/mcp-tools.definitions';
import { PUBLIC_TOOLS, type PublicTool } from './public-repos.service';

/** What an agent sees from the public MCP server: any public GitHub repo, no account. */
export const PUBLIC_MCP_INSTRUCTIONS = [
  'Synapse maps public GitHub repositories into a code graph (files, functions, who calls what, tests) plus their pull request history, and answers from it. No account needed.',
  'Pass `repository` as "owner/name" (for example "pallets/flask") or a github.com URL on every call.',
  '1. For "how does X work" or "where would I change Y", call plan_change ONCE with the question as `task`. It returns the key files and line ranges, callers, the pattern to follow and tests.',
  '2. Trust it: open only what it lists. Use read_code for one more function, why for code that looks odd, tests_for for coverage, repo_map for the big picture.',
  'The first question about a repository nobody has opened yet starts a scan (usually under a minute); ask again when it says so.',
  'For private repositories, the team connects them at https://asksynapse.in.',
].join('\n');

const REPO_ARG = {
  type: 'string',
  description:
    'Public GitHub repository as "owner/name" (e.g. "pallets/flask") or its github.com URL.',
};

/** The public tools, with `repository` required and no local-checkout args. */
export const PUBLIC_MCP_TOOLS: McpTool[] = MCP_TOOLS.filter((t) =>
  (PUBLIC_TOOLS as readonly string[]).includes(t.name),
).map((tool) => {
  const schema = tool.inputSchema as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  const { head: _head, ...properties } = schema.properties ?? {};
  void _head;
  return {
    ...tool,
    inputSchema: {
      ...schema,
      properties: { ...properties, repository: REPO_ARG },
      required: [...new Set([...(schema.required ?? []), 'repository'])].filter(
        (r) => r !== 'head',
      ),
    },
  };
});

export const isPublicTool = (name: string): name is PublicTool =>
  (PUBLIC_TOOLS as readonly string[]).includes(name);

/** "owner/name", "https://github.com/owner/name(.git)(/tree/...)" → [owner, name]. */
export function parseRepository(raw: unknown): [string, string] | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '');
  const [owner, name] = cleaned.split('/');
  return owner && name ? [owner, name] : null;
}
