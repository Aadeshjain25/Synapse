import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Parser, type ReadEntry } from 'tar';

import { ScanError } from './scan-context';
import { isSkippedPath, languageOf } from './languages';

export interface ArchiveLimits {
  /** Max bytes downloaded (compressed). */
  maxDownloadBytes: number;
  /** Max number of source files kept. */
  maxFiles: number;
  /** Files larger than this are skipped (generated code, fixtures). */
  maxFileBytes: number;
  /** Max total bytes of source kept in memory. */
  maxTotalBytes: number;
  /** What to tell the user when there are more than maxFiles files. */
  tooManyFiles?: string;
}

/** Beta limits sized for a 512 MB free-tier instance. */
export const DEFAULT_LIMITS: ArchiveLimits = {
  maxDownloadBytes: 150 * 1024 * 1024,
  maxFiles: 5_000,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
};

/** No-signup public repo pages: smaller, so anyone's scan stays quick. */
export const PUBLIC_LIMITS: ArchiveLimits = {
  maxDownloadBytes: 60 * 1024 * 1024,
  maxFiles: 3_000,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 25 * 1024 * 1024,
  tooManyFiles:
    'This repository has more than 3,000 source files, over the limit for free public scans. Sign up to scan bigger repositories.',
};

export interface ExtractedFile {
  /** Repo-relative POSIX path. */
  path: string;
  language: string;
  content: string;
  /** Non-blank lines. */
  loc: number;
  sizeBytes: number;
  contentHash: string;
}

export interface ExtractResult {
  files: ExtractedFile[];
  /** Source files skipped because they were too large. */
  skippedLarge: number;
  /** Config files the parser needs (tsconfig.json, package.json), keyed by path. */
  configs: Map<string, string>;
}

const CONFIG_FILES = new Set([
  'tsconfig.json',
  'jsconfig.json',
  'package.json',
]);
const MAX_CONFIG_BYTES = 256 * 1024;

/**
 * Reads a GitHub tarball entirely in memory: nothing is written to disk, so
 * there is no path-traversal or symlink risk. Only regular files with a known
 * language (plus tsconfig/package.json) are kept; dependency and build
 * directories are skipped; hard limits stop huge repositories early.
 */
export function extractArchive(
  source: Readable,
  limits: ArchiveLimits = DEFAULT_LIMITS,
): Promise<ExtractResult> {
  return new Promise((resolve, reject) => {
    const files: ExtractedFile[] = [];
    const configs = new Map<string, string>();
    let skippedLarge = 0;
    let totalBytes = 0;
    let downloaded = 0;
    let failed = false;

    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      source.destroy();
      reject(error);
    };

    const parser = new Parser({
      onReadEntry: (entry: ReadEntry) => {
        const path = normalisePath(entry.path);
        const name = path ? path.slice(path.lastIndexOf('/') + 1) : '';
        const isConfig =
          !!path && CONFIG_FILES.has(name) && !isSkippedPath(path);
        const language = path && !isSkippedPath(path) ? languageOf(path) : null;

        if (entry.type !== 'File' || !path || (!language && !isConfig)) {
          entry.resume();
          return;
        }
        if (isConfig && entry.size > MAX_CONFIG_BYTES) {
          entry.resume();
          return;
        }
        if (language && entry.size > limits.maxFileBytes) {
          skippedLarge++;
          entry.resume();
          return;
        }

        const chunks: Buffer[] = [];
        entry.on('data', (chunk: Buffer) => chunks.push(chunk));
        entry.on('end', () => {
          if (failed) return;
          const buffer = Buffer.concat(chunks);
          if (isConfig && !language) {
            configs.set(path, buffer.toString('utf8'));
            return;
          }
          if (looksBinary(buffer)) return;

          totalBytes += buffer.length;
          if (files.length >= limits.maxFiles) {
            fail(
              new ScanError(
                limits.tooManyFiles ??
                  `This repository has more than ${limits.maxFiles.toLocaleString('en')} source files, ` +
                    'which is over the private-beta limit. Contact us to raise it.',
              ),
            );
            return;
          }
          if (totalBytes > limits.maxTotalBytes) {
            fail(
              new ScanError(
                `This repository has more than ${Math.round(limits.maxTotalBytes / 1024 / 1024)} MB of source code, ` +
                  'which is over the private-beta limit. Contact us to raise it.',
              ),
            );
            return;
          }
          const content = buffer.toString('utf8');
          files.push({
            path,
            language: language as string,
            content,
            loc: countLoc(content),
            sizeBytes: buffer.length,
            contentHash: createHash('sha256').update(buffer).digest('hex'),
          });
        });
      },
    });

    source.on('data', (chunk: Buffer) => {
      downloaded += chunk.length;
      if (downloaded > limits.maxDownloadBytes) {
        fail(
          new ScanError(
            'This repository download is over the private-beta size limit. Contact us to raise it.',
          ),
        );
      }
    });
    source.on('error', (error) =>
      fail(new ScanError(`Download from GitHub failed: ${error.message}`)),
    );
    parser.on('error', (error: Error) =>
      fail(
        new ScanError(`Couldn't read the repository archive: ${error.message}`),
      ),
    );
    parser.on('end', () => {
      if (!failed) resolve({ files, skippedLarge, configs });
    });
    source.pipe(parser);
  });
}

/**
 * GitHub archives wrap everything in "<owner>-<repo>-<sha>/". Strip that
 * folder and reject anything that could escape the repository root.
 */
export function normalisePath(raw: string): string | null {
  const parts = raw.replace(/\\/g, '/').split('/').filter(Boolean);
  parts.shift();
  if (parts.length === 0) return null;
  if (parts.some((p) => p === '..' || p === '.')) return null;
  if (raw.startsWith('/')) return null;
  return parts.join('/');
}

export function countLoc(content: string): number {
  let loc = 0;
  for (const line of content.split('\n')) if (line.trim()) loc++;
  return loc;
}

/** NUL bytes in the first 8 KB → treat as binary and skip. */
function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8192).includes(0);
}
