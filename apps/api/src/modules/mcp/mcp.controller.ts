import {
  All,
  Body,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

import { Public } from '../auth/decorators/public.decorator';
import { OAuthService, OAUTH_ACCESS_PREFIX } from '../oauth/oauth.service';
import { ApiTokensService } from './api-tokens.service';
import { MCP_INSTRUCTIONS, MCP_TOOLS } from './mcp-tools.definitions';
import { McpToolsService, ToolInputError } from './mcp-tools.service';

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'synapse', title: 'Synapse', version: '0.4.0' };
const INSTRUCTIONS = MCP_INSTRUCTIONS;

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

/**
 * Synapse's MCP server (Model Context Protocol, Streamable HTTP transport,
 * stateless JSON responses). AI agents such as Claude Code and Cursor add it
 * with a personal token:
 *
 *   claude mcp add --transport http synapse https://<host>/api/v1/mcp \
 *     --header "Authorization: Bearer syn_…"
 *
 * Read-only: every tool answers from the code graph and history of the
 * token's workspace.
 */
@ApiExcludeController()
@Public()
@Controller('mcp')
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(
    private readonly tokens: ApiTokensService,
    private readonly tools: McpToolsService,
    private readonly oauth: OAuthService,
  ) {}

  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async handle(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const token = /^Bearer\s+(.+)$/i.exec(authorization ?? '')?.[1]?.trim();
    // A personal token (syn_…) or an OAuth access token (Sign in with Synapse).
    const owner = token?.startsWith(OAUTH_ACCESS_PREFIX)
      ? await this.oauth.resolveAccess(token)
      : await this.tokens.resolve(token);
    if (!owner) {
      // RFC 9728: point clients at the protected resource metadata so they
      // can start "Sign in with Synapse".
      res
        .status(401)
        .set(
          'WWW-Authenticate',
          `Bearer resource_metadata="${this.oauth.resourceMetadataUrl}"${token ? ', error="invalid_token"' : ''}, scope="synapse:read"`,
        )
        .json(
          rpcError(
            null,
            -32001,
            'Missing or invalid Synapse token. Connect with "Sign in with Synapse", or create a token in Synapse → Settings → AI agents.',
          ),
        );
      return;
    }

    const batch = Array.isArray(body);
    const messages = (batch ? body : [body]) as JsonRpcMessage[];
    if (!messages.length || messages.some((m) => !m || typeof m !== 'object')) {
      res.status(400).json(rpcError(null, -32600, 'Invalid JSON-RPC request.'));
      return;
    }

    const responses: JsonRpcResponse[] = [];
    for (const message of messages) {
      const response = await this.dispatch(owner.workspaceId, message);
      if (response) responses.push(response);
    }
    if (!responses.length) {
      // Only notifications / responses: acknowledged, nothing to return.
      res.status(202).end();
      return;
    }
    res
      .status(200)
      .type('application/json')
      .json(batch ? responses : responses[0]);
  }

  /** The SSE stream and session deletion aren't offered: this server is stateless. */
  @All()
  @SkipThrottle()
  notAllowed(@Res() res: Response): void {
    res
      .status(405)
      .set('Allow', 'POST')
      .json(rpcError(null, -32000, 'Use POST for MCP requests.'));
  }

  /** The fixed guide plus this workspace's vocabulary (never fails the handshake). */
  private async instructionsFor(workspaceId: string): Promise<string> {
    const vocabulary = await this.tools.vocabulary(workspaceId).catch(() => '');
    return vocabulary ? `${INSTRUCTIONS}\n\n${vocabulary}` : INSTRUCTIONS;
  }

  private async dispatch(
    workspaceId: string,
    message: JsonRpcMessage,
  ): Promise<JsonRpcResponse | null> {
    const id = message.id ?? null;
    const isRequest = message.id !== undefined && message.id !== null;
    if (!message.method) return null; // a response from the client
    if (!isRequest) return null; // notification (e.g. notifications/initialized)

    switch (message.method) {
      case 'initialize': {
        const requested =
          typeof message.params?.protocolVersion === 'string'
            ? message.params.protocolVersion
            : null;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion:
              requested && SUPPORTED_VERSIONS.includes(requested)
                ? requested
                : SUPPORTED_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions: await this.instructionsFor(workspaceId),
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
      case 'resources/list':
        return { jsonrpc: '2.0', id, result: { resources: [] } };
      case 'prompts/list':
        return { jsonrpc: '2.0', id, result: { prompts: [] } };
      case 'tools/call': {
        const name = message.params?.name;
        const args = message.params?.arguments;
        if (typeof name !== 'string')
          return rpcError(id, -32602, 'tools/call needs a tool "name".');
        if (!MCP_TOOLS.some((t) => t.name === name))
          return rpcError(id, -32602, `Unknown tool "${name}".`);
        try {
          const text = await this.tools.call(
            workspaceId,
            name,
            args && typeof args === 'object' && !Array.isArray(args)
              ? (args as Record<string, unknown>)
              : {},
          );
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text }], isError: false },
          };
        } catch (error) {
          if (error instanceof ToolInputError) {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: error.message }],
                isError: true,
              },
            };
          }
          this.logger.error(`MCP tool ${name} failed`, error as Error);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: 'Synapse hit an internal error running this tool. Try again in a moment.',
                },
              ],
              isError: true,
            },
          };
        }
      }
      default:
        return rpcError(id, -32601, `Method "${message.method}" not found.`);
    }
  }
}
