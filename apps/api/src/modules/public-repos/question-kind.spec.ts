import { isOverviewQuestion } from './answer-check';
import { questionKind, stepsOnLines, subjectOf } from './question-kind';

const kind = (q: string) => questionKind(q, isOverviewQuestion);

describe('questionKind', () => {
  it.each([
    ['Explain the request lifecycle', 'flow'],
    ['How does a request get handled?', 'flow'],
    ['What happens when a user logs in?', 'flow'],
    ['Walk me through the login flow', 'flow'],
    ['What tests cover sessions?', 'tests'],
    ['Are there tests for the router?', 'tests'],
    ['Is there any dead code?', 'cleanup'],
    ['Any duplicate functions?', 'cleanup'],
    ['Which files changed most recently?', 'history'],
    ['Who wrote the router?', 'history'],
    ['What is this repo about?', 'overview'],
    ['Give me its architecture', 'overview'],
    ['Walk me through the repo', 'overview'],
    ['Where is url_for implemented?', 'change'],
    ['Where would I add rate limiting?', 'change'],
    ['Why are sessions stored in signed cookies?', 'change'],
  ])('%s → %s', (q, k) => expect(kind(q)).toBe(k));
});

describe('subjectOf', () => {
  it('keeps what the question is about', () => {
    expect(subjectOf('What tests cover sessions?')).toBe('sessions');
    expect(subjectOf('Explain the request lifecycle')).toBe('request');
    expect(subjectOf('What happens when a user logs in?')).toBe('user logs in');
  });
});

describe('stepsOnLines', () => {
  it('puts each numbered step on its own line', () => {
    expect(stepsOnLines('1. Start here. 2. Then this. 10. Last.')).toBe(
      '1. Start here.\n2. Then this.\n10. Last.',
    );
  });
  it('leaves text without steps alone', () => {
    expect(stepsOnLines('Version 2.0 is out.')).toBe('Version 2.0 is out.');
  });
});
