import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Public } from '../auth/decorators/public.decorator';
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
  AskQueryDto,
  PublicRepoStateDto,
  PublicRepoSummaryDto,
  WhyQueryDto,
} from './public-repos.dto';
import { PublicReposService } from './public-repos.service';

const HOUR = 60 * 60_000;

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
  ) {}

  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: HOUR } })
  @ApiOperation({
    summary: 'Open a public repository: scans it if new or older than a day',
  })
  @ApiOkResponse({ type: PublicRepoStateDto })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded.' })
  open(
    @Param('owner') owner: string,
    @Param('name') name: string,
  ): Promise<PublicRepoStateDto> {
    return this.repos.open(owner, name);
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
  @Throttle({ default: { limit: 30, ttl: 10 * 60_000 } })
  @ApiOperation({
    summary:
      '"Where would I change X?": files, lines, callers and tests (plan_change)',
  })
  @ApiOkResponse({ type: AnswerDto })
  async ask(
    @Param('owner') owner: string,
    @Param('name') name: string,
    @Query() query: AskQueryDto,
  ): Promise<AnswerDto> {
    return {
      markdown: await this.repos.tool(owner, name, 'plan_change', {
        task: query.q,
        detail: 'map',
      }),
    };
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
