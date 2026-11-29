import { createHash } from 'node:crypto';
import ts from 'typescript';

export interface Fingerprint {
  /** SHA-256 of the normalised token stream: equal hash = same logic. */
  hash: string;
  /**
   * SHA-256 of the same stream with names and literal values kept: equal =
   * the same code, not merely the same shape (`lastActiveOn` vs
   * `lastLoggedOn` differ here). Locals (parameters and variables declared
   * in the function) are numbered in order of appearance, so a copy with
   * renamed variables still matches; the function's own name is erased.
   */
  exactHash: string;
  tokenCount: number;
  /** 32-bit hashes of every 5-token window, for near-duplicate search. */
  shingles: number[];
}

const SHINGLE = 5;

/**
 * Normalises a function body into a stream of syntax kinds. Local names and
 * literal values are erased (so renamed copies still match) but property and
 * callee names are kept (so `sendEmail()` and `deleteUser()` don't match just
 * because their shape is the same).
 */
export function fingerprint(body: ts.Node, selfName?: string): Fingerprint {
  const tokens: string[] = [];
  const exact: string[] = [];
  const locals = localNames(body);
  const numbered = new Map<string, string>();
  const keep = (text: string) => {
    if (text === selfName) return 'self';
    if (!locals.has(text)) return text;
    let n = numbered.get(text);
    if (!n) numbered.set(text, (n = `v${numbered.size}`));
    return n;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      const parent = node.parent;
      if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
        tokens.push(`.${node.text}`);
        exact.push(`.${node.text}`);
      } else if (
        (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
        parent.expression === node
      ) {
        tokens.push(`call:${node.text}`);
        exact.push(`call:${keep(node.text)}`);
      } else {
        tokens.push('id');
        exact.push(`id:${keep(node.text)}`);
      }
      return;
    }
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
      tokens.push('lit');
      exact.push(`lit:${node.text}`);
      return;
    }
    tokens.push(String(node.kind));
    exact.push(String(node.kind));
    ts.forEachChild(node, visit);
  };
  visit(body);
  return fingerprintTokens(tokens, exact);
}

/** Parameters of the enclosing function and names declared inside `body`. */
function localNames(body: ts.Node): Set<string> {
  const names = new Set<string>();
  const bind = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) names.add(name.text);
    else
      for (const el of name.elements)
        if (!ts.isOmittedExpression(el)) bind(el.name);
  };
  const fn = body.parent;
  if (fn && ts.isFunctionLike(fn)) for (const p of fn.parameters) bind(p.name);
  const walk = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) || ts.isParameter(n)) bind(n.name);
    else if (
      (ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) &&
      n.name
    )
      names.add(n.name.text);
    else if (ts.isCatchClause(n) && n.variableDeclaration)
      bind(n.variableDeclaration.name);
    ts.forEachChild(n, walk);
  };
  walk(body);
  return names;
}

/**
 * Hash and shingles of an already-normalised token stream (any language).
 * `exact`: the same stream with names and values kept (defaults to `tokens`).
 */
export function fingerprintTokens(
  tokens: string[],
  exact: string[] = tokens,
): Fingerprint {
  const shingles = new Set<number>();
  for (let i = 0; i + SHINGLE <= tokens.length; i++) {
    shingles.add(fnv1a(tokens.slice(i, i + SHINGLE).join(' ')));
  }
  return {
    hash: createHash('sha256').update(tokens.join(' ')).digest('hex'),
    exactHash: createHash('sha256').update(exact.join(' ')).digest('hex'),
    tokenCount: tokens.length,
    shingles: [...shingles],
  };
}

/** 32-bit FNV-1a: tiny, fast, good enough for shingling. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
