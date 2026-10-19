"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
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
import { ME_QUERY_KEY, useMe } from "@/hooks/use-me";
import { authApi } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { SITE } from "@/lib/site";

/** Your account (not the workspace): help, and deleting the account. */
export function AccountCard() {
  const { data: me } = useMe();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  if (!me) return null;
  const matches = typed.trim().toLowerCase() === me.email.toLowerCase();

  async function remove() {
    setPending(true);
    try {
      await authApi.deleteAccount();
      queryClient.clear();
      queryClient.setQueryData(ME_QUERY_KEY, null);
      toast.success("Your account was deleted.");
      router.replace("/");
    } catch (error) {
      toast.error(errorMessage(error));
      setPending(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-col gap-1">
        <CardTitle className="text-base">Your account</CardTitle>
        <CardDescription>
          Signed in as {me.email}. Need help? Write to{" "}
          <a
            href={`mailto:${SITE.supportEmail}`}
            className="text-foreground underline underline-offset-4"
          >
            {SITE.supportEmail}
          </a>
          .
        </CardDescription>
      </div>
      <div className="flex flex-col gap-3 rounded-lg border border-destructive/30 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Delete your account and every workspace where you&apos;re the only
          member, with all their data. This can&apos;t be undone.
        </p>
        <Button
          variant="destructive"
          className="shrink-0"
          onClick={() => setOpen(true)}
        >
          Delete account
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setTyped("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete your account?</DialogTitle>
            <DialogDescription>
              Your account and the workspaces only you use are deleted now, with
              their repositories, scans and history. Workspaces you share stay
              with the other members. If you own a shared workspace, make
              someone else the owner first.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="confirm-email">
              Type <span className="font-mono">{me.email}</span> to confirm
            </Label>
            <Input
              id="confirm-email"
              value={typed}
              autoComplete="off"
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!matches || pending}
              onClick={() => void remove()}
            >
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Delete my account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
