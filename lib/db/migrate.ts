/**
 * Bina Net — schema application.
 *
 * schema.sql is written to be idempotent (every statement is IF NOT EXISTS or
 * CREATE ... IF NOT EXISTS), so "migrating" is just applying it again. There
 * is no version table and no down-migration, which is the right trade for a
 * schema this small and a deploy target that can start several containers at
 * the same instant.
 *
 * Two safety properties matter on Cloud Run:
 *
 *   - Cloud Run can cold-start N instances simultaneously. Two concurrent
 *     CREATE INDEX IF NOT EXISTS on the same relation can deadlock, so the
 *     whole apply runs inside a transaction holding a Postgres advisory lock.
 *     The second instance waits, then finds everything already present.
 *
 *   - A route must never pay the migration cost twice. ensureSchema() memoises
 *     its promise on globalThis, so it runs at most once per process and
 *     survives Next.js hot reloads.
 *
 * Applying the schema is NOT required for the app to serve traffic. If it
 * fails, routes answer 503 with a Sindhi/Urdu message and the device keeps
 * its outbox. Nothing is lost.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

import { getPool, isDbConfigured, withTransaction } from "./index";

/**
 * Arbitrary but fixed. Any process applying this schema takes this lock.
 * A string, not a BigInt literal: the project targets ES2017, and pg sends it
 * to Postgres as text for the ::bigint cast anyway.
 */
const ADVISORY_LOCK_KEY = "728311904221";

/**
 * Where schema.sql can be found at runtime.
 *
 * In the Docker image the Next standalone server runs with cwd=/app and the
 * Dockerfile copies lib/db/schema.sql to /app/lib/db/schema.sql, because the
 * standalone tracer only copies files that are `import`ed, and a .sql file is
 * not. See the Dockerfile and DEPLOY.md.
 */
function candidatePaths(): string[] {
  const explicit = process.env.BINANET_SCHEMA_PATH?.trim();
  const cwd = process.cwd();
  return [
    ...(explicit ? [explicit] : []),
    path.join(cwd, "lib", "db", "schema.sql"),
    // Next standalone sometimes runs from .next/standalone with the app root
    // one or two levels up.
    path.join(cwd, "..", "lib", "db", "schema.sql"),
    path.join(cwd, "..", "..", "lib", "db", "schema.sql"),
  ];
}

async function loadSchemaSql(): Promise<string> {
  const tried: string[] = [];
  for (const candidate of candidatePaths()) {
    try {
      const sql = await readFile(candidate, "utf8");
      if (sql.trim().length > 0) return sql;
      tried.push(`${candidate} (empty)`);
    } catch {
      tried.push(candidate);
    }
  }
  throw new Error(
    `schema.sql not found. Looked in: ${tried.join(", ")}. ` +
      "Set BINANET_SCHEMA_PATH, or apply it by hand: " +
      'psql "$DATABASE_URL" -f lib/db/schema.sql',
  );
}

export interface MigrateResult {
  ok: boolean;
  /** False when DATABASE_URL is absent — not an error, just nothing to do. */
  applied: boolean;
  durationMs: number;
  /** English. Logs and probes only, never shown to a health worker. */
  error: string | null;
}

/**
 * Apply schema.sql once, under an advisory lock. Safe to call concurrently
 * from several Cloud Run instances. Never throws: inspect the result.
 */
export async function migrate(): Promise<MigrateResult> {
  const startedAt = Date.now();

  if (!isDbConfigured()) {
    console.warn("[binanet/migrate] DATABASE_URL not set - skipping schema apply");
    return { ok: true, applied: false, durationMs: 0, error: null };
  }

  try {
    const sql = await loadSchemaSql();
    await withTransaction(async (client) => {
      // Transaction-scoped: released on COMMIT/ROLLBACK even if we crash.
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [
        ADVISORY_LOCK_KEY,
      ]);
      // Multi-statement string over the simple query protocol. No parameters,
      // so this is allowed and runs as one unit inside our transaction.
      await client.query(sql);
    });

    const durationMs = Date.now() - startedAt;
    console.log(`[binanet/migrate] schema applied in ${durationMs}ms`);
    return { ok: true, applied: true, durationMs, error: null };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error(`[binanet/migrate] failed: ${error}`);
    return { ok: false, applied: false, durationMs: Date.now() - startedAt, error };
  }
}

/* ------------------------------------------------------------------ */
/* Once-per-process guard                                              */
/* ------------------------------------------------------------------ */

declare global {
  // eslint-disable-next-line no-var
  var __binanetSchemaPromise: Promise<MigrateResult> | undefined;
}

/**
 * Apply the schema at most once per process. Routes call this before their
 * first write so a freshly provisioned database works without a separate
 * migration step — handy at 3am in a hackathon, and harmless in production
 * because the apply is idempotent and lock-guarded.
 *
 * A failed apply is NOT cached, so the next request retries. That matters
 * when Cloud Run starts before Cloud SQL finishes accepting connections.
 */
export function ensureSchema(): Promise<MigrateResult> {
  if (globalThis.__binanetSchemaPromise) return globalThis.__binanetSchemaPromise;

  const promise = migrate().then((result) => {
    if (!result.ok) globalThis.__binanetSchemaPromise = undefined;
    return result;
  });

  globalThis.__binanetSchemaPromise = promise;
  return promise;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Run standalone, for a one-shot migration job:
 *
 *   node --experimental-strip-types lib/db/migrate.ts       # Node 22.6+
 *
 * The dependency-free alternative, which DEPLOY.md recommends because it
 * needs no TypeScript runtime at all:
 *
 *   psql "$DATABASE_URL" -f lib/db/schema.sql
 */
export async function main(): Promise<void> {
  const result = await migrate();
  const pool = getPool();
  if (pool) await pool.end();
  if (!result.ok) {
    console.error("[binanet/migrate] MIGRATION FAILED");
    process.exitCode = 1;
    return;
  }
  console.log(
    result.applied
      ? "[binanet/migrate] OK"
      : "[binanet/migrate] OK (no database configured, nothing applied)",
  );
}

// Only self-execute when invoked as a script, never when imported by Next.
if (process.argv[1] && /migrate\.(ts|js|mjs|cjs)$/.test(process.argv[1])) {
  void main();
}
