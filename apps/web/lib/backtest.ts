import { api } from "./api";

export interface BacktestExample {
  title: string;
  pr: number | null;
  at: string;
  paths: string[];
  fix: { title: string; pr: number | null; at: string };
}

/** GET …/history/backtest: the fixed-before warning replayed on past changes. */
export type BacktestReport =
  | {
      status: "ready";
      from: string;
      to: string;
      scored: number;
      flagged: number;
      caught: number;
      falseAlarms: number;
      missed: number;
      quiet: number;
      flaggedFixRate: number;
      unflaggedFixRate: number;
      caughtExamples: BacktestExample[];
      missedExamples: BacktestExample[];
    }
  | {
      status: "not-enough-history";
      scored: number;
      needed: number;
      oldest: string | null;
    };

export const backtestKeys = {
  report: (workspaceId: string, repositoryId: string) =>
    ["backtest", workspaceId, repositoryId] as const,
};

export const backtestApi = {
  get: (workspaceId: string, repositoryId: string) =>
    api.get<BacktestReport>(
      `/workspaces/${encodeURIComponent(workspaceId)}/repositories/${encodeURIComponent(repositoryId)}/history/backtest`,
    ),
};
