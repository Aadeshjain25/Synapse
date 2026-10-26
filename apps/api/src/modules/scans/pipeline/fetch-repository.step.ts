import { Injectable } from '@nestjs/common';
import { InstallationStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../../../core/database/prisma.service';
import {
  GithubApiError,
  GithubApiService,
  PUBLIC_INSTALLATION_ID,
} from '../../github/github-api.service';
import { DEFAULT_LIMITS, extractArchive, PUBLIC_LIMITS } from './archive';
import { ScanError, type ScanContext, type ScanStep } from './scan-context';

const BATCH = 1_000;

/**
 * Step 1: pin the branch to a commit, download that commit's tarball with the
 * installation token (read-only), extract source files in memory and record
 * them in `source_files` (path, language, LOC, size, hash; never contents).
 */
@Injectable()
export class FetchRepositoryStep implements ScanStep {
  readonly name = 'fetch';

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
  ) {}

  async run(context: ScanContext): Promise<void> {
    const { repository, scan } = context;
    const installation = repository.installation;
    if (!installation) {
      throw new ScanError(
        "This repository isn't connected through the Synapse GitHub App, so it can't be scanned.",
      );
    }
    if (installation.status !== InstallationStatus.ACTIVE) {
      throw new ScanError(
        `The GitHub App installation is ${installation.status.toLowerCase()}. Reconnect it on GitHub and scan again.`,
      );
    }

    const branch = scan.branch ?? repository.defaultBranch;
    const sha = await this.call(() =>
      this.github.getBranchHeadSha(
        installation.installationId,
        repository.owner,
        repository.name,
        branch,
      ),
    );
    context.commitSha = sha;

    const { stream } = await this.call(() =>
      this.github.downloadTarball(
        installation.installationId,
        repository.owner,
        repository.name,
        sha,
      ),
    );
    const { files, skippedLarge, configs } = await extractArchive(
      stream,
      installation.installationId === PUBLIC_INSTALLATION_ID
        ? PUBLIC_LIMITS
        : DEFAULT_LIMITS,
    );

    context.files = files.map((file) => ({ ...file, id: randomUUID() }));
    context.configs = configs;
    context.stats.files = files.length;
    context.stats.loc = files.reduce((sum, f) => sum + f.loc, 0);
    context.stats.skippedLargeFiles = skippedLarge;

    for (let i = 0; i < context.files.length; i += BATCH) {
      await this.prisma.sourceFile.createMany({
        data: context.files.slice(i, i + BATCH).map((f) => ({
          id: f.id,
          scanId: scan.id,
          path: f.path,
          language: f.language,
          loc: f.loc,
          sizeBytes: f.sizeBytes,
          contentHash: f.contentHash,
        })),
      });
    }
  }

  /** Turns GitHub HTTP failures into messages users can act on. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof GithubApiError) {
        if (error.status === 404) {
          throw new ScanError(
            "GitHub says this repository or branch doesn't exist, or the app no longer has access to it.",
          );
        }
        if (error.status === 403 || error.status === 429) {
          throw new ScanError(
            'GitHub rate-limited us. The scan will work again in a few minutes.',
          );
        }
        throw new ScanError(`GitHub request failed (${error.status}).`);
      }
      throw error;
    }
  }
}
