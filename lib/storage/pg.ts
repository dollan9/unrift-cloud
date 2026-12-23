import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { WorkspaceError } from "@/lib/workspace/types";

const g = globalThis as typeof globalThis & {
  __unriftPgPool?: Pool;
  __unriftPgPoolUrl?: string;
  __unriftPgMigrated?: Promise<void>;
};

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim());
}

function getConnectionString(): string {
  const raw = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim() || "";
  if (!raw) {
    throw new WorkspaceError(
      "STORAGE_UNAVAILABLE",
      "Durable PostgreSQL DATABASE_URL is not configured. Production refuses to fall back to ephemeral /tmp storage.",
      503,
    );
  }
  return raw;
}

export function getPgPool(): Pool {
  const connectionString = getConnectionString();
  if (g.__unriftPgPool && g.__unriftPgPoolUrl === connectionString) {
    return g.__unriftPgPool;
  }
  if (g.__unriftPgPool) {
    void g.__unriftPgPool.end().catch(() => undefined);
    g.__unriftPgMigrated = undefined;
  }
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const isSupabasePooler = /\.pooler\.supabase\.com|\.supabase\.co/i.test(connectionString);
  const customCa = process.env.PG_SSL_CA?.trim();
  const ssl = isLocal
    ? undefined
    : customCa
      ? { ca: customCa, rejectUnauthorized: true }
      : {
          rejectUnauthorized:
            process.env.PG_SSL_REJECT_UNAUTHORIZED === "1"
              ? true
              : process.env.PG_SSL_REJECT_UNAUTHORIZED === "0" || isSupabasePooler
                ? false
                : true,
        };
  const pool = new Pool({
    connectionString,
    max: process.env.VERCEL ? 4 : 12,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 8_000,
    ssl,
  });
  pool.on("error", () => {
    // Individual queries surface errors explicitly; avoid unhandled process crashes.
  });
  g.__unriftPgPool = pool;
  g.__unriftPgPoolUrl = connectionString;
  return pool;
}

export async function closePgPoolForTests(): Promise<void> {
  if (g.__unriftPgPool) {
    await g.__unriftPgPool.end().catch(() => undefined);
    g.__unriftPgPool = undefined;
    g.__unriftPgPoolUrl = undefined;
  }
  g.__unriftPgMigrated = undefined;
}

export async function ensurePgMigrated(): Promise<void> {
  if (g.__unriftPgMigrated) return g.__unriftPgMigrated;
  g.__unriftPgMigrated = (async () => {
    const pool = getPgPool();
    const migrationsDir = join(process.cwd(), "migrations");
    const files = (await readdir(migrationsDir))
      .filter((f) => /^\d+_.*\.sql$/i.test(f))
      .sort((a, b) => a.localeCompare(b));

    const client = await pool.connect();
    try {
      // Run migration check + DDL inside a single transaction using transaction-scoped advisory lock
      // (100% compatible with PgBouncer / Supavisor transaction pooling on port 6543).
      await client.query("BEGIN");
      try {
        await client.query(`
          CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        await client.query("SELECT pg_advisory_xact_lock(88421001)");

        const appliedRes = await client.query<{ version: string }>(
          "SELECT version FROM schema_migrations",
        );
        const applied = new Set(appliedRes.rows.map((r) => r.version));

        for (const file of files) {
          const version = file.replace(/\.sql$/i, "");
          if (applied.has(version)) continue;
          const ddl = await readFile(join(migrationsDir, file), "utf8");
          await client.query(ddl);
          await client.query(
            "INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING",
            [version],
          );
          applied.add(version);
        }
        await client.query("COMMIT");
      } catch (inner) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw inner;
      }
    } catch (err) {
      g.__unriftPgMigrated = undefined;
      throw new WorkspaceError(
        "STORAGE_UNAVAILABLE",
        `PostgreSQL migration failed: ${err instanceof Error ? err.message : String(err)}`,
        503,
      );
    } finally {
      client.release();
    }
  })();
  return g.__unriftPgMigrated;
}

export async function pgQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> {
  await ensurePgMigrated();
  try {
    return await getPgPool().query<T>(text, params);
  } catch (err) {
    if (err instanceof WorkspaceError) throw err;
    throw new WorkspaceError(
      "STORAGE_ERROR",
      `Database query failed: ${err instanceof Error ? err.message : String(err)}`,
      503,
    );
  }
}

export async function pgTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensurePgMigrated();
  const client = await getPgPool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (err instanceof WorkspaceError) throw err;
    throw new WorkspaceError(
      "STORAGE_ERROR",
      `Database transaction failed: ${err instanceof Error ? err.message : String(err)}`,
      503,
    );
  } finally {
    client.release();
  }
}

/** Acquire the workspace lock before any entity locks or sequence allocation.
 * A BIGSERIAL alone orders starts, not commits: readers could miss a late commit. */
export function pgWorkspaceTransaction<T>(fn: (client: PoolClient) => Promise<T>, workspaceId = "ws_default"): Promise<T> {
  return pgTransaction(async client => {
    const row = await client.query("SELECT id FROM workspaces WHERE id = $1 FOR UPDATE", [workspaceId]);
    if (!row.rowCount) throw new WorkspaceError("NOT_FOUND","Workspace not found",404);
    return fn(client);
  });
}

export async function pgHealthCheck(): Promise<{
  ok: boolean;
  latencyMs: number;
  appliedMigrations: string[];
  error: string | null;
}> {
  const started = Date.now();
  try {
    const res = await pgQuery<{ version: string }>(
      "SELECT version FROM schema_migrations ORDER BY version ASC",
    );
    return {
      ok: true,
      latencyMs: Date.now() - started,
      appliedMigrations: res.rows.map((r) => r.version),
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      appliedMigrations: [],
      error: err instanceof Error ? err.message : "Database unavailable",
    };
  }
}
