import {
  createReadStream,
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { INestApplication } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../../src/core/database/prisma.service';
import { GithubApiService } from '../../src/modules/github/github-api.service';
import { PUBLIC_WORKSPACE_SLUG } from '../../src/modules/public-repos/public-repos.service';
import { ExploreService } from '../../src/modules/explore/explore.service';
import { ScanRunnerService } from '../../src/modules/scans/scan-runner.service';
import { createTestApp } from '../utils/create-test-app';
import golden from './golden.json';

/**
 * Accuracy benchmark: scans the pinned repositories in golden.json and asks
 * every question, scoring whether the right file comes first (and in the top
 * 3), for the engine and, when GEMINI_API_KEY is set, the AI-checked answer.
 * Also fails on cleanup false alarms for files listed in `notDead`.
 *
 * Off by default (downloads repositories). Run with:
 *   ACCURACY=1 pnpm --filter api test:e2e -- accuracy
 * Tarballs come from the GitHub API (GITHUB_TOKEN for private repos) (or ACCURACY_TARBALLS=<dir> with
 * <owner>-<name>.tar.gz files). MIN_TOP1 sets the pass mark (default 0.65,
 * today's engine-only baseline: raise it as the engine improves).
 */
const run = process.env.ACCURACY === '1' ? describe : describe.skip;
const MIN_TOP1 = Number(process.env.MIN_TOP1 ?? 0.65);

interface Golden {
  repo: string;
  commit: string;
  questions: { q: string; expect: string[] }[];
  notDead?: string[];
}

run('accuracy benchmark', () => {
  jest.setTimeout(60 * 60_000);
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const realFetch = global.fetch;
  const rows: string[] = [];
  const score = { engine1: 0, engine3: 0, ai1: 0, aiAsked: 0, total: 0 };
  /** Why answers weren't AI-checked (off, busy, limit, error): shown in the report. */
  const aiStatus = new Map<string, number>();
  const falseAlarms: string[] = [];

  async function tarball(repo: string, commit: string): Promise<string> {
    const dir = process.env.ACCURACY_TARBALLS ?? '/tmp/synapse-accuracy';
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${repo.replace('/', '-')}.tar.gz`);
    if (existsSync(file)) return file;
    // The API tarball URL works for public repos, and for private ones the
    // token can read (CI passes its own token, which can read this repo).
    const res = await realFetch(
      `https://api.github.com/repos/${repo}/tarball/${commit}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'synapse-accuracy',
          ...(process.env.GITHUB_TOKEN
            ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
            : {}),
        },
      },
    );
    if (!res.ok) throw new Error(`download ${repo}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return file;
  }

  beforeAll(async () => {
    process.env.GITHUB_PUBLIC_TOKEN ||= 'accuracy';
    // One machine asks hundreds of questions: the per-IP limit isn't under test.
    jest.spyOn(ThrottlerGuard.prototype, 'canActivate').mockResolvedValue(true);
    app = await createTestApp();
    prisma = app.get(PrismaService);
    await prisma.workspace.deleteMany({
      where: { slug: PUBLIC_WORKSPACE_SLUG },
    });
  });

  afterAll(async () => {
    const pct = (n: number, d: number) =>
      d ? `${Math.round((100 * n) / d)}%` : '–';
    const summary = [
      '| repo | question | engine #1 | engine top 3 | AI #1 |',
      '|---|---|---|---|---|',
      ...rows,
      '',
      `Engine: right file first ${pct(score.engine1, score.total)}, in top 3 ${pct(score.engine3, score.total)} (${score.total} questions)`,
      score.aiAsked
        ? `AI-checked: right file first ${pct(score.ai1, score.aiAsked)} (${score.aiAsked} checked)`
        : `AI-checked: none (${process.env.GEMINI_API_KEY ? 'key set' : 'no GEMINI_API_KEY'})`,
      `AI status: ${[...aiStatus].map(([k, v]) => `${k} ${v}`).join(', ')}`,
      `Cleanup false alarms: ${falseAlarms.length ? falseAlarms.join(', ') : 'none'}`,
    ].join('\n');
    console.log(summary);
    writeFileSync('accuracy-report.md', summary);
    await prisma.workspace.deleteMany({
      where: { slug: PUBLIC_WORKSPACE_SLUG },
    });
    await app.close();
  });

  // ACCURACY_REPOS=hono,fastify: run only repos whose name contains one of these.
  const only = (process.env.ACCURACY_REPOS ?? '').split(',').filter(Boolean);
  for (const g of (golden.repos as Golden[]).filter(
    (r) => !only.length || only.some((o) => r.repo.includes(o)),
  )) {
    it(`answers ${g.repo}`, async () => {
      const file = await tarball(g.repo, g.commit);
      const gh = app.get(GithubApiService);
      const [owner = '', name = ''] = g.repo.split('/');
      jest.spyOn(gh, 'getPublicRepo').mockResolvedValue({
        id: Math.floor(Math.random() * 1e9),
        name,
        full_name: g.repo,
        owner: { login: owner },
        private: false,
        default_branch: 'main',
        description: null,
        html_url: `https://github.com/${g.repo}`,
        size: 1,
      } as never);
      jest.spyOn(gh, 'getBranchHeadSha').mockResolvedValue(g.commit);
      // The AI check reads code excerpts from GitHub; read them from the
      // pinned tarball instead (CI has no token for other people's repos).
      const src = join(
        process.env.ACCURACY_TARBALLS ?? '/tmp/synapse-accuracy',
        `${g.repo.replace('/', '-')}-src`,
      );
      if (!existsSync(src)) {
        mkdirSync(src, { recursive: true });
        execFileSync('tar', ['xzf', file, '-C', src, '--strip-components=1']);
      }
      jest
        .spyOn(app.get(ExploreService), 'textAt')
        .mockImplementation((_i, _o, _n, _ref, path: string) => {
          try {
            return Promise.resolve(
              readFileSync(join(src, path), 'utf8').split('\n'),
            );
          } catch {
            return Promise.resolve([]);
          }
        });
      jest.spyOn(gh, 'downloadTarball').mockImplementation(() =>
        Promise.resolve({
          stream: createReadStream(file) as Readable,
          sizeHint: null,
        } as never),
      );
      const http = () => request(app.getHttpServer());
      const base = `/api/v1/public/github/${g.repo}`;
      await http().post(base).expect(200);
      const scan = await prisma.scan.findFirstOrThrow({
        where: { repository: { fullName: g.repo } },
        orderBy: { createdAt: 'desc' },
      });
      await app.get(ScanRunnerService).run(scan.id);
      const done = await prisma.scan.findUniqueOrThrow({
        where: { id: scan.id },
      });
      expect(done.status).toBe('SUCCEEDED');

      for (const { q, expect: right } of g.questions) {
        // Public endpoints are rate limited per minute: wait it out.
        let res = await http().get(`${base}/ask`).query({ q });
        // The free AI tier allows a few checks a minute: wait and ask again
        // (a checked answer is cached, so a retry costs nothing extra).
        for (
          let tries = 0;
          tries < 4 &&
          ['busy', 'limit'].includes(
            (res.body as { ai?: { status?: string } }).ai?.status ?? '',
          ) &&
          !!process.env.GEMINI_API_KEY;
          tries++
        ) {
          await new Promise((r) => setTimeout(r, 20_000));
          res = await http().get(`${base}/ask`).query({ q });
        }
        const body = res.body as {
          markdown: string;
          ai: { status: string; picks: { path: string }[] };
        };
        const files = [...body.markdown.matchAll(/^\d+\.\s+(\S+)/gm)].map(
          (m) => m[1],
        );
        const e1 = right.includes(files[0] ?? '');
        const e3 = files.slice(0, 3).some((f) => right.includes(f ?? ''));
        const aiTop =
          body.ai.status === 'checked' ? body.ai.picks[0]?.path : undefined;
        const a1 = aiTop !== undefined && right.includes(aiTop);
        score.total += 1;
        aiStatus.set(body.ai.status, (aiStatus.get(body.ai.status) ?? 0) + 1);
        if (e1) score.engine1 += 1;
        if (e3) score.engine3 += 1;
        if (body.ai.status === 'checked') {
          score.aiAsked += 1;
          if (a1) score.ai1 += 1;
        }
        rows.push(
          `| ${g.repo} | ${q} | ${e1 ? '✓' : `✗ ${files[0] ?? '(none)'}`} | ${e3 ? '✓' : '✗'} | ${body.ai.status === 'checked' ? (a1 ? '✓' : `✗ ${aiTop ?? 'not sure'}`) : '–'} |`,
        );
      }

      const findings = await prisma.finding.findMany({
        where: { scanId: scan.id, type: 'DEAD_CODE' },
        include: { file: { select: { path: true } } },
      });
      for (const f of findings)
        if (f.file && g.notDead?.includes(f.file.path))
          falseAlarms.push(`${g.repo}:${f.file.path}`);
    });
  }

  it('meets the bar', () => {
    expect(falseAlarms).toEqual([]);
    expect(score.engine1 / Math.max(1, score.total)).toBeGreaterThanOrEqual(
      MIN_TOP1,
    );
  });
});
