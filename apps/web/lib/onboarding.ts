import { api } from "./api";

export interface Onboarding {
  repositories: number;
  scanned: number;
  historySynced: number;
  latestReview: {
    repository: string;
    repositoryId: string;
    number: number;
    url: string | null;
  } | null;
  aiConnected: boolean;
}

export interface OnboardingStep {
  id: string;
  title: string;
  detail: string;
  done: boolean;
  href?: string;
  external?: boolean;
  action?: string;
}

export const onboardingApi = {
  status: (workspaceId: string) =>
    api.get<Onboarding>(
      `/workspaces/${encodeURIComponent(workspaceId)}/onboarding`,
    ),
};

/** The five steps from "nothing connected" to "Synapse in my AI's context". */
export function onboardingSteps(
  status: Onboarding,
  workspaceId: string,
): OnboardingStep[] {
  const ws = `/workspaces/${workspaceId}`;
  const review = status.latestReview;
  return [
    {
      id: "connect",
      title: "Connect a repository",
      detail: "Install the GitHub App and pick the repositories to map.",
      done: status.repositories > 0,
    },
    {
      id: "scan",
      title: "First scan",
      detail:
        "Synapse maps every file, function and caller. Takes a minute or two.",
      done: status.scanned > 0,
    },
    {
      id: "history",
      title: "The why is mined",
      detail:
        "Decisions from pull requests, reviews and commits, linked to lines.",
      done: status.historySynced > 0,
    },
    {
      id: "review",
      title: review
        ? `PR bot reviewed ${review.repository} #${review.number}`
        : "PR bot on a real pull request",
      detail: review
        ? "One comment with risk, blast radius, the why and the tests to run."
        : "Open a pull request: Synapse comments within a minute.",
      done: !!review,
      href: review?.url ?? undefined,
      external: !!review?.url,
      action: review?.url ? "See the comment" : undefined,
    },
    {
      id: "ai",
      title: "Connect Claude or Cursor",
      detail: "Your AI gets the team's context before it codes.",
      done: status.aiConnected,
      href: `${ws}/settings`,
      action: status.aiConnected ? undefined : "Set up",
    },
  ];
}
