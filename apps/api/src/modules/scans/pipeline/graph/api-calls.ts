import ts from 'typescript';

export interface ApiCallHit {
  kind: 'loop' | 'repeat';
  /** e.g. "fetch", "axios.get", "prisma.user.findUnique" */
  callee: string;
  line: number;
  /** For "repeat": how many identical calls. */
  count?: number;
}

const HTTP_ROOTS = new Set([
  'fetch',
  '$fetch',
  'axios',
  'got',
  'ky',
  'superagent',
  'http',
  'https',
]);
const HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'request',
]);
const DB_ROOTS = new Set([
  'prisma',
  'db',
  'tx',
  'knex',
  'supabase',
  'mongoose',
]);
const DB_METHODS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'findOne',
  'findById',
  'create',
  'update',
  'upsert',
  'delete',
  'count',
  'aggregate',
  'query',
  'execute',
  '$queryRaw',
  '$executeRaw',
  'select',
  'insert',
]);
const ITERATING_METHODS = new Set([
  'forEach',
  'map',
  'flatMap',
  'filter',
  'reduce',
  'some',
  'every',
  'find',
]);

/** "this.prisma.user.findUnique" → ["this", "prisma", "user", "findUnique"] */
function chain(expr: ts.Expression): string[] | null {
  if (ts.isIdentifier(expr)) return [expr.text];
  if (expr.kind === ts.SyntaxKind.ThisKeyword) return ['this'];
  if (ts.isPropertyAccessExpression(expr)) {
    const left = chain(expr.expression);
    return left ? [...left, expr.name.text] : null;
  }
  return null;
}

/** A network or database call, or null. */
export function classifyCall(call: ts.CallExpression): string | null {
  const parts = chain(call.expression);
  if (!parts) return null;
  const names = parts[0] === 'this' ? parts.slice(1) : parts;
  if (!names.length) return null;
  const [root] = names;
  const last = names[names.length - 1];
  if (
    names.length === 1 &&
    HTTP_ROOTS.has(root) &&
    root !== 'http' &&
    root !== 'https'
  ) {
    return root;
  }
  if (HTTP_ROOTS.has(root) && HTTP_METHODS.has(last)) return names.join('.');
  if (
    names.length >= 2 &&
    (root === 'http' || root === 'httpClient' || root === 'api') &&
    HTTP_METHODS.has(last)
  ) {
    return names.join('.');
  }
  if (DB_ROOTS.has(root) && DB_METHODS.has(last)) return names.join('.');
  return null;
}

/**
 * Static checks for wasteful API/database calls inside one function body:
 *  - a call inside a loop or an iterating callback (N+1: one call per item);
 *  - the same call with the same arguments made more than once.
 * Heuristic by design; reported with MEDIUM/LOW confidence.
 */
export function findApiCalls(body: ts.Node, sf: ts.SourceFile): ApiCallHit[] {
  const hits: ApiCallHit[] = [];
  const seen = new Map<
    string,
    { count: number; line: number; callee: string }
  >();
  const line = (node: ts.Node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const visit = (node: ts.Node, inLoop: boolean): void => {
    // Nested function declarations are analysed on their own.
    if (
      node !== body &&
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node))
    )
      return;

    let loop = inLoop;
    if (
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      loop = true;
    }

    if (ts.isCallExpression(node)) {
      const callee = classifyCall(node);
      if (callee) {
        if (inLoop) hits.push({ kind: 'loop', callee, line: line(node) });
        const key = `${callee}(${node.arguments.map((a) => a.getText(sf)).join(',')})`;
        const entry = seen.get(key);
        if (entry) entry.count++;
        else seen.set(key, { count: 1, line: line(node), callee });
      }
      // items.map(item => fetch(...)): the callback runs once per item.
      const target = node.expression;
      if (
        ts.isPropertyAccessExpression(target) &&
        ITERATING_METHODS.has(target.name.text)
      ) {
        visit(target, loop);
        for (const arg of node.arguments) {
          visit(
            arg,
            loop || ts.isArrowFunction(arg) || ts.isFunctionExpression(arg),
          );
        }
        return;
      }
    }
    ts.forEachChild(node, (child) => visit(child, loop));
  };
  visit(body, false);

  for (const entry of seen.values()) {
    if (entry.count > 1) {
      hits.push({
        kind: 'repeat',
        callee: entry.callee,
        line: entry.line,
        count: entry.count,
      });
    }
  }
  return hits;
}
