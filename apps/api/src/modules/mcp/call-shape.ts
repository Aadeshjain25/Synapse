import ts from 'typescript';

/** How many arguments a function accepts: required minimum, maximum (Infinity with ...rest). */
export interface Arity {
  min: number;
  max: number;
}

const kindOf = (path: string) =>
  /\.(tsx|jsx)$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;

function parse(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    kindOf(path),
  );
}

/**
 * Arity of the function or method called `name` declared nearest to `line`
 * (1-based, within `tolerance` lines) in a TS/JS file, or null.
 */
export function arityAt(
  path: string,
  text: string,
  name: string,
  line: number,
  tolerance = 2,
): Arity | null {
  const sf = parse(path, text);
  let best: { distance: number; arity: Arity } | null = null;
  const visit = (node: ts.Node) => {
    const fn = functionNamed(node, name);
    if (fn) {
      const start =
        sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const distance = Math.abs(start - line);
      if (distance <= tolerance && (!best || distance < best.distance))
        best = { distance, arity: arity(fn.parameters) };
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return best ? (best as { arity: Arity }).arity : null;
}

/** Number of arguments passed by the call to `name` on `line`, or null (no call found, or a spread). */
export function argsAt(
  path: string,
  text: string,
  name: string,
  line: number,
): number | null {
  const sf = parse(path, text);
  let found: number | null = null;
  const visit = (node: ts.Node) => {
    if (found !== null) return;
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression;
      const calleeName = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : null;
      const at = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const args = node.arguments ?? ts.factory.createNodeArray();
      if (calleeName === name && at === line) {
        found = args.some(ts.isSpreadElement) ? -1 : args.length;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found === -1 ? null : found;
}

function functionNamed(
  node: ts.Node,
  name: string,
): ts.SignatureDeclarationBase | null {
  if (
    (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
    node.name &&
    (ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name)) &&
    node.name.text === name
  )
    return node;
  if (ts.isConstructorDeclaration(node) && name === 'constructor') return node;
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    node.name.text === name &&
    node.initializer &&
    (ts.isArrowFunction(node.initializer) ||
      ts.isFunctionExpression(node.initializer))
  )
    return node.initializer;
  return null;
}

function arity(params: ts.NodeArray<ts.ParameterDeclaration>): Arity {
  let min = 0;
  let max = 0;
  for (const p of params) {
    if (ts.isIdentifier(p.name) && p.name.text === 'this') continue;
    if (p.dotDotDotToken) return { min, max: Infinity };
    max++;
    if (!p.questionToken && !p.initializer) min = max;
  }
  return { min, max };
}

/** A caller that passes a number of arguments the new signature doesn't accept. */
export function arityProblem(
  before: Arity,
  after: Arity,
  passed: number,
): string | null {
  if (passed >= after.min && passed <= after.max) return null;
  // Already wrong before this change: not this change's mistake.
  if (passed < before.min || passed > before.max) return null;
  const range =
    after.max === Infinity
      ? `at least ${after.min}`
      : after.min === after.max
        ? `${after.min}`
        : `${after.min}–${after.max}`;
  return `passes ${passed} argument${passed === 1 ? '' : 's'}, now takes ${range}`;
}
