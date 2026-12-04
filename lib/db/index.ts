/**
 * Bina Net — Postgres access.
 *
 * Design constraints that shaped this file:
 *
 *  1. The app is offline-first. The database is where visits eventually land,
 *     not where the app lives. If DATABASE_URL is missing the process must
 *     still boot and serve the PWA — an LHW in a village keeps working and
 *     her outbox simply stays full. So: never throw at import time.
 *
 *  2. Next.js hot-reloads modules in dev, which would leak a new Pool per
 *     reload until Postgres refuses connections. The pool is therefore
 *     stashed on globalThis.
 *
 *  3. Cloud Run scales to many small instances. Each instance keeps a tiny
 *     pool (default max 5) so a Cloud SQL instance with a low connection
 *     limit is not exhausted by autoscaling.
 */

import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

/** Machine-readable reasons a query could not run. Logs/codes stay English. */
export type DbUnavailableReason = "no_database_url" | "connect_failed";

export class DbUnavailableError extends Error {
  readonly code = "db_unavailable";
  readonly reason: DbUnavailableReason;
  constructor(reason: DbUnavailableReason, message: string) {
    super(message);
    this.name = "DbUnavailableError";
    this.reason = reason;
  }
}

function connectionString(): string | undefined {
  const raw = process.env.DATABASE_URL?.trim();
  return raw ? raw : undefined;
}

/** True when the deployment has a database attached. */
export function isDbConfigured(): boolean {
  return connectionString() !== undefined;
}

/**
 * Managed Postgres (Neon, Supabase, Cloud SQL over public IP) terminates TLS
 * with a chain Node does not ship a root for. Cloud SQL over the Unix socket
 * (host=/cloudsql/...) needs no TLS at all. Decide once, from the URL.
 */
function sslOptions(url: string): false | { rejectUnauthorized: boolean } {
  if (process.env.DATABASE_SSL === "disable") return false;
  // Unix socket to the Cloud SQL proxy: already a private channel.
  if (/[?&]host=%2F|[?&]host=\//.test(url)) return false;
  if (process.env.DATABASE_SSL === "require") return { rejectUnauthorized: false };
  if (/sslmode=(require|verify-ca|verify-full|prefer)/.test(url)) {
    return { rejectUnauthorized: process.env.DATABASE_SSL_STRICT === "true" };
  }
  return false;
}

function intEnv(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/* ------------------------------------------------------------------ */
/* Lazy, hot-reload-safe pool                                          */
/* ------------------------------------------------------------------ */

declare global {
  // eslint-disable-next-line no-var
  var __binanetPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __binanetPoolWarned: boolean | undefined;
}

/** Log the "no database" condition once per process, not once per request. */
function warnOnce(message: string): void {
  if (globalThis.__binanetPoolWarned) return;
  globalThis.__binanetPoolWarned = true;
  console.warn(`[binanet/db] ${message}`);
}

/**
 * Returns the shared pool, or null when no DATABASE_URL is configured.
 * Callers that need a hard failure should use requirePool().
 */
export function getPool(): Pool | null {
  if (globalThis.__binanetPool) return globalThis.__binanetPool;

  const url = connectionString();
  if (!url) {
    warnOnce(
      "DATABASE_URL is not set - running without persistence. " +
        "/api/sync and /api/resolve will answer 503 db_unavailable; the PWA keeps working offline.",
    );
    return null;
  }

  const pool = new Pool({
    connectionString: url,
    ssl: sslOptions(url),
    max: intEnv("PGPOOL_MAX", 5),
    idleTimeoutMillis: intEnv("PGPOOL_IDLE_MS", 10_000),
    connectionTimeoutMillis: intEnv("PGPOOL_CONNECT_TIMEOUT_MS", 8_000),
    // Cloud Run freezes idle instances; a long-lived socket can come back dead.
    keepAlive: true,
    application_name: "binanet",
  });

  // An idle client erroring out must not take the process down with it.
  pool.on("error", (err: Error) => {
    console.error("[binanet/db] idle client error:", err.message);
  });

  globalThis.__binanetPool = pool;
  return pool;
}

function requirePool(): Pool {
  const pool = getPool();
  if (!pool) {
    throw new DbUnavailableError("no_database_url", "DATABASE_URL is not configured");
  }
  return pool;
}

/* ------------------------------------------------------------------ */
/* Query helpers                                                       */
/* ------------------------------------------------------------------ */

/**
 * Typed query helper. T describes one row.
 *
 *   const { rows } = await query<{ id: string }>(
 *     "select id from visits where lhw_id = $1", [lhwId]);
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: ReadonlyArray<unknown>,
): Promise<QueryResult<T>> {
  const pool = requirePool();
  const startedAt = Date.now();
  try {
    return await pool.query<T>(text, params as unknown[] | undefined);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // A connection-level failure is "database unavailable"; a syntax or
    // constraint error is a bug and should surface as itself.
    if (isConnectionError(message)) {
      throw new DbUnavailableError("connect_failed", message);
    }
    console.error(`[binanet/db] query failed after ${Date.now() - startedAt}ms: ${message}`);
    throw err;
  }
}

/** Single row or null, for the common lookup case. */
export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: ReadonlyArray<unknown>,
): Promise<T | null> {
  const { rows } = await query<T>(text, params);
  return rows[0] ?? null;
}

/**
 * Run fn inside a transaction. Rolls back on any throw, always releases.
 * Used by /api/sync so one visit and its children are all-or-nothing.
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const pool = requirePool();
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new DbUnavailableError("connect_failed", message);
  }
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* the connection is already gone; nothing to roll back */
    }
    throw err;
  } finally {
    client.release();
  }
}

function isConnectionError(message: string): boolean {
  return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|EPIPE|timeout exceeded|Connection terminated|server closed the connection|too many clients|password authentication failed|no pg_hba/i.test(
    message,
  );
}

/* ------------------------------------------------------------------ */
/* Liveness                                                            */
/* ------------------------------------------------------------------ */

export interface DbPing {
  ok: boolean;
  configured: boolean;
  latencyMs: number | null;
  /** English error code/text - for logs and the health probe, never for users. */
  error: string | null;
}

/** Cheap round-trip used by /api/health. Never throws. */
export async function pingDb(timeoutMs = 3_000): Promise<DbPing> {
  if (!isDbConfigured()) {
    return { ok: false, configured: false, latencyMs: null, error: "no_database_url" };
  }
  const startedAt = Date.now();
  try {
    await Promise.race([
      query("select 1 as ok"),
      new Promise<never>((_resolve, reject) => {
        const t = setTimeout(() => reject(new Error("ping_timeout")), timeoutMs);
        if (typeof t === "object" && t !== null && "unref" in t) t.unref();
      }),
    ]);
    return { ok: true, configured: true, latencyMs: Date.now() - startedAt, error: null };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Release the pool. Only useful for scripts and tests. */
export async function closePool(): Promise<void> {
  const pool = globalThis.__binanetPool;
  globalThis.__binanetPool = undefined;
  if (pool) await pool.end();
}
