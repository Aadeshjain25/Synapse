import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { ACCESS_TOKEN_COOKIE } from '../auth/auth.constants';
import { Public } from '../auth/decorators/public.decorator';
import { TokenService } from '../auth/token.service';
import {
  ExploreFileDto,
  ExploreOverviewDto,
  FilePathQueryDto,
  FileStoryDto,
  FindingDto,
  FindingsQueryDto,
  SourceDto,
} from '../explore/explore.dto';
import { ExploreService } from '../explore/explore.service';
import {
  AnswerDto,
  AskAnswerDto,
  AskQueryDto,
  FeedbackDto,
  PublicRepoStateDto,
  PublicRepoSummaryDto,
  WhyQueryDto,
} from './public-repos.dto';
import { PublicEventsService } from './public-events.service';
import { PublicReposService } from './public-repos.service';

const HOUR = 60 * 60_000;
/**
 * Per visitor (IP). Opening a page that's already mapped counts too, so this
 * is generous; PUBLIC_OPENS_PER_HOUR / PUBLIC_ASKS_PER_10_MIN tune it.
 */
const OPENS_PER_HOUR = Number(process.env.PUBLIC_OPENS_PER_HOUR ?? 60) || 60;
const ASKS_PER_10_MIN = Number(process.env.PUBLIC_ASKS_PER_10_MIN ?? 40) || 40;

/** The list on asksynapse.in/github: repositories people explored lately. */
@ApiTags('public repositories')
@Public()
@Controller('public/github')
export class PublicReposListController {
  constructor(private readonly repos: PublicReposService) {}

  @Get('recent')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Public repositories explored most recently' })
  @ApiOkResponse({ type: [PublicRepoSummaryDto] })
  recent(): Promise<PublicRepoSummaryDto[]> {
    return this.repos.recent();
  }
}

/**
 * Public repo pages: explore any public GitHub repository without an
 * account. Read-only, rate limited per IP, and answered by Synapse's own
 * engine (no AI model, so no cost per question).
 */
@ApiTags('public repositories')
@Public()
@Controller('public/github/:owner/:name')
export class PublicReposController {
  constructor(
    private readonly repos: PublicReposService,
    private readonly explore: ExploreService,
    private readonly tokens: TokenService,
    private readonly events: PublicEventsService,
  ) {}

  /**
   * The signed-in visitor, if any: these pages are public, but a paying
   * user's questions are checked on the paid AI key and their plan.
   */
  private async viewer(req: Request): Promise<string | undefined> {
    const [scheme, value] = req.headers.authorization?.split(' ') ?? [];
    const token =
      scheme?.toLowerCase() === 'bearer' && value
        ? value
        : (req.cookies as Record<string, string> | undefined)?.[
            ACCESS_TOKEN_COOKIE
          ];
    if (!token) return undefined;
    try {
      return (await this.tokens.verifyAccessToken(token)).sub;
    } catch {
      return undefined;
    }
  }

  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: OPENS_PER_HOUR, ttl: HOUR } })
  @ApiOperation({
    summary: 'Open a public repository: scans it if new or older than a day',
  })
  @ApiOkResponse({ type: PublicRepoStateDto })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded.' })
  async open(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Req() req: Request,
  ): Promise<PublicRepoStateDto> {
    const state = await this.repos.open(owner, name);
    void this.events.opened(state.fullName, req);
    return state;
  }

  @Get()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Scan status of an opened public repository' })
  @ApiOkResponse({ type: PublicRepoStateDto })
  status(
    @Param('owner') owner: string,
    @Param('name') name: string,
  ): Promise<PublicRepoStateDto> {
    return this.repos.status(owner, name);
  }

  @Get('overview')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOkResponse({ type: ExploreOverviewDto })
  async overview(
    @Param('owner') owner: string,
    @Param('name') name: string,
  ): Promise<ExploreOverviewDto> {
    const repo = await this.repos.repo(owner, name);
    return this.explore.overview(repo.workspaceId, repo.id);
  }

  @Get('files')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOkResponse({ type: [ExploreFileDto] })
  async files(
    @Param('owner') owner: string,
    @Param('name') name: string,
  ): Promise<ExploreFileDto[]> {
    const repo = await this.repos.repo(owner, name);
    return this.explore.files(repo.workspaceId, repo.id);
  }

  @Get('file')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOkResponse({ type: FileStoryDto })
  async file(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Query() query: FilePathQueryDto,
  ): Promise<FileStoryDto> {
    const repo = await this.repos.repo(owner, name);
    return this.explore.file(repo.workspaceId, repo.id, query.path);
  }

  @Get('source')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOkResponse({ type: SourceDto })
  async source(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Query() query: FilePathQueryDto,
  ): Promise<SourceDto> {
    const repo = await this.repos.repo(owner, name);
    return this.explore.source(repo.workspaceId, repo.id, query.path);
  }

  @Get('findings')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOkResponse({ type: [FindingDto] })
  async findings(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Query() query: FindingsQueryDto,
  ): Promise<FindingDto[]> {
    const repo = await this.repos.repo(owner, name);
    return this.explore.findings(repo.workspaceId, repo.id, query);
  }

  @Get('map')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'One screen on the repository (repo_map)' })
  @ApiOkResponse({ type: AnswerDto })
  async map(
    @Param('owner') owner: string,
    @Param('name') name: string,
  ): Promise<AnswerDto> {
    return {
      markdown: await this.repos.tool(owner, name, 'repo_map', {}),
    };
  }

  @Get('ask')
  @Throttle({ default: { limit: ASKS_PER_10_MIN, ttl: 10 * 60_000 } })
  @ApiOperation({
    summary:
      '"Where would I change X?": the engine\'s edit map, checked by AI against the code while today\'s free checks last',
  })
  @ApiOkResponse({ type: AskAnswerDto })
  async ask(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Query() query: AskQueryDto,
    @Req() req: Request,
  ): Promise<AskAnswerDto> {
    const answer = await this.repos.ask(
      owner,
      name,
      query.q,
      await this.viewer(req),
    );
    const eventId = await this.events.asked(
      `${owner}/${name}`.toLowerCase(),
      query.q,
      {
        aiStatus: answer.ai.status,
        topFile:
          answer.ai.picks[0]?.path ??
          /^\d+\.\s+(\S+)/m.exec(answer.markdown)?.[1] ??
          null,
      },
      req,
    );
    return { ...answer, eventId };
  }

  @Post('feedback')
  @HttpCode(204)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: '👍 or 👎 on an answer (anonymous)' })
  async feedback(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Body() dto: FeedbackDto,
  ): Promise<void> {
    await this.events.vote(
      `${owner}/${name}`.toLowerCase(),
      dto.eventId,
      dto.vote,
    );
  }

  @Get('find')
  @Throttle({ default: { limit: 30, ttl: 10 * 60_000 } })
  @ApiOperation({ summary: 'Find existing code by what it does' })
  @ApiOkResponse({ type: AnswerDto })
  async find(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Query() query: AskQueryDto,
  ): Promise<AnswerDto> {
    return {
      markdown: await this.repos.tool(owner, name, 'find_existing', {
        query: query.q,
      }),
    };
  }

  @Get('why')
  @Throttle({ default: { limit: 30, ttl: 10 * 60_000 } })
  @ApiOperation({
    summary: 'Why a file or line is the way it is (PRs, reviews, commits)',
  })
  @ApiOkResponse({ type: AnswerDto })
  async why(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Query() query: WhyQueryDto,
  ): Promise<AnswerDto> {
    return {
      markdown: await this.repos.tool(owner, name, 'why', {
        path: query.path,
        line: query.line,
      }),
    };
  }
}
