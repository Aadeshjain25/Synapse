import {
  focusLines,
  isBugReport,
  namedFunctions,
  preferDefinitions,
  reportText,
  reportWords,
  type CheckResult,
  type Definition,
} from './answer-check';

/**
 * hoppscotch #6797 (HAR import treats JSON with a charset as text/plain):
 * Ask named convertPostDataToHoppBody but showed the line that calls it.
 */
describe('showing the function an answer names', () => {
  const HAR =
    'packages/hoppscotch-common/src/helpers/import-export/import/har.ts';
  // har.ts as it was: the call at L73–75, the function at L94–174.
  const har: string[] = Array.from({ length: 180 }, () => '    // …');
  const put = (line: number, text: string) => (har[line - 1] = text);
  put(73, '    const body = entry.request.postData');
  put(74, '      ? convertPostDataToHoppBody(entry.request.postData)');
  put(75, '      : { body: null, contentType: null }');
  put(94, 'const convertPostDataToHoppBody = (');
  put(95, '  postData: z.infer<typeof postDataSchema>');
  put(96, '): HoppRESTReqBody => {');
  put(97, '  let contentType: ValidContentTypes = "text/plain"');
  put(99, '  if (isValidContentType(postData.mimeType)) {');
  put(100, '    contentType = postData.mimeType');
  put(
    101,
    '  } else if (postData.mimeType.startsWith("multipart/form-data")) {',
  );
  put(102, '    // some har files: multipart/form-data; boundary=----WebKit');
  put(103, '    contentType = "multipart/form-data"');
  put(104, '  }');
  for (let n = 130; n < 170; n++)
    put(n, `    contentType === "application/x-www-form-urlencoded" // ${n}`);
  put(174, '}');

  const def: Definition = {
    name: 'convertPostDataToHoppBody',
    qualifiedName: 'convertPostDataToHoppBody',
    path: HAR,
    startLine: 94,
    endLine: 174,
  };
  const report = [
    '[bug]: HAR import treats JSON/urlencoded bodies with charset as text/plain',
    '### Is there an existing issue for this?',
    '- [x] I have searched existing issues',
    '### Platform',
    'Web App',
    '### Browser',
    'Chrome',
    '### Bug Description',
    'When importing a HAR file whose `postData.mimeType` includes MIME parameters',
    '(e.g. `application/json; charset=utf-8`), Hoppscotch falls back to `text/plain`.',
    'Multipart already special-cases `; boundary=…`, but JSON does not.',
  ].join('\r\n');
  const answer: CheckResult = {
    notSure: false,
    summary:
      'HAR bodies are converted in `convertPostDataToHoppBody`, which only accepts exact content types.',
    picks: [
      {
        path: HAR,
        symbol: 'harToHoppRequest',
        startLine: 73,
        endLine: 75,
        why: 'Calls convertPostDataToHoppBody for the request body.',
      },
    ],
  };

  it('reads the function names an answer mentions', () => {
    expect(namedFunctions(answer.summary)).toEqual([
      'convertPostDataToHoppBody',
    ]);
    expect(
      namedFunctions('Use `AuthService.refresh()` then call save_token(x).'),
    ).toEqual(['AuthService.refresh', 'save_token']);
    // Keywords and plain words are not names.
    expect(namedFunctions('if (x) return the value for this')).toEqual([]);
  });

  it('tells a bug report from a "where would I add" question', () => {
    expect(isBugReport(report)).toBe(true);
    expect(isBugReport('JSON body is lost after import')).toBe(true);
    expect(isBugReport('Where would I add rate limiting?')).toBe(false);
  });

  it("keeps the report's own words, not its template", () => {
    expect(reportText(report)).not.toMatch(/Platform|Chrome|searched/);
    const words = reportWords(report);
    expect(words).toEqual(
      expect.arrayContaining([
        'mimetype',
        'text/plain',
        'charset',
        'multipart',
      ]),
    );
    expect(words).not.toEqual(expect.arrayContaining(['chrome', 'platform']));
  });

  it('shows the definition instead of the call site, focused on the report', () => {
    const shown = preferDefinitions(
      report,
      answer,
      [def],
      new Map([[HAR, har]]),
    );
    expect(shown.picks).toHaveLength(1);
    const [pick] = shown.picks;
    expect(pick).toMatchObject({
      path: HAR,
      symbol: 'convertPostDataToHoppBody',
      why: 'Calls convertPostDataToHoppBody for the request body.',
    });
    // The lines with the bug (text/plain default, mimeType checks)…
    expect(pick.startLine).toBeLessThanOrEqual(97);
    expect(pick.endLine).toBeGreaterThanOrEqual(103);
    // …from its signature, not the whole 81 lines of it.
    expect(pick.startLine).toBe(94);
    expect(pick.endLine - pick.startLine + 1).toBeLessThanOrEqual(30);
  });

  it('for a non-report question, shows the start of the definition', () => {
    const shown = preferDefinitions(
      'Where are HAR request bodies converted?',
      answer,
      [def],
      new Map([[HAR, har]]),
    );
    expect(shown.picks[0]).toMatchObject({ startLine: 94, endLine: 123 });
  });

  it('a definition in another file goes first; the original pick stays', () => {
    const other: Definition = {
      ...def,
      path: 'src/body.ts',
      startLine: 10,
      endLine: 20,
    };
    const shown = preferDefinitions(
      'Where are HAR request bodies converted?',
      { ...answer, picks: [{ ...answer.picks[0], path: 'src/import.ts' }] },
      [other],
      new Map([['src/body.ts', har]]),
    );
    expect(shown.picks.map((p) => p.path)).toEqual([
      'src/body.ts',
      'src/import.ts',
    ]);
    expect(shown.picks[0]).toMatchObject({
      startLine: 10,
      endLine: 20,
      why: 'Defines convertPostDataToHoppBody.',
    });
  });

  it('changes nothing without a definition, or when the model is not sure', () => {
    expect(preferDefinitions(report, answer, [], new Map())).toBe(answer);
    const unsure = { notSure: true, summary: '', picks: [] };
    expect(preferDefinitions(report, unsure, [def], new Map())).toBe(unsure);
  });

  it('focusLines: words matching deep inside move the window there', () => {
    const range = focusLines(har, def, ['application/x-www-form-urlencoded']);
    expect(range.startLine).toBeGreaterThanOrEqual(129);
    // A 30-line window, plus a line of context on each side.
    expect(range.endLine - range.startLine + 1).toBeLessThanOrEqual(32);
  });

  it('focusLines: a short function is shown whole; no match shows its head', () => {
    expect(focusLines(har, { startLine: 94, endLine: 110 }, ['zzz'])).toEqual({
      startLine: 94,
      endLine: 110,
    });
    expect(focusLines(har, def, ['nothingmatches'])).toEqual({
      startLine: 94,
      endLine: 123,
    });
  });
});
