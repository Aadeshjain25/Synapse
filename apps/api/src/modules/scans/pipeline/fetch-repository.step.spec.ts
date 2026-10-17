import { InstallationStatus } from '@prisma/client';
import { PassThrough } from 'node:stream';
import { create } from 'tar';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PrismaService } from '../../../core/database/prisma.service';
import {
  GithubApiError,
  GithubApiService,
} from '../../github/github-api.service';
import { FetchRepositoryStep } from './fetch-repository.step';
import { ScanError, type ScanContext } from './scan-context';

function repoTarball() {
  const root = mkdtempSync(join(tmpdir(), 'synapse-fetch-'));
  mkdirSync(join(root, 'acme-app-sha', 'src'), { recursive: true });
  writeFileSync(
    join(root, 'acme-app-sha', 'src', 'a.ts'),
    'export const a = 1\n',
  );
  const out = new PassThrough();
  create({ gzip: true, cwd: root }, ['acme-app-sha']).pipe(out);
  return out;
}

const context = (
  installation: unknown = {
    installationId: '42',
    status: InstallationStatus.ACTIVE,
  },
): ScanContext =>
  ({
    scan: { id: 's-1', branch: 'main' },
    repository: {
      id: 'r-1',
      owner: 'acme',
      name: 'app',
      defaultBranch: 'main',
      installation,
    },
    stats: {},
  }) as unknown as ScanContext;

describe('FetchRepositoryStep', () => {
  const prisma = { sourceFile: { createMany: jest.fn() } };
  const github = { getBranchHeadSha: jest.fn(), downloadTarball: jest.fn() };
  const step = new FetchRepositoryStep(
    prisma as unknown as PrismaService,
    github as unknown as GithubApiService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('pins the branch to a commit, extracts files and records them', async () => {
    github.getBranchHeadSha.mockResolvedValue('f'.repeat(40));
    github.downloadTarball.mockResolvedValue({ stream: repoTarball() });
    const ctx = context();

    await step.run(ctx);

    expect(github.downloadTarball).toHaveBeenCalledWith(
      '42',
      'acme',
      'app',
      'f'.repeat(40),
    );
    expect(ctx.commitSha).toBe('f'.repeat(40));
    expect(ctx.files).toHaveLength(1);
    expect(ctx.stats).toMatchObject({ files: 1, loc: 1 });
    expect(prisma.sourceFile.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          scanId: 's-1',
          path: 'src/a.ts',
          language: 'typescript',
          id: ctx.files?.[0].id,
        }),
      ],
    });
  });

  it('refuses repositories without a GitHub App installation', async () => {
    await expect(step.run(context(null))).rejects.toBeInstanceOf(ScanError);
  });

  it('refuses suspended installations', async () => {
    await expect(
      step.run(
        context({ installationId: '42', status: InstallationStatus.SUSPENDED }),
      ),
    ).rejects.toThrow(/suspended/);
  });

  it('turns a GitHub 404 into an actionable message', async () => {
    github.getBranchHeadSha.mockRejectedValue(new GithubApiError(404, 'nope'));
    await expect(step.run(context())).rejects.toThrow(/doesn't exist/);
  });
});
