import type { FileReviewInput } from './context';
import type { ReviewFinding } from './types';

/** What a removed guard line looks like, and how to name it. */
const GUARDS: { kind: string; re: RegExp }[] = [
  {
    kind: 'permission check',
    re: /\b(can|cannot|canAccess|authori[sz]e\w*|isAuthori[sz]ed|hasPermission\w*|hasRole|hasAnyRole|isAdmin|is_admin|is_staff|is_superuser|check_?permissions?|has_perm\w*|ensure_\w+|guardian\.\w+|policy\.\w+|abilit(y|ies)\.\w+|checkAccess|verifyAccess|assertCan\w*|@PreAuthorize|@Secured|@RolesAllowed|before_action|requirePermission\w*|require_permission\w*)\b/,
  },
  {
    kind: 'require/assert check',
    re: /\b(require[A-Z]\w*|require_\w+|assert[A-Z]\w*|assert_\w+|invariant|precondition|Preconditions\.check\w+|Objects\.requireNonNull|checkArgument|checkState|ensure[A-Z]\w*)\s*\(/,
  },
  {
    kind: 'validation',
    re: /\b(validate\w*|isValid\w*|is_valid|sanitiz\w*|schema\.(parse|validate)|\.safeParse|zod|z\.object|clean_\w+|validates?\b)/,
  },
  {
    kind: 'rate limit',
    re: /\b(rate_?limit\w*|RateLimit\w*|throttl\w*|Throttle\w*|limiter|checkRateLimit\w*)/i,
  },
  {
    kind: 'protected route',
    re: /\b(protectedProcedure|authedProcedure|adminProcedure|requireAuth|withAuth|isAuthenticated|authenticate[A-Z]?\w*|login_required|LoginRequired|@login_required|authMiddleware|ensureAuth\w*|current_user)\b/,
  },
];

/** `if (!x) return/throw` style early refusal. */
const EARLY_REFUSAL =
  /^\s*(if\s*\(?.*\)?\s*\{?\s*(return|throw|raise|abort|halt)|return\s+(false|null|nil|None|res\.status\(4\d\d\)|err)\b|raise\s+\w*(Error|Exception|Denied|Forbidden)|throw\s+new\s+\w*(Error|Exception|Forbidden|Unauthorized)|(if|unless)\s+.*\b(raise|return)\b|abort\(4\d\d|http\.Error|c\.AbortWith|return\s+.*(Forbidden|Unauthorized|BadRequest|ErrPermission|StatusForbidden))/;

const norm = (s: string) => s.replace(/\s+/g, '').replace(/;$/, '');

/**
 * Compares the old and new version of each changed function and flags a
 * guard that was removed and not re-added anywhere in the new function:
 * a permission check, require/assert, validation, rate limit, early refusal,
 * or a route moved from protected to public. Deterministic, no model call.
 */
export function droppedGuards(
  input: FileReviewInput,
  max = 3,
): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const addedNorm = new Set(input.diff.added.map((a) => norm(a.text)));
  const newFile = input.newText ?? '';

  // protectedProcedure → publicProcedure (tRPC) and similar swaps.
  for (const r of input.diff.removed) {
    const m = /\b(protectedProcedure|authedProcedure|adminProcedure)\b/.exec(
      r.text,
    );
    if (!m) continue;
    const swapped = input.diff.added.find(
      (a) =>
        /\bpublicProcedure\b/.test(a.text) &&
        !new RegExp(`\\b${m[1]}\\b`).test(a.text),
    );
    if (swapped)
      findings.push({
        file: input.path,
        line: swapped.line,
        quote: swapped.text.trim(),
        issue: `Route changed from ${m[1]} to publicProcedure: it no longer requires a signed-in user, so anyone can call it. Was \`${r.text.trim()}\`.`,
        severity: 'high',
        origin: 'dropped-guard',
        category: 'security',
      });
  }

  for (const f of input.functions) {
    if (!f.oldSpan || !f.newSpan) continue;
    const newBodyNorm = norm(
      input.newLines.slice(f.newSpan.start - 1, f.newSpan.end).join('\n'),
    );
    const removedHere = input.diff.removed.filter(
      (r) => r.line >= f.oldSpan!.start && r.line <= f.oldSpan!.end,
    );
    for (const r of removedHere) {
      const text = r.text.trim();
      if (!text || /^(\/\/|#|\*|\/\*)/.test(text)) continue;
      if (addedNorm.has(norm(r.text)) || newBodyNorm.includes(norm(r.text)))
        continue; // moved, not removed
      let kind = GUARDS.find((g) => g.re.test(text))?.kind ?? null;
      if (!kind && EARLY_REFUSAL.test(text)) kind = 'early refusal';
      if (!kind) continue;
      // The guard's call still appears in the new function (maybe reworded): not dropped.
      const call = [...text.matchAll(/([A-Za-z_][\w.]*)\s*\(/g)]
        .map((m) => m[1])
        .find(
          (c) =>
            !/^(if|unless|elif|while|for|return|raise|throw|new|not|and|or)$/.test(
              c,
            ),
        );
      if (call && call.length >= 3 && newBodyNorm.includes(`${call}(`))
        continue;
      // Moved to a decorator/annotation or another part of the file.
      if (
        call &&
        call.length > 5 &&
        newFile.includes(`${call}(`) &&
        kind !== 'early refusal'
      )
        continue;
      // Anchor on the first added line in the new function, else its header.
      const anchor = input.diff.added.find(
        (a) => a.line >= f.newSpan!.start && a.line <= f.newSpan!.end,
      );
      const line = anchor?.line ?? f.newSpan.start;
      findings.push({
        file: input.path,
        line,
        quote: (input.newLines[line - 1] ?? '').trim(),
        issue: `${f.qualifiedName} no longer has the ${kind} \`${text.slice(0, 160)}\` (removed in this PR, not re-added). Requests that the old code refused now get through.`,
        severity:
          kind === 'permission check' || kind === 'protected route'
            ? 'high'
            : 'medium',
        origin: 'dropped-guard',
        category: kind === 'validation' ? 'logic' : 'security',
      });
      break; // one per function
    }
    if (findings.length >= max) break;
  }
  return findings.slice(0, max);
}
