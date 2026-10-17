"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Lock, Search } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { githubApi, type Installation } from "@/lib/github";
import { workspaceKeys } from "@/lib/workspaces";

function RepositoryPicker({
  workspaceId,
  installationId,
  selected,
  onToggle,
}: {
  workspaceId: string;
  installationId: string;
  selected: Set<string>;
  onToggle: (githubRepoId: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const query = useQuery({
    queryKey: [
      ...workspaceKeys.installations(workspaceId),
      installationId,
      "repositories",
    ],
    queryFn: () => githubApi.availableRepositories(workspaceId, installationId),
  });

  const repos = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (query.data ?? []).filter((r) =>
      r.fullName.toLowerCase().includes(needle),
    );
  }, [query.data, filter]);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  }
  if (query.isError) {
    return (
      <p className="text-sm text-destructive">{errorMessage(query.error)}</p>
    );
  }
  if (!query.data.length) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        This installation can&apos;t see any repositories. Change its repository
        access on GitHub.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label="Filter repositories"
          placeholder="Filter repositories"
          className="pl-9"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-lg border">
        {repos.map((repo) => {
          const id = `repo-${repo.githubRepoId}`;
          return (
            <li key={repo.githubRepoId}>
              <label
                htmlFor={id}
                className="flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50 has-[:disabled]:cursor-default has-[:disabled]:hover:bg-transparent"
              >
                <Checkbox
                  id={id}
                  checked={repo.connected || selected.has(repo.githubRepoId)}
                  disabled={repo.connected}
                  onChange={() => onToggle(repo.githubRepoId)}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-mono text-sm">
                    <span className="text-muted-foreground">{repo.owner}/</span>
                    {repo.name}
                  </span>
                  {repo.description && (
                    <span className="truncate text-xs text-muted-foreground">
                      {repo.description}
                    </span>
                  )}
                </span>
                {repo.private && (
                  <Lock
                    className="size-3.5 text-muted-foreground"
                    aria-label="Private"
                  />
                )}
                {repo.connected && <Badge variant="success">Connected</Badge>}
              </label>
            </li>
          );
        })}
        {!repos.length && (
          <li className="p-4 text-center text-sm text-muted-foreground">
            No repositories match &ldquo;{filter}&rdquo;.
          </li>
        )}
      </ul>
    </div>
  );
}

export function ConnectRepositoriesDialog({
  workspaceId,
  installations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  installations: Installation[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const active = installations.filter((i) => i.status === "ACTIVE");
  const [installationId, setInstallationId] = useState<string>(
    active[0]?.id ?? "",
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const chosen = installationId || active[0]?.id || "";

  const connect = useMutation({
    mutationFn: () =>
      githubApi.connect(workspaceId, {
        installationId: chosen,
        githubRepoIds: [...selected],
      }),
    onSuccess: async () => {
      const n = selected.size;
      toast.success(
        `Connected ${n} ${n === 1 ? "repository" : "repositories"}`,
        { description: "Synapse queued a first scan for each one." },
      );
      setSelected(new Set());
      onOpenChange(false);
      await queryClient.invalidateQueries({
        queryKey: workspaceKeys.repositories(workspaceId),
      });
      await queryClient.invalidateQueries({
        queryKey: workspaceKeys.installations(workspaceId),
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  function toggle(githubRepoId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(githubRepoId)) next.delete(githubRepoId);
      else next.add(githubRepoId);
      return next;
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add repositories</DialogTitle>
          <DialogDescription>
            Pick the repositories Synapse should map. It never writes to your
            code, and you can remove a repository at any time.
          </DialogDescription>
        </DialogHeader>

        {active.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active GitHub installation. Connect GitHub first.
          </p>
        ) : (
          <>
            {active.length > 1 && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="installation">GitHub account</Label>
                <NativeSelect
                  id="installation"
                  value={chosen}
                  onChange={(e) => {
                    setInstallationId(e.target.value);
                    setSelected(new Set());
                  }}
                >
                  {active.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.accountLogin} ({i.accountType.toLowerCase()})
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <RepositoryPicker
              key={chosen}
              workspaceId={workspaceId}
              installationId={chosen}
              selected={selected}
              onToggle={toggle}
            />
          </>
        )}

        <DialogFooter className="sm:items-center">
          <p className="mr-auto text-xs text-muted-foreground">
            {selected.size} selected
          </p>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!selected.size || connect.isPending}
            onClick={() => connect.mutate()}
          >
            {connect.isPending && (
              <Loader2 className="animate-spin" aria-hidden />
            )}
            Connect {selected.size > 0 ? selected.size : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
