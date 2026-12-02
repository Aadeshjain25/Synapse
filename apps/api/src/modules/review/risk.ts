import { languageOf } from '../scans/pipeline/languages';
import type { FileReviewInput } from './context';

export interface FileRisk {
  security: boolean;
  concurrency: boolean;
  /** Matched words, for logs. */
  why: string[];
}

const SECURITY_PATH =
  /(auth|login|logout|session|permission|policy|polic(y|ies)|acl|rbac|role|token|jwt|oauth|saml|oidc|credential|password|secret|crypto|sign(ature)?|payment|billing|stripe|checkout|invoice|sanitiz|csrf|cors|admin|guard|middleware|security|sql|query|repositor(y|ies)|dao|webhook)/i;
const SECURITY_CODE =
  /\b(authori[sz]e|authenticat|permission|isAdmin|hasRole|can\(|cannot\(|canAccess|require(Auth|Login|Permission|Role|User)|protectedProcedure|publicProcedure|jwt|bearer|token|password|hash(Password)?|bcrypt|argon|secret|apiKey|api_key|csrf|sanitiz|escape(Html)?|innerHTML|dangerouslySetInnerHTML|(?<![.\w])eval\(|(?<![.\w])exec\(|child_process|execSync|spawn\(|subprocess|os\.system|raw\s*\(|\$queryRaw|executeRaw|SELECT\s|INSERT\s|UPDATE\s|DELETE\s|WHERE\s|redirect|cookie|signature|encrypt|decrypt|stripe|payment|refund|charge|@PreAuthorize|@Secured|@RolesAllowed|before_action|current_user|guardian|ensure_|Permission(s)?Required|check_permission|has_perm)/i;

const CONCURRENCY_CODE =
  /\b(async|await|Promise\.(all|race|allSettled|any)|\.then\(|setTimeout|setInterval|mutex|Mutex|lock\(|Lock\b|RLock|unlock|synchronized|volatile|Atomic\w*|ConcurrentHashMap|ExecutorService|CompletableFuture|Future|Thread|goroutine|go\s+func|chan\s|<-\s*\w|sync\.(WaitGroup|Mutex|RWMutex|Once|Map)|WaitGroup|select\s*\{|worker|queue|Queue|job|semaphore|Semaphore|transaction|\$transaction|atomic|select_for_update|FOR UPDATE|retry|debounce|throttle|race|celery|delay\(|apply_async|Sidekiq|perform_async|Thread\.new|Concurrent::|redis\.(lock|set)|SETNX|cache\.(get|set|add)|threading|asyncio|EventEmitter)/;

/**
 * Which specialist passes a file needs: security-sensitive (auth,
 * permissions, tokens, payments, SQL) and/or async-heavy (promises, locks,
 * workers, queues). Looks at the path and at the changed functions' code,
 * not the whole file, so one import doesn't make every file "risky".
 */
export function routeRisk(input: FileReviewInput): FileRisk {
  const why: string[] = [];
  // Specialists read code: translations, markup, config and docs never need them.
  const lang = languageOf(input.path);
  if (!lang || lang === 'graphql' || lang === 'prisma')
    return { security: false, concurrency: false, why };
  const changedLines = [
    ...input.diff.added.map((a) => a.text),
    ...input.diff.removed.map((r) => r.text),
  ].join('\n');
  const changedCode = [
    ...input.diff.added.map((a) => a.text),
    ...input.diff.removed.map((r) => r.text),
    ...input.functions
      .slice(0, 6)
      .flatMap((f) =>
        f.newSpan
          ? input.newLines.slice(f.newSpan.start - 1, f.newSpan.end)
          : [],
      ),
  ].join('\n');
  const pathHit = SECURITY_PATH.exec(input.path);
  // The changed lines themselves must touch security code; a security-ish
  // path only lowers the bar to "the changed function does".
  const codeHit =
    SECURITY_CODE.exec(changedLines) ??
    (pathHit ? SECURITY_CODE.exec(changedCode) : null);
  if (pathHit) why.push(`path:${pathHit[0]}`);
  if (codeHit) why.push(`code:${codeHit[0]}`);
  const conc = [
    ...changedCode.matchAll(new RegExp(CONCURRENCY_CODE.source, 'g')),
  ];
  // One `await` is ordinary code; async-heavy means several signals.
  const distinct = new Set(conc.map((m) => m[0].replace(/\W.*$/, '')));
  const concurrency = conc.length >= 3 && distinct.size >= 2;
  if (concurrency) why.push(`async:${[...distinct].slice(0, 3).join(',')}`);
  return { security: !!codeHit, concurrency, why };
}
