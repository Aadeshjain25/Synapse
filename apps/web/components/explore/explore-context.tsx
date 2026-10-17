"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface ExploreContextValue {
  workspaceId: string;
  repositoryId: string;
  /** Commit of the scan being shown (code receipts are pinned to it). */
  commitSha: string | null;
  /** https://github.com/owner/repo/blob/<sha>, when known. */
  githubBlob: string | null;
  openFile: (path: string, line?: number) => void;
}

const ExploreContext = createContext<ExploreContextValue | null>(null);

export function ExploreProvider({
  value,
  children,
}: {
  value: ExploreContextValue;
  children: ReactNode;
}) {
  return (
    <ExploreContext.Provider value={value}>{children}</ExploreContext.Provider>
  );
}

export function useExplore(): ExploreContextValue {
  const value = useContext(ExploreContext);
  if (!value) throw new Error("useExplore must be used inside ExploreProvider");
  return value;
}
