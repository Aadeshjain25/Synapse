/**
 * The accuracy benchmark behind /benchmarks: the CI run of 31 October 2026
 * (apps/api/test/accuracy). Each question's right answer was found by reading
 * the code at a pinned commit. Update together with golden.json.
 */
export interface BenchQuestion {
  q: string;
  /** Code graph alone: right file first. */
  engine: boolean;
  /** Right file in the code graph's top 3. */
  top3: boolean;
  /** After the AI check: right file first ("unsure" counts as a miss). */
  ai: boolean | "unsure";
}

export interface BenchRepo {
  repo: string;
  /** Pinned commit or release. */
  at: string;
  note?: string;
  questions: BenchQuestion[];
}

const q = (
  question: string,
  engine: boolean,
  top3: boolean,
  ai: boolean | "unsure",
): BenchQuestion => ({ q: question, engine, top3, ai });

export const BENCH_DATE = "31 October 2026";

export const BENCH_REPOS: BenchRepo[] = [
  {
    repo: "pallets/flask",
    at: "3.1.3",
    questions: [
      q("Where are sessions stored in cookies?", true, true, true),
      q(
        "Where is config loaded from files and environment variables?",
        true,
        true,
        true,
      ),
      q("Where are blueprints registered?", true, true, true),
      q("Where is the flask command line?", true, true, true),
      q("Where are templates rendered?", true, true, true),
      q("Where is the request context pushed?", false, true, true),
      q("Where does the route decorator add URL rules?", true, true, true),
      q("Where are JSON responses serialized?", true, true, true),
      q("Where are class-based views?", true, true, true),
      q("Where is the test client?", true, true, false),
      q(
        "Where are exceptions turned into error responses?",
        true,
        true,
        "unsure",
      ),
      q("Where is url_for implemented?", true, true, true),
      q("Where are signals defined?", true, true, true),
    ],
  },
  {
    repo: "expressjs/express",
    at: "v5.3.0",
    questions: [
      q("Where is res.json implemented?", true, true, true),
      q("Where is the app created?", false, false, false),
      q("Where are views rendered?", true, true, true),
      q(
        "Where is the client IP read with trust proxy?",
        false,
        false,
        "unsure",
      ),
      q("Where does app.listen start the server?", true, true, true),
      q("Where are cookies set on the response?", true, true, "unsure"),
    ],
  },
  {
    repo: "fastify/fastify",
    at: "v5.12.7",
    questions: [
      q("Where are routes registered?", true, true, true),
      q("Where are lifecycle hooks like onRequest run?", false, true, true),
      q("Where is the request body parsed by content type?", false, true, true),
      q("Where is the 404 handler?", false, true, true),
      q("Where is the reply serialized and sent?", true, true, true),
      q("Where are request schemas validated?", false, true, true),
      q("Where are error responses built?", false, false, true),
      q("Where are decorators added?", true, true, true),
      q("Where does the server start listening?", true, true, true),
      q("Where is the logger created?", true, true, true),
      q("Where are request ids generated?", false, true, true),
      q("Where are HEAD routes added automatically?", true, true, true),
    ],
  },
  {
    repo: "honojs/hono",
    at: "5ca49b0",
    questions: [
      q("How are middleware handlers chained together?", false, true, true),
      q("Where is CORS handled?", true, true, true),
      q("Where are JWT tokens verified?", true, true, false),
      q("Where is the request body size limited?", true, true, true),
      q("Where are cookies parsed?", false, true, true),
      q("How does the regex router match routes?", false, false, false),
      q("Where is the 404 not found response created?", true, true, true),
      q("Where are thrown errors turned into responses?", true, true, true),
      q("Where is CSRF protection?", true, true, true),
      q("Where are server-sent events streamed?", true, true, true),
      q("Where is basic auth checked?", true, true, true),
      q("Where are static files served?", true, true, true),
      q("Where are responses compressed?", true, true, true),
      q("Where is the typed RPC client?", true, true, false),
      q("Where are query parameters parsed?", false, true, true),
      q("Where is a request timeout enforced?", true, true, true),
    ],
  },
  {
    repo: "Aadeshjain25/hotel-rate-comparator",
    at: "4868c97",
    note: "our own",
    questions: [
      q("Where is routing handled?", true, true, true),
      q("Where would I add rate limiting?", true, true, true),
      q("Where is the hotel search API endpoint?", true, true, true),
      q("Where are environment variables read?", true, true, true),
      q("How is a hotel search cancelled?", true, true, true),
      q("Where are supplier results merged?", true, true, true),
      q("Where is the Temporal worker started?", true, true, true),
    ],
  },
  {
    repo: "Aadeshjain25/Synapse",
    at: "this repository",
    note: "our own",
    questions: [
      q("Where is rate limiting configured?", false, true, false),
      q("Where are Razorpay payment signatures verified?", true, true, true),
      q("Where are GitHub webhook signatures verified?", false, true, true),
      q("Where is refresh token reuse detected?", false, true, true),
      q("Where does the PR bot post its comment?", true, true, true),
      q("Where is dead code detected?", false, false, false),
      q("Where are emails sent?", true, true, true),
      q("Where is the landing page hero?", false, true, true),
    ],
  },
];

export function benchTotals(repos = BENCH_REPOS) {
  const all = repos.flatMap((r) => r.questions);
  const pct = (n: number) => Math.round((100 * n) / all.length);
  return {
    questions: all.length,
    engine: pct(all.filter((x) => x.engine).length),
    top3: pct(all.filter((x) => x.top3).length),
    ai: pct(all.filter((x) => x.ai === true).length),
  };
}

/** Claude Code with and without a Synapse brief (20 October 2026). */
export const TOKEN_RUNS = [
  {
    repo: "location-inventory-reservation",
    note: "public, 27 files, never tuned on",
    tasks: 7,
    tokens: "3.44M → 1.46M",
    tokensPct: -58,
    cost: "$1.04 → $0.54",
    costPct: -48,
  },
  {
    repo: "Synapse",
    note: "our own, 410 files",
    tasks: 7,
    tokens: "3.20M → 2.29M",
    tokensPct: -28,
    cost: "$1.07 → $0.80",
    costPct: -25,
  },
];
