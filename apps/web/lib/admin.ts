import { api } from "./api";

export interface CountWindow {
  total: number;
  day: number;
  week: number;
}

export interface AdminStats {
  users: CountWindow;
  workspaces: CountWindow;
  repositories: CountWindow;
  scans: { succeeded: number; failed: number; running: number };
  recentFailures: { repository: string; error: string; at: string }[];
  briefsThisMonth: number;
  aiConnectedUsers: number;
  plans: {
    trial: number;
    free: number;
    pro: number;
    team: number;
    growth: number;
  };
  paymentsThisMonth: number;
  revenueThisMonthInr: number;
  publicPages: {
    opens: CountWindow;
    questions: CountWindow;
    visitorsWeek: number;
    aiCheckedWeek: number;
    thumbsUp: number;
    thumbsDown: number;
    topRepos: { repo: string; opens: number }[];
    sources: { source: string; visitors: number }[];
    recentQuestions: {
      repo: string;
      question: string;
      aiStatus: string | null;
      topFile: string | null;
      vote: number | null;
      at: string;
    }[];
  };
  referrals: ReferralRow[];
  generatedAt: string;
}

/** One creator link (?ref=…): what it brought in, all time. */
export interface ReferralRow {
  ref: string;
  visitors: number;
  signups: number;
  payingWorkspaces: number;
  revenueInr: number;
  shareInr: number;
}

export interface WarmResult {
  repo: string;
  status: string;
  error?: string;
}

export const adminApi = {
  stats: () => api.get<AdminStats>("/admin/stats"),
  /** Scan popular public repos before a launch (no list: the default one). */
  warm: (repos?: string[]) =>
    api.post<WarmResult[]>("/admin/warm", repos?.length ? { repos } : {}),
};
