/**
 * Short, honest guides for the questions people search for. Each is plain
 * data so the index, the page and the sitemap stay in step.
 */
export interface Guide {
  slug: string;
  title: string;
  description: string;
  updated: string;
  intro: string;
  sections: { title: string; paragraphs: string[]; bullets?: string[] }[];
}

const BENCHMARK =
  "In our benchmark (Claude Code with Sonnet, 7 real tasks on a repository Synapse had never seen, 2 runs each), Synapse cut tokens by 58% and cost by 48%, and every edit still compiled. Planning tasks saved the most. Results vary by repository and task.";

export const GUIDES: Guide[] = [
  {
    slug: "reduce-claude-code-token-usage",
    title: "How to reduce Claude Code token usage",
    description:
      "Why Claude Code burns tokens on large repositories, six habits that cut usage, and how codebase memory over MCP removes the exploring step.",
    updated: "27 October 2026",
    intro:
      "Most of the tokens Claude Code spends on a task go to finding the right code, not changing it. Here is where they go and what actually helps.",
    sections: [
      {
        title: "Where the tokens go",
        paragraphs: [
          "Before an agent edits anything it has to learn your codebase: list folders, search for names, open files, then open the files those import. On a large repository that exploration can be most of the task. Every file it reads stays in the conversation and is sent again with each later step, so an early wrong turn is paid for many times.",
        ],
      },
      {
        title: "Six habits that help today",
        paragraphs: ["These work with or without any tool:"],
        bullets: [
          "Name the files: “fix the refresh check in auth/session.service.ts” beats “fix login”.",
          "Start fresh between tasks (/clear), so old context isn't re-sent.",
          "Ask for a plan first, then the edit: a plan is cheap, a wrong edit and its fix are not.",
          "Keep CLAUDE.md short: it is loaded on every turn.",
          "Say which tests to run instead of letting it run the whole suite.",
          "Split big tasks: one change per conversation.",
        ],
      },
      {
        title: "Give the agent memory of the codebase",
        paragraphs: [
          "Synapse keeps a map of your repository (files, functions, who calls what, which tests cover what) and the history behind it (pull requests, reviews, commits). Over MCP, Claude Code gets a short brief before it starts: the files and line ranges to change, the callers, the pattern to follow and the tests to run. The exploring step mostly disappears.",
          BENCHMARK,
        ],
      },
    ],
  },
  {
    slug: "claude-code-usage-limit",
    title: "Why your Claude Code usage limit runs out (and what helps)",
    description:
      "Claude Code limits are shared across a time window, and big repositories eat them fast. What uses them up and how to make them last.",
    updated: "27 October 2026",
    intro:
      "Hitting the usage limit by lunch usually isn't about how much you code. It's about how much the agent reads to get started.",
    sections: [
      {
        title: "What uses the limit",
        paragraphs: [
          "Usage is measured in tokens: everything the model reads and writes. In a coding session the reading dominates: file contents, search results, test output and the conversation so far, re-sent at every step. Long sessions on big repositories grow fast, and so does the cost of each new message.",
        ],
      },
      {
        title: "What makes it last",
        paragraphs: [
          "Shorter conversations, precise instructions and fewer files read per task. The habits in our guide on reducing token usage apply directly. The biggest single lever is skipping exploration: if the agent already knows which files matter, it doesn't need to read the rest.",
          BENCHMARK,
        ],
      },
      {
        title: "How Synapse fits in",
        paragraphs: [
          "Synapse connects to Claude Code, Cursor and Claude over MCP and hands the agent the exact files, lines and tests for the task before it starts. Setup takes about two minutes with GitHub, and there is a free plan.",
        ],
      },
    ],
  },
  {
    slug: "codebase-memory-for-ai-coding-agents",
    title: "What is codebase memory for AI coding agents?",
    description:
      "AI coding agents forget your codebase between sessions. Codebase memory gives them the structure and the history: what calls what, and why code is the way it is.",
    updated: "27 October 2026",
    intro:
      "An AI agent starts every session knowing nothing about your repository. Codebase memory is what it would know if it had worked there for a year.",
    sections: [
      {
        title: "Two kinds of memory",
        paragraphs: [
          "Structure: which files exist, which functions call which, what imports what, which tests cover which code. This is what lets an agent find the right place to change without searching.",
          "History: why code is the way it is. The pull request that added a strange retry, the review comment that asked for it, the revert that followed. This is what stops an agent from “cleaning up” code that keeps production running.",
        ],
      },
      {
        title: "Why it matters for agents",
        paragraphs: [
          "Without memory, every task starts with exploration, which costs tokens and time, and the agent still can't see intent that isn't written in the code. With memory, it starts from a brief: the files to touch, the decisions not to break, and the blast radius of a change.",
        ],
      },
      {
        title: "How Synapse does it",
        paragraphs: [
          "Synapse builds a code graph from your GitHub repository (TypeScript, JavaScript and Python) and links the why from pull requests, reviews and commits to the exact lines. AI tools reach it over MCP; a PR bot adds the same context to every pull request. It is read-only and never trains on your code.",
          BENCHMARK,
        ],
      },
    ],
  },
  {
    slug: "stop-ai-agents-breaking-code",
    title: "How to stop AI coding agents from breaking code they didn't see",
    description:
      "Claude Code and Cursor change a function and break its callers in other files. Why it happens, how to catch it before merge, and how to give the agent the blast radius up front.",
    updated: "7 November 2026",
    intro:
      "“Tiny change, one function.” Then checkout goes down. The change was fine; nobody, human or agent, knew the function had twelve callers.",
    sections: [
      {
        title: "Why agents break code they never opened",
        paragraphs: [
          "An agent edits what it has read. If it changes a function's signature or behaviour, every caller it didn't open is a guess. Type checks catch some of it in typed code, but not a changed meaning, a new side effect, or callers in Python and JavaScript. Tests catch the rest only where tests exist.",
        ],
      },
      {
        title: "Habits that catch it today",
        paragraphs: ["With or without any tool:"],
        bullets: [
          "Before changing a shared function, ask the agent to list every caller first, and to read them.",
          "Prefer adding a new parameter with a default over changing an existing one.",
          "Ask which tests cover the function, and run those before you push.",
          "Keep each change small enough that a reviewer can see every caller in the diff.",
          "Grep is fine for unique names; for common names (save, update, get) it misses and over-matches.",
        ],
      },
      {
        title: "Give the agent the blast radius up front",
        paragraphs: [
          "Synapse keeps a graph of who calls what in your repository. Before Claude Code or Cursor edits, it gets a brief over MCP: the exact lines to change, the callers that could break, which of them have no tests, and the pattern the team already uses. Before the agent says done, it can check the change for broken callers and duplicated code. On pull requests, the Synapse PR bot posts the same blast radius for reviewers.",
          BENCHMARK,
        ],
      },
    ],
  },
  {
    slug: "understand-a-new-codebase-fast",
    title: "How to understand a new codebase fast",
    description:
      "Joined a team or opened an unfamiliar GitHub repo? Where to start, how to trace a request through the code, and how to find what's unused, without reading every file.",
    updated: "7 November 2026",
    intro:
      "Nobody understands a repository by reading it top to bottom. You understand it by following a few real flows end to end.",
    sections: [
      {
        title: "Start from the entry points",
        paragraphs: [
          "Find where work comes in: HTTP routes, CLI commands, queue workers, the main function. Then pick the most important user action (sign in, checkout, a request) and follow it call by call until a response goes out. One traced flow teaches more than an hour of browsing folders.",
        ],
      },
      {
        title: "Questions worth asking early",
        paragraphs: ["These map most codebases quickly:"],
        bullets: [
          "Where is routing handled, and where is configuration loaded?",
          "How does a request get handled, step by step?",
          "Which tests cover the part you will change first?",
          "What changed recently, and why (the pull requests, not just the diffs)?",
          "What is unused, so you can ignore it?",
        ],
      },
      {
        title: "Ask the repository directly",
        paragraphs: [
          "Synapse maps any public GitHub repository into a code graph you can ask questions of, free and without signing up: paste the repository at asksynapse.in/github. Ask “how does a request get handled?” and it traces the real call path through the code, each step linked to the file and lines, with an AI summary written only from the traced code. It also answers where a feature lives, which tests cover it, and what looks unused.",
          "For private repositories, the same memory reaches Claude Code, Cursor and Claude over MCP, so your agent starts a task already knowing the codebase.",
        ],
      },
    ],
  },
  {
    slug: "cursor-codebase-context-mcp",
    title: "How to give Cursor context of your whole codebase (MCP)",
    description:
      "Cursor indexes your files, but not why the code is the way it is. How to add codebase memory to Cursor over MCP: setup, what it changes, and when it helps.",
    updated: "7 November 2026",
    intro:
      "Cursor can search your files. What it can't see is the structure between them and the history behind them. MCP is how you add both.",
    sections: [
      {
        title: "What Cursor already knows, and what it doesn't",
        paragraphs: [
          "Cursor's index finds code that looks like your question. It doesn't know which function calls which, which tests cover a change, or that a strange retry loop was added after an outage two months ago. Those gaps are where an agent edits the wrong place or undoes a decision made on purpose.",
        ],
      },
      {
        title: "Add Synapse to Cursor",
        paragraphs: [
          "Connect your GitHub repository at asksynapse.in, create a token in Settings → AI agents, then add Synapse to .cursor/mcp.json in your project as an MCP server with your token in the Authorization header. The docs page has the exact JSON. Cursor then lists the Synapse tools in its MCP settings.",
        ],
        bullets: [
          "plan_change: before coding, the files and line ranges to change, callers, the pattern to copy and the tests to run.",
          "check_change: before finishing, broken callers and duplicated code.",
          "why: the pull requests, reviews and commits behind a piece of code.",
          "tests_for and blast_radius: which tests cover a file, and what depends on a function.",
        ],
      },
      {
        title: "When it helps most",
        paragraphs: [
          "Larger repositories, shared functions with many callers, and teams with history worth keeping. On a tiny project the agent can read everything anyway. All tools are read-only and Synapse never trains on your code.",
          BENCHMARK,
        ],
      },
    ],
  },
];

export const guideBySlug = (slug: string): Guide | undefined =>
  GUIDES.find((g) => g.slug === slug);
