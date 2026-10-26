import { createHash } from 'node:crypto';
import ts from 'typescript';

export interface Fingerprint {
  /** SHA-256 of the normalised token stream: equal hash = same logic. */
  hash: string;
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
export function fingerprint(body: ts.Node): Fingerprint {
  const tokens: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      const parent = node.parent;
      if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
        tokens.push(`.${node.text}`);
      } else if (
        (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
        parent.expression === node
      ) {
        tokens.push(`call:${node.text}`);
      } else {
        tokens.push('id');
      }
      return;
    }
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
      tokens.push('lit');
      return;
    }
    tokens.push(String(node.kind));
    ts.forEachChild(node, visit);
  };
  visit(body);
  return fingerprintTokens(tokens);
}

/** Hash and shingles of an already-normalised token stream (any language). */
export function fingerprintTokens(tokens: string[]): Fingerprint {
  const shingles = new Set<number>();
  for (let i = 0; i + SHINGLE <= tokens.length; i++) {
    shingles.add(fnv1a(tokens.slice(i, i + SHINGLE).join(' ')));
  }
  return {
    hash: createHash('sha256').update(tokens.join(' ')).digest('hex'),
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
