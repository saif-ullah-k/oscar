/**
 * OSCAR — sync client.
 *
 * Operating assumption: EVERY network call fails. The worker is in a village
 * with no signal for most of the day, and when a bar appears it is 2G and it
 * disappears mid-request. Nothing here may depend on a request succeeding, and
 * nothing here may lose a record because one did not.
 *
 * How "never lose a record" is guaranteed:
 *
 *   1. The outbox is derived state, not a queue we pop. A visit is in the
 *      outbox because it is complete and `syncedAt` is unset — so there is no
 *      dequeue step that could drop something between "sent" and "confirmed".
 *      (Drafts are deliberately not uploadable; see lib/store/index.ts.)
 *   2. A visit leaves the outbox ONLY via `store.markSynced(ids, at)`, and we
 *      only ever pass ids that appear in `SyncResponse.accepted` AND were in
 *      the batch we just sent. A timeout, a 500, a truncated body, a lying
 *      server that accepts ids we never sent — all of these leave the record
 *      exactly where it was, and the next attempt re-sends it.
 *   3. Because visits are immutable append-only events keyed by a
 *      device-generated uuid (see lib/store/index.ts), re-sending is harmless.
 *      Retrying forever is therefore always the correct behaviour; we never
 *      have to choose between losing data and corrupting it.
 *   4. Corrections the cloud sends back (`resolved`) are applied as NEW events
 *      via `appendCorrection`, with ids derived from the server's own
 *      timestamp, so applying the same resolution twice is a no-op.
 */

import type { Store, SyncRequest, SyncResponse, SyncState, Visit } from "@/lib/types";
import { appendCorrection, isOnline, subscribeStoreChanges } from "./index";

/* ------------------------------------------------------------------ */
/* Tunables                                                            */
/* ------------------------------------------------------------------ */

/**
 * Where the outbox uploads to.
 *
 * On the web build this is a same-origin path, because the API routes are
 * served by the very same Next.js server.
 *
 * In the Android APK there IS no local server: the app is a static export
 * inside a WebView, so a bare "/api/sync" resolves to nothing and every
 * upload fails silently. The APK is therefore built with
 * NEXT_PUBLIC_SYNC_BASE_URL pointing at the deployed Cloud Run service, and
 * that absolute origin is used instead.
 */
const SYNC_BASE = (process.env.NEXT_PUBLIC_SYNC_BASE_URL ?? "").replace(/\/+$/, "");

export const SYNC_ENDPOINT = `${SYNC_BASE}/api/sync`;

/** Visits per request. Small, because the link is slow and may die. */
const BATCH_SIZE = 25;
/** Per-request timeout. A dead 2G socket must not hang the loop forever. */
const REQUEST_TIMEOUT_MS = 20_000;
/** Healthy heartbeat between attempts when there is something to send. */
const BASE_INTERVAL_MS = 60_000;
/** Backoff ceiling. We keep trying all day; we just stop being eager. */
const MAX_INTERVAL_MS = 15 * 60_000;
/** Idle poll when the outbox is empty — cheap, no network touched. */
const IDLE_INTERVAL_MS = 5 * 60_000;
/** Debounce for focus/online bursts (Android fires several at once). */
const TRIGGER_DEBOUNCE_MS = 1_500;

export interface SyncResult {
  uploaded: number;
  resolved: number;
  error?: string;
}

/* ------------------------------------------------------------------ */
/* Offline-shaped error messages (Sindhi primary, Urdu secondary)      */
/* ------------------------------------------------------------------ */

/**
 * `error` is an opaque machine code, not a UI string — the UI layer owns the
 * wording. Codes are stable so the UI can map them.
 */
export const SYNC_ERRORS = {
  offline: "offline",
  timeout: "timeout",
  network: "network",
  server: "server",
  badResponse: "bad-response",
  /** The server answered, but confirmed nothing — treat it as a failure so
   *  the backoff engages instead of retrying every minute. */
  notAccepted: "not-accepted",
  busy: "busy",
} as const;

export type SyncErrorCode = (typeof SYNC_ERRORS)[keyof typeof SYNC_ERRORS];

/* ------------------------------------------------------------------ */
/* Single-flight guard                                                 */
/* ------------------------------------------------------------------ */

/**
 * At most one sync may be in flight per store. A second caller joins the
 * running promise instead of starting a parallel upload — two concurrent
 * syncs would send the same batch twice and race on markSynced.
 */
const inFlight = new WeakMap<Store, Promise<SyncResult>>();

/* ------------------------------------------------------------------ */
/* Response validation                                                 */
/* ------------------------------------------------------------------ */

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.length > 0);
}

/** Defensive parse. A malformed body must not be able to clear the outbox. */
function parseSyncResponse(body: unknown): SyncResponse | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;

  const accepted = asStringArray(raw.accepted);
  const at = typeof raw.at === "string" && raw.at ? raw.at : new Date().toISOString();

  const resolved: SyncResponse["resolved"] = [];
  if (Array.isArray(raw.resolved)) {
    for (const entry of raw.resolved) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      if (typeof e.visitId !== "string" || !e.visitId) continue;
      if (!Array.isArray(e.readings)) continue;
      const readings = e.readings.filter((r): r is SyncResponse["resolved"][number]["readings"][number] => {
        if (!r || typeof r !== "object") return false;
        const rr = r as Record<string, unknown>;
        return (
          typeof rr.key === "string" &&
          typeof rr.value === "number" &&
          Number.isFinite(rr.value) &&
          typeof rr.unit === "string" &&
          typeof rr.source === "string" &&
          typeof rr.at === "string"
        );
      });
      if (readings.length === 0) continue;
      resolved.push({
        visitId: e.visitId,
        readings,
        note: typeof e.note === "string" ? e.note : "",
      });
    }
  }

  // `accepted` may legitimately be empty (server rejected everything), but a
  // body with neither field present is not a SyncResponse.
  if (!Array.isArray(raw.accepted) && !Array.isArray(raw.resolved)) return null;

  return { accepted, resolved, at };
}

/* ------------------------------------------------------------------ */
/* One sync pass                                                       */
/* ------------------------------------------------------------------ */

async function postBatch(
  lhwId: string,
  visits: Visit[],
  signal: AbortSignal,
): Promise<{ ok: true; response: SyncResponse } | { ok: false; error: SyncErrorCode }> {
  const payload: SyncRequest = { lhwId, visits };

  let res: Response;
  try {
    res = await fetch(SYNC_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal,
      cache: "no-store",
      // No `keepalive`: it caps the body at 64 KB and throws outright above
      // that, which would wedge a batch into failing forever. A wedged batch
      // is the one way this design could actually lose a day of work.
    });
  } catch (err) {
    const aborted =
      signal.aborted || (err instanceof DOMException && err.name === "AbortError");
    return { ok: false, error: aborted ? SYNC_ERRORS.timeout : SYNC_ERRORS.network };
  }

  if (!res.ok) return { ok: false, error: SYNC_ERRORS.server };

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: SYNC_ERRORS.badResponse };
  }

  const parsed = parseSyncResponse(body);
  if (!parsed) return { ok: false, error: SYNC_ERRORS.badResponse };
  return { ok: true, response: parsed };
}

/**
 * Upload the outbox and apply whatever the cloud sends back.
 *
 * Never throws. Returns what happened, including a machine-readable `error`.
 */
export function syncNow(store: Store, lhwId: string): Promise<SyncResult> {
  const running = inFlight.get(store);
  if (running) return running;

  const attempt = runSync(store, lhwId).finally(() => {
    inFlight.delete(store);
  });
  inFlight.set(store, attempt);
  return attempt;
}

async function runSync(store: Store, lhwId: string): Promise<SyncResult> {
  let uploaded = 0;
  let resolvedCount = 0;

  let outbox: Visit[];
  try {
    outbox = await store.outbox();
  } catch {
    // The store degrades rather than throws, but be certain.
    return { uploaded: 0, resolved: 0, error: SYNC_ERRORS.server };
  }

  if (outbox.length === 0) return { uploaded: 0, resolved: 0 };

  // `navigator.onLine === false` is a reliable negative. Skipping the request
  // saves battery and the worker's data bundle; `true` proves nothing, so we
  // still just try.
  if (!isOnline()) return { uploaded: 0, resolved: 0, error: SYNC_ERRORS.offline };

  for (let i = 0; i < outbox.length; i += BATCH_SIZE) {
    const batch = outbox.slice(i, i + BATCH_SIZE);
    const sentIds = new Set(batch.map((v) => v.id));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let outcome: Awaited<ReturnType<typeof postBatch>>;
    try {
      outcome = await postBatch(lhwId, batch, controller.signal);
    } finally {
      clearTimeout(timer);
    }

    if (!outcome.ok) {
      // Stop the pass, keep everything. Whatever was confirmed in earlier
      // batches is already marked; the rest is untouched and will be retried.
      return { uploaded, resolved: resolvedCount, error: outcome.error };
    }

    const { accepted, resolved, at } = outcome.response;

    // ONLY ids we actually sent AND the server named. This intersection is the
    // single gate through which a record may leave the outbox.
    const confirmed = accepted.filter((id) => sentIds.has(id));
    if (confirmed.length > 0) {
      try {
        await store.markSynced(confirmed, at);
        uploaded += confirmed.length;
      } catch {
        // Could not record the confirmation: leave them pending. The server
        // will see them again and ignore the duplicate (immutable events).
      }
    }

    // Deferred photos the cloud re-read. Applied as append-only corrections,
    // born already synced because the cloud is their author.
    for (const entry of resolved) {
      try {
        const event = await appendCorrection(store, entry.visitId, entry.readings, entry.note, {
          at,
          lhwId,
          bornSynced: true,
        });
        if (event) resolvedCount++;
      } catch {
        // A correction we cannot apply now will be re-sent by the cloud, and
        // its id is deterministic, so a later retry lands the same record.
      }
    }
  }

  // The server was reachable and well-behaved but confirmed nothing. Records
  // stay exactly where they are; we just stop being eager about retrying.
  if (uploaded === 0 && resolvedCount === 0) {
    return { uploaded: 0, resolved: 0, error: SYNC_ERRORS.notAccepted };
  }

  return { uploaded, resolved: resolvedCount };
}

/* ------------------------------------------------------------------ */
/* Auto sync                                                           */
/* ------------------------------------------------------------------ */

export interface AutoSyncHandle {
  /** Force an attempt now (e.g. the worker tapped "upload"). */
  syncNow(): Promise<SyncResult>;
  /** Consecutive failures — drives the backoff. */
  failures(): number;
  /** Timestamp of the next scheduled attempt, ms epoch. */
  nextAttemptAt(): number | null;
  stop(): void;
}

interface AutoSyncRunner extends AutoSyncHandle {
  readonly key: string;
  refCount: number;
}

/**
 * Keyed by lhwId so a second `startAutoSync` for the same worker joins the
 * existing loop instead of doubling the listeners and the traffic.
 */
const runners = new Map<string, AutoSyncRunner>();

function backoffDelay(failures: number): number {
  if (failures <= 0) return BASE_INTERVAL_MS;
  const exp = Math.min(BASE_INTERVAL_MS * 2 ** failures, MAX_INTERVAL_MS);
  // Jitter: many phones reconnect at once when a village gets a signal.
  return Math.round(exp * (0.8 + Math.random() * 0.4));
}

/**
 * Start the background uploader.
 *
 * Triggers: the `online` event, app focus / tab becoming visible, store
 * changes (a visit was just completed), and a self-rescheduling timer with
 * exponential backoff capped at 15 minutes.
 *
 * Safe to call twice — the second call returns the same handle. `stop()` is
 * reference-counted, so one caller stopping does not silence another.
 */
export function startAutoSync(store: Store, lhwId: string): AutoSyncHandle {
  const key = lhwId || "anon";

  const existing = runners.get(key);
  if (existing) {
    existing.refCount++;
    return existing;
  }

  // SSR / non-browser: hand back an inert handle rather than crash on `window`.
  if (typeof window === "undefined") {
    const inert: AutoSyncHandle = {
      syncNow: () => Promise.resolve({ uploaded: 0, resolved: 0, error: SYNC_ERRORS.offline }),
      failures: () => 0,
      nextAttemptAt: () => null,
      stop: () => {},
    };
    return inert;
  }

  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let nextAt: number | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    nextAt = null;
  };

  const schedule = (delay: number) => {
    if (stopped) return;
    clearTimer();
    nextAt = Date.now() + delay;
    timer = setTimeout(() => {
      timer = null;
      nextAt = null;
      void attempt("timer");
    }, delay);
  };

  const attempt = async (reason: string): Promise<SyncResult> => {
    if (stopped) return { uploaded: 0, resolved: 0, error: SYNC_ERRORS.busy };

    // Nothing to send: do not open a socket at all.
    let pending = 0;
    try {
      pending = (await store.syncState()).pending;
    } catch {
      pending = 0;
    }
    if (pending === 0) {
      failures = 0;
      schedule(IDLE_INTERVAL_MS);
      return { uploaded: 0, resolved: 0 };
    }

    const result = await syncNow(store, lhwId);

    if (result.error && result.uploaded === 0) {
      failures = Math.min(failures + 1, 12);
    } else {
      failures = 0;
    }

    if (stopped) return result;

    // Still something left? Come back sooner on success, backed off on failure.
    let remaining = 0;
    try {
      remaining = (await store.syncState()).pending;
    } catch {
      remaining = 0;
    }

    if (remaining === 0) schedule(IDLE_INTERVAL_MS);
    else if (result.error) schedule(backoffDelay(failures));
    else schedule(BASE_INTERVAL_MS);

    void reason;
    return result;
  };

  /** Coalesce the burst of events Android fires on reconnect/resume. */
  const trigger = (reason: string) => {
    if (stopped) return;
    if (debounce !== null) return;
    debounce = setTimeout(() => {
      debounce = null;
      void attempt(reason);
    }, TRIGGER_DEBOUNCE_MS);
  };

  const onOnline = () => {
    failures = 0; // a fresh connection deserves a fresh chance
    trigger("online");
  };
  const onFocus = () => trigger("focus");
  const onVisible = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      trigger("visible");
    }
  };

  window.addEventListener("online", onOnline);
  window.addEventListener("focus", onFocus);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisible);
  }

  // A completed visit should go out as soon as there is any signal.
  const unsubscribeStore = subscribeStoreChanges(() => trigger("store"));

  const runner: AutoSyncRunner = {
    key,
    refCount: 1,
    syncNow: () => attempt("manual"),
    failures: () => failures,
    nextAttemptAt: () => nextAt,
    stop() {
      runner.refCount--;
      if (runner.refCount > 0) return;
      stopped = true;
      clearTimer();
      if (debounce !== null) {
        clearTimeout(debounce);
        debounce = null;
      }
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
      unsubscribeStore();
      runners.delete(key);
    },
  };

  runners.set(key, runner);

  // First attempt shortly after start, so app launch is not blocked on it.
  schedule(2_000);

  return runner;
}

/** Stop every auto-sync loop (app teardown / tests). */
export function stopAllAutoSync(): void {
  for (const runner of Array.from(runners.values())) {
    runner.refCount = 1;
    runner.stop();
  }
  runners.clear();
}

/* ------------------------------------------------------------------ */
/* Sync state watching                                                 */
/* ------------------------------------------------------------------ */

function sameState(a: SyncState | null, b: SyncState): boolean {
  return (
    a !== null && a.pending === b.pending && a.lastSyncAt === b.lastSyncAt && a.online === b.online
  );
}

/**
 * Report `SyncState` whenever it changes, so the UI can show the pending count
 * without polling the database on every render.
 *
 * Fires once immediately, then on store writes, on online/offline, on app
 * focus, and on a slow safety poll (another tab may have synced our records).
 * Returns an unsubscribe function.
 */
export function watchSyncState(store: Store, cb: (state: SyncState) => void): () => void {
  let stopped = false;
  let last: SyncState | null = null;
  let scheduled: ReturnType<typeof setTimeout> | null = null;

  const emit = async () => {
    if (stopped) return;
    let state: SyncState;
    try {
      state = await store.syncState();
    } catch {
      return;
    }
    if (stopped || sameState(last, state)) return;
    last = state;
    try {
      cb(state);
    } catch {
      // A throwing consumer must not kill the watcher.
    }
  };

  /** Coalesce bursts (a visit write touches the store several times). */
  const bump = () => {
    if (stopped || scheduled !== null) return;
    scheduled = setTimeout(() => {
      scheduled = null;
      void emit();
    }, 120);
  };

  void emit();

  const unsubscribeStore = subscribeStoreChanges(bump);

  let poll: ReturnType<typeof setInterval> | null = null;
  const onConnectivity = () => bump();
  const onVisible = () => bump();

  if (typeof window !== "undefined") {
    window.addEventListener("online", onConnectivity);
    window.addEventListener("offline", onConnectivity);
    window.addEventListener("focus", onVisible);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    poll = setInterval(bump, 15_000);
  }

  return () => {
    stopped = true;
    if (scheduled !== null) clearTimeout(scheduled);
    unsubscribeStore();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onConnectivity);
      window.removeEventListener("offline", onConnectivity);
      window.removeEventListener("focus", onVisible);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    }
    if (poll !== null) clearInterval(poll);
  };
}
