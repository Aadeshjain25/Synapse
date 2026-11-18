import {
  All,
  Body,
  Controller,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

import { Public } from '../auth/decorators/public.decorator';
import {
  isPublicTool,
  parseRepository,
  PUBLIC_MCP_INSTRUCTIONS,
  PUBLIC_MCP_TOOLS,
} from './public-mcp';
import { PublicReposService } from './public-repos.service';

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = {
  name: 'synapse-public',
  title: 'Synapse (public GitHub repos)',
  version: '0.1.0',
};
/** Tool calls per IP per minute; each may open (and scan) a repository. */
const CALLS_PER_MINUTE = Number(process.env.PUBLIC_MCP_PER_MINUTE ?? 30) || 30;

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | {
      jsonrpc: '2.0';
      id: string | number | null;
      error: { code: number; message: string };
    };

const rpcError = (
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

const text = (
  id: string | number | null,
  body: string,
  isError = false,
): JsonRpcResponse => ({
  jsonrpc: '2.0',
  id,
  result: { content: [{ type: 'text', text: body }], isError },
});

/**
 * MCP server for any public GitHub repository, no account:
 *
 *   claude mcp add --transport http synapse-public https://<host>/api/v1/public/mcp
 *
 * Read-only and rate-limited per IP. The first call about a repository
 * nobody has opened starts its scan, like opening it on asksynapse.in/github.
 */
@ApiExcludeController()
@Public()
@Controller('public/mcp')
export class PublicMcpController {
  private readonly logger = new Logger(PublicMcpController.name);

  constructor(private readonly publicRepos: PublicReposService) {}

  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: CALLS_PER_MINUTE, ttl: 60_000 } })
  async handle(@Body() body: unknown, @Res() res: Response): Promise<void> {
    const batch = Array.isArray(body);
    const messages = (batch ? body : [body]) as JsonRpcMessage[];
    if (
      !messages.length ||
      messages.length > 10 ||
      messages.some((m) => !m || typeof m !== 'object')
    ) {
      res.status(400).json(rpcError(null, -32600, 'Invalid JSON-RPC request.'));
      return;
    }
    const responses: JsonRpcResponse[] = [];
    for (const message of messages) {
      const response = await this.dispatch(message);
      if (response) responses.push(response);
    }
    if (!responses.length) {
      res.status(202).end();
      return;
    }
    res
      .status(200)
      .type('application/json')
      .json(batch ? responses : responses[0]);
  }

  @All()
  @SkipThrottle()
  notAllowed(@Res() res: Response): void {
    res
      .status(405)
      .set('Allow', 'POST')
      .json(rpcError(null, -32000, 'Use POST for MCP requests.'));
  }

  async dispatch(message: JsonRpcMessage): Promise<JsonRpcResponse | null> {
    const id = message.id ?? null;
    if (!message.method) return null;
    if (message.id === undefined || message.id === null) return null;

    switch (message.method) {
      case 'initialize': {
        const requested = message.params?.protocolVersion;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion:
              typeof requested === 'string' &&
              SUPPORTED_VERSIONS.includes(requested)
                ? requested
                : SUPPORTED_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions: PUBLIC_MCP_INSTRUCTIONS,
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: PUBLIC_MCP_TOOLS } };
      case 'resources/list':
        return { jsonrpc: '2.0', id, result: { resources: [] } };
      case 'prompts/list':
        return { jsonrpc: '2.0', id, result: { prompts: [] } };
      case 'tools/call':
        return this.call(id, message.params ?? {});
      default:
        return rpcError(id, -32601, `Method "${message.method}" not found.`);
    }
  }

  private async call(
    id: string | number | null,
    params: Record<string, unknown>,
  ): Promise<JsonRpcResponse> {
    const name = params.name;
    if (typeof name !== 'string' || !isPublicTool(name))
      return rpcError(id, -32602, `Unknown tool "${String(name)}".`);
    const raw = params.arguments;
    const args =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    const repo = parseRepository(args.repository);
    if (!repo)
      return text(
        id,
        'Pass `repository` as "owner/name", for example "pallets/flask".',
        true,
      );
    const [owner, repoName] = repo;
    try {
      const state = await this.publicRepos.open(owner, repoName);
      if (state.status === 'failed')
        return text(
          id,
          `Synapse couldn't map ${state.fullName}${state.error ? `: ${state.error}` : '.'}`,
          true,
        );
      if (state.status !== 'ready')
        return text(
          id,
          `Synapse is mapping ${state.fullName} for the first time (usually under a minute). Call this tool again shortly.`,
        );
      const { head: _head, ...rest } = args;
      void _head;
      return text(id, await this.publicRepos.tool(owner, repoName, name, rest));
    } catch (error) {
      if (error instanceof HttpException) return text(id, error.message, true);
      this.logger.error(`public MCP tool ${name} failed`, error as Error);
      return text(
        id,
        'Synapse hit an internal error running this tool. Try again in a moment.',
        true,
      );
    }
  }
}
