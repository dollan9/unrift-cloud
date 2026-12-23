import { join } from "node:path";
import { WorkspaceStore } from "./store";

const globalWs = globalThis as typeof globalThis & {
  __unriftWorkspaceStore?: WorkspaceStore;
};

/**
 * Returns the singleton WorkspaceStore:
 * - `UNRIFT_WORKSPACE_DIR` -> durable file-backed store on disk (atomic writes).
 * - `UNRIFT_ADAPTER=mock` -> isolated in-memory store (clearly labeled Mock).
 * - On Vercel serverless without `UNRIFT_WORKSPACE_DIR`, uses `/tmp/unrift-workspace`
 *   in ephemeral mode (labeled Ephemeral in Health diagnostics so persistence status
 *   is never misrepresented).
 */
export function getWorkspaceStore(): WorkspaceStore {
  if (globalWs.__unriftWorkspaceStore) return globalWs.__unriftWorkspaceStore;

  const configuredDir = process.env.UNRIFT_WORKSPACE_DIR?.trim();
  const mode = (process.env.UNRIFT_ADAPTER || "").trim().toLowerCase();

  if (configuredDir) {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: join(configuredDir, "workspace.json"),
      mode: "file",
      label: `Durable store (${configuredDir})`,
    });
  } else if (mode === "mock") {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: null,
      mode: "memory",
      label: "Mock isolated memory store",
    });
  } else if (process.env.VERCEL) {
    globalWs.__unriftWorkspaceStore = new WorkspaceStore({
      filePath: "/tmp/unrift-workspace/workspace.json",
      mode: "ephemeral",
      label: "Serverless ephemeral store (connect persistent adapter for durability)",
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
