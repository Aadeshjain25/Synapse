import { api } from "./api";

export const TEAM_SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"];

export interface WaitlistInput {
  email: string;
  name?: string;
  company?: string;
  role?: string;
  teamSize?: string;
  message?: string;
  source?: string;
}

export const waitlistApi = {
  join: (input: WaitlistInput) => api.post<{ ok: true }>("/waitlist", input),
};
