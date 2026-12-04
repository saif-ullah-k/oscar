/**
 * GET /api/health — liveness and readiness probe for Cloud Run.
 *
 * Cloud Run's contract: the container must answer on $PORT quickly, and a
 * startup/liveness probe that fails gets the instance killed. So this route
 * answers 200 whenever the PROCESS is healthy, even when the database is not.
 * That is deliberate, not sloppy:
 *
 *   An instance with no database still serves the PWA, and the PWA is
 *   offline-first — an LHW in a village keeps recording visits into her phone
 *   and her outbox drains later. Killing and restarting the container because
 *   Cloud SQL is briefly unreachable would take the app away from her for no
 *   reason and fix nothing.
 *
 * Use ?strict=1 for a readiness check that DOES fail (503) when the database
 * is missing, unreachable, or failed to migrate. That is the right probe for a
 * deploy gate or an uptime check, and exactly the wrong one for a liveness
 * probe.
 *
 * Also runs the schema migration on first call, which makes
 *   curl -fsS "$URL/api/health?migrate=1"
 * a complete post-deploy migration step with no extra job, container or
 * TypeScript runtime involved. See DEPLOY.md.
 */

import { NextResponse } from "next/server";

import { isDbConfigured, pingDb } from "@/lib/db";
import { ensureSchema } from "@/lib/db/migrate";
import { isGeminiConfigured } from "@/lib/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

interface HealthResponse {
  /** "ok" | "degraded" — the process is alive either way. */
  status: "ok" | "degraded";
  service: "binanet";
  /** Cloud Run revision, so you can tell which build answered. */
  revision: string | null;
  region: string | null;
  uptimeSeconds: number;
  at: string;
  checks: {
    database: {
      configured: boolean;
      reachable: boolean;
      latencyMs: number | null;
      /** English. Probes and logs only. */
      error: string | null;
    };
    schema: {
      applied: boolean;
      /** English. */
      error: string | null;
    } | null;
    gemini: {
      configured: boolean;
      model: string;
    };
  };
}

export async function GET(request: Request): Promise<NextResponse<HealthResponse>> {
  const url = new URL(request.url);
  const strict = url.searchParams.get("strict") === "1";
  const doMigrate = url.searchParams.get("migrate") === "1";

  let schema: HealthResponse["checks"]["schema"] = null;
  if (doMigrate && isDbConfigured()) {
    // ensureSchema is memoised and advisory-locked, so hammering this is safe.
    const result = await ensureSchema();
    schema = { applied: result.applied, error: result.error };
  }

  const db = await pingDb();

  const body: HealthResponse = {
    status: db.ok || !db.configured ? "ok" : "degraded",
    service: "binanet",
    revision: process.env.K_REVISION ?? null,
    region:
      process.env.CLOUD_RUN_REGION ??
      process.env.GOOGLE_CLOUD_REGION ??
      null,
    uptimeSeconds: Math.round(process.uptime()),
    at: new Date().toISOString(),
    checks: {
      database: {
        configured: db.configured,
        reachable: db.ok,
        latencyMs: db.latencyMs,
        error: db.error,
      },
      schema,
      gemini: {
        configured: isGeminiConfigured(),
        model: process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash",
      },
    },
  };

  // Liveness: 200 unless the process itself is broken.
  // Readiness (?strict=1): 503 unless a database is attached, reachable, and
  // (when ?migrate=1 was asked for) successfully migrated.
  // Readiness means "this revision can actually accept visits", so strict mode
  // fails on a database that is missing as well as one that is unreachable --
  // a deploy gate that passes with no DATABASE_URL attached is worthless.
  const dbHealthy = db.configured && db.ok;
  const migrateFailed = schema !== null && schema.error !== null;
  const failing: boolean = strict && (!dbHealthy || migrateFailed);
  return NextResponse.json(body, {
    status: failing ? 503 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * Cloud Run and most uptime checkers send HEAD before GET. Answering it
 * without touching the database keeps the cheapest probe cheap.
 */
export async function HEAD(): Promise<Response> {
  return new Response(null, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
