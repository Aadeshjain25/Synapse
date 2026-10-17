import { DecisionSource } from '@prisma/client';

import {
  cleanTitle,
  extractDecisions,
  linkedIssueNumbers,
  revertedNumber,
} from './decisions';
import type { GhPullFile, GhReviewComment } from './github-history.types';

const files: GhPullFile[] = [
  {
    filename: 'src/payments/webhook.ts',
    status: 'modified',
    additions: 30,
    deletions: 4,
    patch: '@@ -40,6 +40,20 @@\n+x',
  },
  {
    filename: 'pnpm-lock.yaml',
    status: 'modified',
    additions: 900,
    deletions: 10,
  },
  {
    filename: 'src/payments/webhook.spec.ts',
    status: 'added',
    additions: 50,
    deletions: 0,
    patch: '@@ -0,0 +1,50 @@',
  },
];

const pull = (
  overrides: Partial<Parameters<typeof extractDecisions>[0]> = {},
) => ({
  number: 188,
  title: 'fix(payments): retry Stripe webhooks with backoff',
  body: null as string | null,
  htmlUrl: 'https://github.com/acme/app/pull/188',
  merged: true,
  revertsNumber: null as number | null,
  ...overrides,
});

const comment = (
  overrides: Partial<GhReviewComment> = {},
): GhReviewComment => ({
  id: 9001,
  path: 'src/payments/webhook.ts',
  line: 52,
  original_line: 52,
  body: 'Check the idempotency key before retrying, because a retry without it caused duplicate charges last time.',
  user: { login: 'riya' },
  created_at: '2026-03-01T10:00:00Z',
  html_url: 'https://github.com/acme/app/pull/188#discussion_r9001',
  ...overrides,
});

describe('extractDecisions', () => {
  it('takes the "Why" section of a merged PR and links the changed lines', () => {
    const [decision] = extractDecisions(
      pull({
        body: '## What\nAdds retries.\n\n## Why\nStripe times out under load, so we retry with backoff instead of failing the order.\n\n## Testing\nUnit tests.',
      }),
      files,
      [],
    );
    expect(decision).toMatchObject({
      source: DecisionSource.PULL_REQUEST,
      summary: 'Retry Stripe webhooks with backoff',
      rationale:
        'Stripe times out under load, so we retry with backoff instead of failing the order.',
    });
    // lockfiles are never linked; biggest change first; lines from the diff
    expect(decision.links).toEqual([
      { path: 'src/payments/webhook.spec.ts', startLine: 1, endLine: 50 },
      { path: 'src/payments/webhook.ts', startLine: 40, endLine: 59 },
    ]);
  });

  it('falls back to sentences that explain a choice, ignoring template noise', () => {
    const [decision] = extractDecisions(
      pull({
        body: '<!-- describe your change -->\n- [x] Tests added\nWe switched to a queue because synchronous sends were timing out.',
      }),
      files,
      [],
    );
    expect(decision.rationale).toBe(
      'We switched to a queue because synchronous sends were timing out.',
    );
  });

  it('creates nothing for PRs without any reasoning, or not merged', () => {
    expect(extractDecisions(pull({ body: 'Bump deps.' }), files, [])).toEqual(
      [],
    );
    expect(
      extractDecisions(
        pull({ merged: false, body: '## Why\nBecause reasons that matter.' }),
        files,
        [],
      ),
    ).toEqual([]);
  });

  it('records reverts with their reason', () => {
    const [decision] = extractDecisions(
      pull({
        title: 'Revert "Retry Stripe webhooks"',
        body: 'Reverts acme/app#150\n\nRetries without the idempotency key charged customers twice.',
        revertsNumber: 150,
      }),
      files,
      [],
    );
    expect(decision).toMatchObject({
      source: DecisionSource.REVERT,
      summary: 'Reverted: Retry Stripe webhooks',
      rationale: 'Retries without the idempotency key charged customers twice.',
    });
  });

  it('keeps review comments that argue for something on a line', () => {
    const decisions = extractDecisions(pull({ body: '' }), files, [
      comment(),
      comment({ id: 2, body: 'nit: rename this' }),
      comment({ id: 3, user: { login: 'dependabot[bot]' } }),
      comment({
        id: 4,
        body: '```suggestion\nconst x = 1; // because it is better\n```',
      }),
    ]);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      source: DecisionSource.REVIEW_COMMENT,
      githubCommentId: '9001',
      summary:
        'Check the idempotency key before retrying, because a retry without it caused duplicate charges last time.',
      links: [{ path: 'src/payments/webhook.ts', startLine: 52, endLine: 52 }],
    });
  });
});

describe('text helpers', () => {
  it('cleans conventional-commit prefixes', () => {
    expect(cleanTitle('feat(api)!: add thing')).toBe('Add thing');
    expect(cleanTitle('Plain title')).toBe('Plain title');
  });

  it('finds linked issues in the same repository only', () => {
    expect(
      linkedIssueNumbers(
        'Fixes #12 and closes acme/app#40, resolves other/repo#7',
        'acme/app',
      ),
    ).toEqual([12, 40]);
  });

  it('detects reverted PR numbers', () => {
    expect(revertedNumber('Revert "x"', 'Reverts acme/app#123')).toBe(123);
    expect(revertedNumber('Normal', 'nothing')).toBeNull();
  });
});
