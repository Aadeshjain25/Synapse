"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

/** /workspaces/:id → Repositories. Keeps ?github=… from the GitHub App redirect. */
export default function WorkspaceIndexPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const router = useRouter();

  useEffect(() => {
    router.replace(
      `/workspaces/${workspaceId}/repositories${window.location.search}`,
    );
  }, [router, workspaceId]);

  return null;
}
