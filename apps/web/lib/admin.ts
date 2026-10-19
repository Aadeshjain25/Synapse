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
  generatedAt: string;
}

export const adminApi = {
  stats: () => api.get<AdminStats>("/admin/stats"),
};
