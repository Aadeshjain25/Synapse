import {
  changedRanges,
  closedIssues,
  isBugIssue,
  overlaps,
} from './issue-cases';
import { questionOf } from './run-issues';

describe('issue → code cases', () => {
  it('reads the issues a commit message closes', () => {
    expect(
      closedIssues(
        'fix: HAR charset (#6801)\n\nFixes #6797, closes: #12\nresolved org/other#9',
        'hoppscotch/hoppscotch',
      ),
    ).toEqual([6797, 12]);
    expect(
      closedIssues('Resolves hoppscotch/hoppscotch#5', 'hoppscotch/hoppscotch'),
    ).toEqual([5]);
    // A PR number in the subject is not an issue it closes.
    expect(closedIssues('feat: dark mode (#77)')).toEqual([]);
  });

  it('turns a -U0 diff into the old lines each file changed', () => {
    const diff = [
      'diff --git a/src/har.ts b/src/har.ts',
      '--- a/src/har.ts',
      '+++ b/src/har.ts',
      '@@ -97,8 +97,12 @@ const convert',
      '@@ -130 +134 @@',
      '@@ -150,0 +155,3 @@',
      'diff --git a/src/new.ts b/src/new.ts',
      '--- /dev/null',
      '+++ b/src/new.ts',
      '@@ -0,0 +1,4 @@',
    ].join('\n');
    expect([...changedRanges(diff)]).toEqual([
      [
        'src/har.ts',
        [
          [97, 104],
          [130, 130],
          [150, 150],
        ],
      ],
    ]);
  });

  it('keeps bug reports by label or title', () => {
    expect(isBugIssue({ title: 'Add dark mode', labels: ['bug'] })).toBe(true);
    expect(
      isBugIssue({
        title: '[bug]: HAR import treats JSON as text',
        labels: [],
      }),
    ).toBe(true);
    expect(isBugIssue({ title: 'Export crashes on save', labels: [] })).toBe(
      true,
    );
    expect(
      isBugIssue({ title: 'Support OAuth device flow', labels: ['feature'] }),
    ).toBe(false);
  });

  it('overlaps: any shared line counts', () => {
    expect(overlaps({ startLine: 94, endLine: 110 }, [[97, 104]])).toBe(true);
    expect(overlaps({ startLine: 73, endLine: 75 }, [[97, 104]])).toBe(false);
  });

  it('the question is the title plus the report without its template', () => {
    const q = questionOf({
      title: '[bug]: HAR charset',
      body: '### Platform\r\nWeb App\r\n### Bug Description\r\npostData.mimeType falls back to text/plain',
    });
    expect(q).toContain('[bug]: HAR charset');
    expect(q).toContain('postData.mimeType');
    expect(q).not.toContain('Web App');
  });
});
