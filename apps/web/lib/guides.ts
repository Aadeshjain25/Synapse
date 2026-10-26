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
];

export const guideBySlug = (slug: string): Guide | undefined =>
  GUIDES.find((g) => g.slug === slug);
