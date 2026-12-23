import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { WorkspaceError } from "@/lib/workspace/types";

const g = globalThis as typeof globalThis & {
  __unriftPgPool?: Pool;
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
  if (g.__unriftPgPool) return g.__unriftPgPool;
  const connectionString = getConnectionString();
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const pool = new Pool({
    connectionString,
    max: process.env.VERCEL ? 4 : 10,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 8_000,
    ssl: isLocal ? undefined : { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "0" },
  });
  pool.on("error", () => {
    // Individual queries surface errors explicitly; avoid unhandled process crashes.
  });
  g.__unriftPgPool = pool;
  return pool;
}

export async function ensurePgMigrated(): Promise<void> {
  if (g.__unriftPgMigrated) return g.__unriftPgMigrated;
  g.__unriftPgMigrated = (async () => {
    const pool = getPgPool();
    const sqlPath = join(process.cwd(), "migrations", "001_unrift_cloud_schema.sql");
    const ddl = await readFile(sqlPath, "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(ddl);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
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

export async function pgHealthCheck(): Promise<{
  ok: boolean;
  latencyMs: number;
  error: string | null;
}> {
  const started = Date.now();
  try {
    await pgQuery("SELECT 1 AS ok");
    return { ok: true, latencyMs: Date.now() - started, error: null };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : "Database unavailable",
    };
  }
}
