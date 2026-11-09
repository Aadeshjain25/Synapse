/**
 * What kind of question a visitor asked, so it goes to the tool that answers
 * it best instead of always "find the code":
 * - flow: "how does login work?", "what happens when a request comes in?"
 * - tests: "what tests cover sessions?"
 * - cleanup: "is there dead code?", "any duplicates?"
 * - history: "what changed recently?", "who wrote the router?"
 * - overview: "what is this repo about?", "give me its architecture"
 * - change: everything else ("where is X?", "where would I add Y?")
 */
export type QuestionKind =
  'flow' | 'tests' | 'cleanup' | 'history' | 'overview' | 'change';

const CLEANUP =
  /\b(dead code|unused (code|functions?|exports?|files?)|duplicate[sd]?|duplication|code smells?|clean ?up|tech(nical)? debt|calls? in (a )?loops?|n\+1)\b/i;
const TESTS =
  /\b(what|which|where|are there|is there|any)\b.*\b(tests?|specs?|test files?|test coverage|covered by tests)\b|\b(tests?|specs?) (for|of|that cover|covering)\b/i;
const HISTORY =
  /\b(recent(ly)?|latest|last) (changes?|commits?|prs?|pull requests?|updates?)\b|\b(changed|modified|updated) (most )?(recently|lately|last)\b|\bwho (wrote|changed|worked on|owns|knows)\b|\b(git )?history of\b|\bwhen was .* (added|changed|written)\b/i;
const FLOW =
  /\b(flow|lifecycle|life cycle|pipeline|step[- ]by[- ]step|sequence|walk me through (the |a |how )?(?!(the |this )?(repo|repository|codebase|project)\b)\w+|what happens (when|after|before|if)|how does (an? |the )?\w+( \w+)? (get |gets )?(handled|processed|routed|dispatched|flow)|trace (the |a )?\w+|end[- ]to[- ]end)\b/i;
const OVERVIEW_EXTRA =
  /\b(what is|what's|tell me about|describe|explain) (this|the) (repo|repository|codebase|project|app|library)\b|\b(repo|repository|codebase|project) (about|purpose|overview)\b|\bwhere (do|should) i start\b|\bhow is (this|the) (repo|repository|codebase|project|code) (laid out|structured|organi[sz]ed)\b/i;

export function questionKind(
  q: string,
  isOverview: (q: string) => boolean,
): QuestionKind {
  if (CLEANUP.test(q)) return 'cleanup';
  if (TESTS.test(q)) return 'tests';
  if (HISTORY.test(q)) return 'history';
  if (OVERVIEW_EXTRA.test(q)) return 'overview';
  if (FLOW.test(q)) return 'flow';
  if (isOverview(q)) return 'overview';
  return 'change';
}

/** The question without its "what tests…/what happens when…" frame. */
export function subjectOf(q: string): string {
  return q
    .replace(
      /\b(what|which|where|are there|is there|any)\b.*?\b(tests?|specs?|test files?)\b( (for|of|that cover|covering|cover))?/i,
      '',
    )
    .replace(
      /\b(explain|describe|show me|walk me through|trace|what happens (when|after|before|if)|how does|how do|step[- ]by[- ]step|the|a|an)\b/gi,
      ' ',
    )
    .replace(
      /\b(flow|lifecycle|life cycle|pipeline|work|works|handled|processed)\b/gi,
      ' ',
    )
    .replace(/[?.!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * AI step lists often come back as one paragraph ("1. a 2. b"). Put each
 * numbered step on its own line so the page shows a real list.
 */
export function stepsOnLines(text: string): string {
  return text.replace(/\s+(?=\d{1,2}\.\s)/g, '\n').trim();
}
