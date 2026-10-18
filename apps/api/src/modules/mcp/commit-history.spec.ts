import { joinCutHeadline } from './commit-history.service';

describe('joinCutHeadline', () => {
  it('rejoins a commit title GitHub cut at ~72 characters', () => {
    expect(
      joinCutHeadline(
        'feat(auth): email + password authentication with rotating refresh tok…',
        '…ens (Part 3)\n\n- POST /auth/signup',
      ),
    ).toEqual({
      headline:
        'feat(auth): email + password authentication with rotating refresh tokens (Part 3)',
      body: '- POST /auth/signup',
    });
    expect(joinCutHeadline('short title', 'body')).toEqual({
      headline: 'short title',
      body: 'body',
    });
  });
});
