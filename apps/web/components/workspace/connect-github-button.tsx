"use client";

import { useState } from "react";
import { Github, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button, type ButtonProps } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { githubApi } from "@/lib/github";

/** Starts the GitHub App install flow: GitHub sends the user back to this workspace. */
export function ConnectGithubButton({
  workspaceId,
  children = "Connect GitHub",
  ...props
}: { workspaceId: string } & Omit<ButtonProps, "onClick">) {
  const [pending, setPending] = useState(false);

  async function start() {
    setPending(true);
    try {
      const { url } = await githubApi.installUrl(workspaceId);
      window.location.assign(url);
    } catch (error) {
      toast.error(errorMessage(error));
      setPending(false);
    }
  }

  return (
    <Button onClick={start} disabled={pending} {...props}>
      {pending ? (
        <Loader2 className="animate-spin" aria-hidden />
      ) : (
        <Github aria-hidden />
      )}
      {children}
    </Button>
  );
}
