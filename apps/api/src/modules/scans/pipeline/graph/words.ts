import ts from 'typescript';

/** Most words kept per symbol; enough for search, small enough to store. */
const MAX_CHARS = 400;
const WORD = /^[A-Za-z][A-Za-z0-9_]{2,40}$/;

/**
 * The words in a symbol's comments and string literals ("refund the
 * payment", 'payment.captured'): what the code is about when its names don't
 * say it. Plain text, deduplicated, in order; search tokenizes it later.
 */
export function textWords(
  sf: ts.SourceFile,
  start: number,
  end: number,
): string {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    sf.languageVariant,
    sf.text,
    undefined,
    start,
    Math.max(0, end - start),
  );
  const seen = new Set<string>();
  const out: string[] = [];
  let size = 0;
  const take = (text: string) => {
    for (const raw of text.split(/[^A-Za-z0-9_]+/)) {
      if (!WORD.test(raw)) continue;
      const word = raw.toLowerCase();
      if (seen.has(word)) continue;
      if (size + word.length + 1 > MAX_CHARS) return false;
      seen.add(word);
      out.push(word);
      size += word.length + 1;
    }
    return true;
  };
  for (
    let kind = scanner.scan();
    kind !== ts.SyntaxKind.EndOfFileToken && scanner.getTokenEnd() <= end;
    kind = scanner.scan()
  ) {
    let text: string | null = null;
    switch (kind) {
      case ts.SyntaxKind.SingleLineCommentTrivia:
      case ts.SyntaxKind.MultiLineCommentTrivia:
        text = scanner.getTokenText();
        break;
      case ts.SyntaxKind.StringLiteral:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      case ts.SyntaxKind.TemplateHead:
      case ts.SyntaxKind.TemplateMiddle:
      case ts.SyntaxKind.TemplateTail:
        text = scanner.getTokenValue();
        break;
    }
    if (text !== null && !take(text)) break;
  }
  // JSX copy ("Start free", "Terms of service") is what UI tasks quote, and
  // the scanner above doesn't see it: walk the JSX text in the range.
  if (sf.languageVariant === ts.LanguageVariant.JSX && size < MAX_CHARS) {
    const visit = (node: ts.Node): boolean => {
      if (node.end <= start || node.pos >= end) return true;
      if (ts.isJsxText(node) && !node.containsOnlyTriviaWhiteSpaces)
        return take(node.text);
      return !ts.forEachChild(node, (child) =>
        visit(child) ? undefined : true,
      );
    };
    visit(sf);
  }
  return out.join(' ');
}

/** The same words, from texts already pulled out of the code (any language). */
export function wordsOf(texts: Iterable<string>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  let size = 0;
  for (const text of texts) {
    for (const raw of text.split(/[^A-Za-z0-9_]+/)) {
      if (!WORD.test(raw)) continue;
      const word = raw.toLowerCase();
      if (seen.has(word)) continue;
      if (size + word.length + 1 > MAX_CHARS) return out.join(' ');
      seen.add(word);
      out.push(word);
      size += word.length + 1;
    }
  }
  return out.join(' ');
}
