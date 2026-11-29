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

/** `prisma.$transaction(...)` / `tx.$transaction(...)` */
function isTransaction(call: ts.CallExpression): boolean {
  const parts = chain(call.expression);
  return !!parts && parts[parts.length - 1] === '$transaction';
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

  // Names that change from one iteration to the next inside the enclosing
  // for/while loops. A call whose arguments use one of them depends on the
  // previous iteration (walking a chain: `node = await db.find(node.parentId)`,
  // or paging: `page++`), so it can't be batched.
  let carried = new Set<string>();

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
      const outer = carried;
      carried = new Set([...outer, ...carriedIn(node)]);
      ts.forEachChild(node, (child) => visit(child, loop));
      carried = outer;
      return;
    }

    // prisma.$transaction([...items.map((i) => prisma.x.upsert(...))]) sends
    // the queries as one batch, so the per-item callbacks aren't an N+1.
    if (ts.isCallExpression(node) && isTransaction(node)) {
      visit(node.expression, loop);
      for (const arg of node.arguments) visitBatch(arg, loop);
      return;
    }

    if (ts.isCallExpression(node)) {
      const callee = classifyCall(node);
      if (callee) {
        if (inLoop && !usesAny(node.arguments, carried))
          hits.push({ kind: 'loop', callee, line: line(node) });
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
  const visitBatch = (node: ts.Node, inLoop: boolean): void => {
    if (ts.isArrayLiteralExpression(node)) {
      for (const el of node.elements)
        visitBatch(ts.isSpreadElement(el) ? el.expression : el, inLoop);
      return;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ITERATING_METHODS.has(node.expression.name.text)
    ) {
      visit(node.expression, inLoop);
      for (const arg of node.arguments) visit(arg, inLoop);
      return;
    }
    visit(node, inLoop);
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

/**
 * Loop-carried names inside a loop: identifiers updated in it (`x = …`,
 * `x += …`, `x++`, `--x`, the for-loop incrementor included), plus names
 * declared in it from one of those (`const batch = await get(page)`), so a
 * query on `batch` counts as paging too.
 */
function carriedIn(loop: ts.Node): Set<string> {
  const names = new Set<string>();
  const decls: ts.VariableDeclaration[] = [];
  const walk = (n: ts.Node) => {
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      ts.isIdentifier(n.left)
    )
      names.add(n.left.text);
    if (
      (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
      (n.operator === ts.SyntaxKind.PlusPlusToken ||
        n.operator === ts.SyntaxKind.MinusMinusToken) &&
      ts.isIdentifier(n.operand)
    )
      names.add(n.operand.text);
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name))
      decls.push(n);
    ts.forEachChild(n, walk);
  };
  walk(loop);
  // Follow `const a = f(page); const b = g(a)` until nothing new is added.
  for (let grew = true; grew;) {
    grew = false;
    for (const d of decls) {
      const name = (d.name as ts.Identifier).text;
      if (!names.has(name) && usesAny([d.initializer!], names)) {
        names.add(name);
        grew = true;
      }
    }
  }
  return names;
}

/** Whether any of the expressions mentions one of the names. */
function usesAny(exprs: readonly ts.Node[], names: Set<string>): boolean {
  if (!names.size) return false;
  let found = false;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (ts.isIdentifier(n) && names.has(n.text)) found = true;
    else ts.forEachChild(n, walk);
  };
  exprs.forEach(walk);
  return found;
}
