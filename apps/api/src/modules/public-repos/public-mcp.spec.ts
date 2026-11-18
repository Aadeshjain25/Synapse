import { NotFoundException } from '@nestjs/common';

import { parseRepository, PUBLIC_MCP_TOOLS } from './public-mcp';
import { PublicMcpController } from './public-mcp.controller';
import type { PublicReposService } from './public-repos.service';

describe('parseRepository', () => {
  it.each([
    ['pallets/flask', ['pallets', 'flask']],
    ['https://github.com/pallets/flask', ['pallets', 'flask']],
    ['github.com/pallets/flask.git', ['pallets', 'flask']],
    ['https://github.com/pallets/flask/tree/main/src', ['pallets', 'flask']],
  ])('reads %s', (raw, expected) => {
    expect(parseRepository(raw)).toEqual(expected);
  });
  it.each(['flask', '', 42, null])('refuses %p', (raw) => {
    expect(parseRepository(raw)).toBeNull();
  });
});

describe('PUBLIC_MCP_TOOLS', () => {
  it('only offers read-only public tools, each needing a repository', () => {
    const names = PUBLIC_MCP_TOOLS.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        'blast_radius',
        'find_existing',
        'plan_change',
        'read_code',
        'repo_map',
        'tests_for',
        'why',
      ].sort(),
    );
    for (const tool of PUBLIC_MCP_TOOLS) {
      const schema = tool.inputSchema as {
        properties: Record<string, unknown>;
        required: string[];
      };
      expect(schema.required).toContain('repository');
      expect(schema.properties.head).toBeUndefined();
    }
  });
});

describe('PublicMcpController', () => {
  const publicRepos = { open: jest.fn(), tool: jest.fn() };
  const controller = new PublicMcpController(
    publicRepos as unknown as PublicReposService,
  );
  const call = (args: Record<string, unknown>, name = 'plan_change') =>
    controller.dispatch({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }) as Promise<{
      result: { content: { text: string }[]; isError: boolean };
    }>;

  beforeEach(() => jest.clearAllMocks());

  it('answers from a ready repository', async () => {
    publicRepos.open.mockResolvedValue({
      fullName: 'pallets/flask',
      status: 'ready',
    });
    publicRepos.tool.mockResolvedValue('# Edit map');
    const res = await call({
      repository: 'https://github.com/pallets/flask',
      task: 'routing',
      head: 'abc',
    });
    expect(publicRepos.tool).toHaveBeenCalledWith(
      'pallets',
      'flask',
      'plan_change',
      { repository: 'https://github.com/pallets/flask', task: 'routing' },
    );
    expect(res.result).toEqual({
      content: [{ type: 'text', text: '# Edit map' }],
      isError: false,
    });
  });

  it('says to ask again while the first scan runs', async () => {
    publicRepos.open.mockResolvedValue({
      fullName: 'a/b',
      status: 'running',
    });
    const res = await call({ repository: 'a/b', task: 'x' });
    expect(publicRepos.tool).not.toHaveBeenCalled();
    expect(res.result.content[0].text).toContain('Call this tool again');
  });

  it('turns "not a public repo" into a tool error, not a crash', async () => {
    publicRepos.open.mockRejectedValue(
      new NotFoundException("a/b isn't a public GitHub repository."),
    );
    const res = await call({ repository: 'a/b', task: 'x' });
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toContain("isn't a public");
  });

  it('refuses tools that are not public, and a missing repository', async () => {
    const unknown = (await controller.dispatch({
      id: 2,
      method: 'tools/call',
      params: { name: 'list_repositories', arguments: {} },
    })) as { error: { code: number } };
    expect(unknown.error.code).toBe(-32602);
    const missing = await call({ task: 'x' });
    expect(missing.result.isError).toBe(true);
    expect(publicRepos.open).not.toHaveBeenCalled();
  });

  it('lists the public tools and its own instructions', async () => {
    const init = (await controller.dispatch({
      id: 3,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    })) as { result: { instructions: string; protocolVersion: string } };
    expect(init.result.protocolVersion).toBe('2025-06-18');
    expect(init.result.instructions).toContain('owner/name');
  });
});
