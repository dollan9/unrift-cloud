import { join } from "node:path";
import { isPostgresConfigured } from "@/lib/storage/pg";
import { WorkspaceError } from "./types";
import { WorkspaceStore } from "./store";

const globalWs = globalThis as typeof globalThis & {
  __unriftWorkspaceStore?: WorkspaceStore;
};

/**
 * Returns the singleton WorkspaceStore with fail-closed production safety:
 * - `DATABASE_URL` / `POSTGRES_URL` -> durable PostgreSQL mode (multi-instance safe).
 * - `UNRIFT_WORKSPACE_DIR` -> explicit local durable file-backed store (tests/self-hosted).
 * - `UNRIFT_ADAPTER=mock` -> isolated in-memory store (tests/CI only).
 * - On Vercel serverless without `DATABASE_URL`, `UNRIFT_WORKSPACE_DIR`, or explicit
 *   `UNRIFT_ALLOW_EPHEMERAL=1`, throws HTTP 503 STORAGE_UNAVAILABLE instead of silently
 *   falling back to ephemeral `/tmp` storage.
 */
export function getWorkspaceStore(): WorkspaceStore {
  if (globalWs.__unriftWorkspaceStore) return globalWs.__unriftWorkspaceStore;

  const configuredDir = process.env.UNRIFT_WORKSPACE_DIR?.trim();
  const mode = (process.env.UNRIFT_ADAPTER || "").trim().toLowerCase();

  if (configuredDir) {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: join(configuredDir, "workspace.json"),
      mode: "file",
      label: `Durable local store (${configuredDir})`,
    });
  } else if (mode === "mock") {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: null,
      mode: "memory",
      label: "Mock isolated memory store",
    });
  } else if (isPostgresConfigured()) {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: null,
      mode: "postgres",
      label: "Durable PostgreSQL storage",
    });
  } else if (process.env.VERCEL && process.env.UNRIFT_ALLOW_EPHEMERAL !== "1") {
    throw new WorkspaceError(
      "STORAGE_UNAVAILABLE",
      "Durable PostgreSQL DATABASE_URL is not configured in production. Refusing to silently fall back to ephemeral /tmp storage.",
      503,
    );
  } else if (process.env.VERCEL) {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: "/tmp/unrift-workspace/workspace.json",
      mode: "ephemeral",
      label: "Explicitly allowed ephemeral store (UNRIFT_ALLOW_EPHEMERAL=1)",
    });
  } else {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: join(process.cwd(), ".unrift-workspace", "workspace.json"),
      mode: "file",
      label: "Local durable store",
    });
  }

  return globalWs.__unriftWorkspaceStore;
}

export function resetWorkspaceStoreForTests(store?: WorkspaceStore): void {
  if (store) {
    globalWs.__unriftWorkspaceStore = store;
  } else {
    delete globalWs.__unriftWorkspaceStore;
  }
}
