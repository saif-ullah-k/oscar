/**
 * Bina Net — offline store (IndexedDB).
 *
 * ============================================================================
 * THE CENTRAL DESIGN RULE: VISITS ARE APPEND-ONLY EVENTS, NOT MUTABLE ROWS.
 * ============================================================================
 *
 * A Lady Health Worker works all day with no signal. Offline is the normal
 * operating state, so the device — not the server — is where a visit is born
 * and where it is authoritative. The usual way offline-first apps fail is the
 * merge conflict: the phone edited row X, the server also edited row X, and
 * now somebody has to guess which clinical number is the real one. Guessing
 * about a MUAC reading is not acceptable.
 *
 * So we remove the possibility instead of handling it:
 *
 *   1. A visit with `status: "draft"` is still being captured. It is the only
 *      thing that may be overwritten, and only by the device that owns it.
 *   2. The moment a visit becomes `status: "complete"` it is FROZEN. It is a
 *      historical fact: "at 10:42 this worker measured 10.8 cm on this child".
 *      Facts do not change. `putVisit` REJECTS any write that would alter a
 *      completed visit (see `assertAppendOnly` below) by throwing
 *      `AppendOnlyError`.
 *   3. A correction — including the cloud re-reading a photo the on-device OCR
 *      deferred on — is NOT an edit. It is a NEW event that points back at the
 *      original via `intake.corrects` (see `appendCorrection`). History is
 *      additive; the record of what the worker originally saw survives, which
 *      is also what an audit of a referral decision needs.
 *   4. Therefore sync is a set-union of immutable events keyed by a
 *      device-generated uuid. Union has no conflicts. Re-uploading an event the
 *      server already has is a no-op, which is why retrying forever is safe.
 *
 * `syncedAt` is the single exception, and it is bookkeeping rather than
 * content: it is written exactly once, by `markSynced`, after the server has
 * confirmed that id. It is never cleared and never changed.
 *
 * ============================================================================
 * SECOND RULE: THE STORE MAY NEVER CRASH THE APP.
 * ============================================================================
 *
 * Private browsing, blocked storage, a full disk, Android killing the tab
 * mid-transaction — IndexedDB can fail at any call. Every access is wrapped in
 * try/catch and the store degrades to an in-memory backend instead of throwing
 * up a stack trace in a village with no signal. A degraded store is a bad day;
 * a white screen is a lost visit.
 */

import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Reading, Store, StoredPhoto, SyncState, Visit } from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

export const DB_NAME = "binanet";
export const DB_VERSION = 1;

const VISITS = "visits" as const;
const PHOTOS = "photos" as const;
const META = "meta" as const;

const META_LAST_SYNC = "lastSyncAt";
const META_SEEDED = "seeded";
const META_DEGRADED = "degradedAt";

/** `intake` key that links a correction event back to the event it corrects. */
export const CORRECTS_KEY = "corrects";
/** `intake` key marking an event as a correction rather than a field visit. */
export const CORRECTION_KEY = "correction";
/** `intake` key marking a record as demo/seed data. */
export const SEED_KEY = "_seed";

/* ------------------------------------------------------------------ */
/* Row shape                                                           */
/* ------------------------------------------------------------------ */

/**
 * What actually lands in IndexedDB.
 *
 * `_pending` exists because of an IndexedDB detail that matters here:
 * a record whose indexed key path is `undefined` is simply absent from that
 * index. `syncedAt` is undefined exactly for the records the outbox is about,
 * so an index on `syncedAt` alone can never list them. We therefore persist a
 * derived flag and index `[_pending, startedAt]`, which makes `outbox()` a
 * single bounded cursor read already ordered oldest-first — no table scan, no
 * in-memory filter. The `by-synced` index is kept as well, for "what did we
 * upload and when".
 *
 *   SYNC_DRAFT (0)  still being captured. NOT uploadable: a draft that the
 *                   server accepted would come back marked synced, and the
 *                   append-only rule would then refuse to let the worker
 *                   finish her own visit. Drafts stay on the device.
 *   SYNC_PENDING (1) complete and unsent — this, and only this, is the outbox.
 *   SYNC_DONE (2)    the server has confirmed this id.
 *
 * `_pending` is derived state, never clinical content, and is stripped on read
 * so callers only ever see a clean `Visit` from `lib/types.ts`.
 */
const SYNC_DRAFT = 0;
const SYNC_PENDING = 1;
const SYNC_DONE = 2;

type SyncFlag = typeof SYNC_DRAFT | typeof SYNC_PENDING | typeof SYNC_DONE;

type VisitRow = Visit & { _pending: SyncFlag };

type MetaValue = string | number | boolean | null;

interface BinaNetDB extends DBSchema {
  visits: {
    key: string;
    value: VisitRow;
    indexes: {
      "by-pending": [number, string];
      "by-synced": string;
      "by-started": string;
      "by-household": string;
    };
  };
  photos: {
    key: string;
    value: StoredPhoto;
    indexes: { "by-visit": string };
  };
  meta: {
    key: string;
    value: MetaValue;
  };
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

/** Thrown when a write would mutate a completed (frozen) visit. */
export class AppendOnlyError extends Error {
  readonly visitId: string;
  constructor(visitId: string, detail: string) {
    super(
      `Append-only violation on visit ${visitId}: ${detail}. ` +
        `A completed visit is immutable — append a correction event with ` +
        `appendCorrection() instead of editing it.`,
    );
    this.name = "AppendOnlyError";
    this.visitId = visitId;
  }
}

/* ------------------------------------------------------------------ */
/* Change notification (so sync/UI can react without polling)          */
/* ------------------------------------------------------------------ */

type ChangeListener = () => void;
const listeners = new Set<ChangeListener>();

/** Subscribe to "something in the store changed". Returns an unsubscribe fn. */
export function subscribeStoreChanges(cb: ChangeListener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notifyChanged(): void {
  for (const cb of Array.from(listeners)) {
    try {
      cb();
    } catch {
      // A broken listener must never break a write.
    }
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function nowIso(): string {
  return new Date().toISOString();
}

function warn(where: string, err: unknown): void {
  if (typeof console !== "undefined") {
    console.warn(`[binanet/store] ${where}:`, err);
  }
}

/** Crypto-grade id when available, with a usable fallback. */
export function newId(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
    if (c && typeof c.getRandomValues === "function") {
      const b = new Uint8Array(16);
      c.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  } catch {
    // fall through
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Small deterministic hash — used only to make correction ids reproducible. */
function shortHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = (h1 ^ c) * 16777619;
    h2 = (h2 + c * 31 + ((h2 << 5) | 0)) | 0;
    h1 = h1 >>> 0;
  }
  return (
    (h1 >>> 0).toString(36).padStart(7, "0") +
    (h2 >>> 0).toString(36).padStart(7, "0")
  ).slice(0, 12);
}

/** Stable, key-sorted JSON so two logically equal visits compare equal. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(src).sort()) {
      if (src[k] === undefined) continue;
      out[k] = canonical(src[k]);
    }
    return out;
  }
  return value;
}

/** Content identity, ignoring sync bookkeeping and internal fields. */
function contentKey(v: Visit | VisitRow): string {
  const copy = { ...(v as unknown as Record<string, unknown>) };
  delete copy._pending;
  delete copy.syncedAt;
  try {
    return JSON.stringify(canonical(copy));
  } catch {
    // Unserialisable content (shouldn't happen for Visit) — treat as unique.
    return `unserialisable:${Math.random()}`;
  }
}

function toRow(v: Visit): VisitRow {
  const row = { ...v } as VisitRow;
  row._pending = v.syncedAt
    ? SYNC_DONE
    : v.status === "complete"
      ? SYNC_PENDING
      : SYNC_DRAFT;
  return row;
}

function toVisit(row: VisitRow | undefined): Visit | null {
  if (!row) return null;
  const copy = { ...(row as unknown as Record<string, unknown>) };
  delete copy._pending;
  return copy as unknown as Visit;
}

/* ------------------------------------------------------------------ */
/* The append-only guard                                               */
/* ------------------------------------------------------------------ */

type GuardResult =
  | { action: "write"; row: VisitRow }
  | { action: "noop" };

/**
 * Enforces rule 2 and rule 3 from the header comment.
 *
 * - no existing record                  -> write
 * - existing draft                      -> write (capture in progress)
 * - existing complete, same content     -> no-op (an idempotent retry, not an
 *                                          edit; keeps any stored `syncedAt`)
 * - existing complete, different content -> AppendOnlyError
 * - a write that would clear `syncedAt`  -> AppendOnlyError
 */
function assertAppendOnly(incoming: Visit, existing: VisitRow | undefined): GuardResult {
  if (!incoming || typeof incoming.id !== "string" || incoming.id.length === 0) {
    throw new TypeError("[binanet/store] putVisit requires a visit with an id");
  }

  if (!existing) {
    const row = toRow(normalise(incoming, undefined));
    return { action: "write", row };
  }

  // `syncedAt` is write-once. It may be added by markSynced, never removed.
  const normalised = normalise(incoming, existing);

  if (existing.status === "complete") {
    if (contentKey(normalised) === contentKey(existing)) {
      // Same event, written again (retry, replay, re-seed). Not a mutation.
      return { action: "noop" };
    }
    throw new AppendOnlyError(
      incoming.id,
      existing.syncedAt
        ? "the visit is complete and already uploaded"
        : "the visit is complete and therefore frozen",
    );
  }

  if (existing.syncedAt && !normalised.syncedAt) {
    throw new AppendOnlyError(incoming.id, "a write may not clear syncedAt");
  }

  return { action: "write", row: toRow(normalised) };
}

/**
 * Fill in the bookkeeping a frozen record needs, without inventing clinical
 * content: a completed visit must carry a `completedAt`, and a stored
 * `syncedAt` is never dropped by a later write.
 */
function normalise(incoming: Visit, existing: VisitRow | undefined): Visit {
  const out: Visit = { ...incoming };
  if (out.status === "complete" && !out.completedAt) {
    out.completedAt = existing?.completedAt ?? nowIso();
  }
  if (!out.syncedAt && existing?.syncedAt) {
    out.syncedAt = existing.syncedAt;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Backends                                                            */
/* ------------------------------------------------------------------ */

interface Backend {
  readonly kind: "idb" | "memory";
  putVisitRow(row: VisitRow): Promise<void>;
  getVisitRow(id: string): Promise<VisitRow | undefined>;
  listNewest(limit: number): Promise<VisitRow[]>;
  pendingRows(limit: number): Promise<VisitRow[]>;
  pendingCount(): Promise<number>;
  /** Stamps syncedAt on ids that exist and are not stamped yet. */
  stampSynced(ids: string[], at: string): Promise<number>;
  putPhotoRow(p: StoredPhoto): Promise<void>;
  getPhotoRow(id: string): Promise<StoredPhoto | undefined>;
  getMeta(key: string): Promise<MetaValue | undefined>;
  setMeta(key: string, value: MetaValue): Promise<void>;
  /** Everything we hold, for a one-way migration into the memory backend. */
  dump(): Promise<{ visits: VisitRow[]; photos: StoredPhoto[]; meta: Array<[string, MetaValue]> }>;
}

/* ---------------------------- memory ------------------------------ */

function createMemoryBackend(): Backend {
  const visits = new Map<string, VisitRow>();
  const photos = new Map<string, StoredPhoto>();
  const meta = new Map<string, MetaValue>();

  const byStartedDesc = (a: VisitRow, b: VisitRow) =>
    (b.startedAt ?? "").localeCompare(a.startedAt ?? "");
  const byStartedAsc = (a: VisitRow, b: VisitRow) =>
    (a.startedAt ?? "").localeCompare(b.startedAt ?? "");

  return {
    kind: "memory",
    async putVisitRow(row) {
      visits.set(row.id, { ...row });
    },
    async getVisitRow(id) {
      const r = visits.get(id);
      return r ? { ...r } : undefined;
    },
    async listNewest(limit) {
      return Array.from(visits.values()).sort(byStartedDesc).slice(0, limit);
    },
    async pendingRows(limit) {
      return Array.from(visits.values())
        .filter((v) => v._pending === SYNC_PENDING)
        .sort(byStartedAsc)
        .slice(0, limit);
    },
    async pendingCount() {
      let n = 0;
      for (const v of visits.values()) if (v._pending === SYNC_PENDING) n++;
      return n;
    },
    async stampSynced(ids, at) {
      let n = 0;
      for (const id of ids) {
        const row = visits.get(id);
        // Never stamp a draft: it was never sent, so a response naming it is
        // wrong, and stamping it would freeze a visit still being captured.
        if (!row || row.syncedAt || row.status !== "complete") continue;
        visits.set(id, { ...row, syncedAt: at, _pending: SYNC_DONE });
        n++;
      }
      return n;
    },
    async putPhotoRow(p) {
      photos.set(p.id, p);
    },
    async getPhotoRow(id) {
      return photos.get(id);
    },
    async getMeta(key) {
      return meta.get(key);
    },
    async setMeta(key, value) {
      meta.set(key, value);
    },
    async dump() {
      return {
        visits: Array.from(visits.values()),
        photos: Array.from(photos.values()),
        meta: Array.from(meta.entries()),
      };
    },
  };
}

/* ------------------------------ idb -------------------------------- */

function idbAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    // Some privacy modes throw on merely touching the property.
    return false;
  }
}

async function openIdb(): Promise<IDBPDatabase<BinaNetDB>> {
  return openDB<BinaNetDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(VISITS)) {
        const s = db.createObjectStore(VISITS, { keyPath: "id" });
        // See the VisitRow comment: the compound index is what makes
        // outbox() cheap *and* correctly ordered.
        s.createIndex("by-pending", ["_pending", "startedAt"]);
        s.createIndex("by-synced", "syncedAt");
        s.createIndex("by-started", "startedAt");
        s.createIndex("by-household", "household");
      }
      if (!db.objectStoreNames.contains(PHOTOS)) {
        const p = db.createObjectStore(PHOTOS, { keyPath: "id" });
        p.createIndex("by-visit", "visitId");
      }
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META);
      }
    },
    blocked() {
      warn("open", "another tab is holding an older version open");
    },
    blocking() {
      // A newer version wants to upgrade: let go rather than deadlock.
      warn("open", "closing connection so a newer version can upgrade");
      void closeIdb();
    },
    terminated() {
      warn("open", "connection terminated by the browser; will reopen on demand");
      dbPromise = null;
    },
  });
}

let dbPromise: Promise<IDBPDatabase<BinaNetDB>> | null = null;

function db(): Promise<IDBPDatabase<BinaNetDB>> {
  if (!dbPromise) {
    dbPromise = openIdb().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

async function closeIdb(): Promise<void> {
  const p = dbPromise;
  dbPromise = null;
  if (!p) return;
  try {
    (await p).close();
  } catch {
    // already gone
  }
}

/**
 * The outbox slice of the `by-pending` index: exactly the complete, unsent
 * visits, ordered by `startedAt`. ISO timestamps are all ASCII, so "" and
 * "￿" bound the whole range.
 */
const PENDING_RANGE = () =>
  IDBKeyRange.bound([SYNC_PENDING, ""], [SYNC_PENDING, "￿"]);

function createIdbBackend(): Backend {
  return {
    kind: "idb",
    async putVisitRow(row) {
      await (await db()).put(VISITS, row);
    },
    async getVisitRow(id) {
      return (await db()).get(VISITS, id);
    },
    async listNewest(limit) {
      const conn = await db();
      const out: VisitRow[] = [];
      let cursor = await conn
        .transaction(VISITS, "readonly")
        .store.index("by-started")
        .openCursor(null, "prev");
      while (cursor && out.length < limit) {
        out.push(cursor.value);
        cursor = await cursor.continue();
      }
      return out;
    },
    async pendingRows(limit) {
      const conn = await db();
      const out: VisitRow[] = [];
      let cursor = await conn
        .transaction(VISITS, "readonly")
        .store.index("by-pending")
        .openCursor(PENDING_RANGE(), "next"); // oldest first
      while (cursor && out.length < limit) {
        out.push(cursor.value);
        cursor = await cursor.continue();
      }
      return out;
    },
    async pendingCount() {
      const conn = await db();
      return conn.countFromIndex(VISITS, "by-pending", PENDING_RANGE());
    },
    async stampSynced(ids, at) {
      if (ids.length === 0) return 0;
      const conn = await db();
      // One transaction: either the whole batch is marked or none of it is.
      const tx = conn.transaction(VISITS, "readwrite");
      let n = 0;
      for (const id of ids) {
        const row = await tx.store.get(id);
        if (!row || row.syncedAt || row.status !== "complete") continue;
        await tx.store.put({ ...row, syncedAt: at, _pending: SYNC_DONE });
        n++;
      }
      await tx.done;
      return n;
    },
    async putPhotoRow(p) {
      await (await db()).put(PHOTOS, p);
    },
    async getPhotoRow(id) {
      return (await db()).get(PHOTOS, id);
    },
    async getMeta(key) {
      return (await db()).get(META, key);
    },
    async setMeta(key, value) {
      await (await db()).put(META, value, key);
    },
    async dump() {
      const conn = await db();
      const [visits, photos, metaKeys] = await Promise.all([
        conn.getAll(VISITS),
        conn.getAll(PHOTOS),
        conn.getAllKeys(META),
      ]);
      const meta: Array<[string, MetaValue]> = [];
      for (const k of metaKeys) {
        const v = await conn.get(META, k);
        if (v !== undefined) meta.push([String(k), v]);
      }
      return { visits, photos, meta };
    },
  };
}

/* ------------------------------------------------------------------ */
/* The Store                                                           */
/* ------------------------------------------------------------------ */

export interface BinaNetStore extends Store {
  /** Which backend is live. "memory" means storage was unavailable. */
  readonly backend: "idb" | "memory";
  /** True when we fell back to memory — the UI may warn the worker. */
  degraded(): boolean;
  /** Metadata escape hatch (used by seed.ts and sync.ts). */
  getMeta(key: string): Promise<MetaValue | undefined>;
  setMeta(key: string, value: MetaValue): Promise<void>;
}

class BinaNetStoreImpl implements BinaNetStore {
  private active: Backend;
  private readonly memory: Backend;
  private initPromise: Promise<void> | null = null;
  private fellBack = false;

  constructor() {
    this.memory = createMemoryBackend();
    this.active = this.memory; // replaced by init() when IndexedDB works
  }

  get backend(): "idb" | "memory" {
    return this.active.kind;
  }

  degraded(): boolean {
    return this.fellBack || this.active.kind === "memory";
  }

  /** Idempotent, concurrency-safe, and never rejects. */
  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        if (!idbAvailable()) {
          warn("init", "IndexedDB unavailable — running in memory only");
          this.fellBack = true;
          this.active = this.memory;
          return;
        }
        try {
          const backend = createIdbBackend();
          await db(); // force the open so a failure surfaces here
          this.active = backend;
        } catch (err) {
          warn("init", err);
          await this.degrade(err);
        }
      })();
    }
    return this.initPromise;
  }

  private async ready(): Promise<Backend> {
    await this.init();
    return this.active;
  }

  /**
   * Last-resort fallback. We copy whatever IndexedDB will still hand us into
   * the memory backend so the session keeps working, then stop touching
   * IndexedDB. Data already on disk is NOT deleted — a later session (or a
   * browser in a better mood) can still read and upload it.
   */
  private async degrade(err: unknown): Promise<void> {
    if (this.fellBack) return;
    this.fellBack = true;
    warn("degrade", err);
    const previous = this.active;
    this.active = this.memory;
    if (previous.kind === "idb") {
      try {
        const snapshot = await previous.dump();
        for (const v of snapshot.visits) await this.memory.putVisitRow(v);
        for (const p of snapshot.photos) await this.memory.putPhotoRow(p);
        for (const [k, val] of snapshot.meta) await this.memory.setMeta(k, val);
      } catch {
        // Nothing recoverable. Carry on with an empty memory store.
      }
      await closeIdb();
    }
    try {
      await this.memory.setMeta(META_DEGRADED, nowIso());
    } catch {
      // ignore
    }
  }

  /** Runs an operation, degrading to memory rather than throwing at the UI. */
  private async guarded<T>(
    where: string,
    op: (b: Backend) => Promise<T>,
    fallback: (b: Backend) => Promise<T>,
  ): Promise<T> {
    const backend = await this.ready();
    try {
      return await op(backend);
    } catch (err) {
      warn(where, err);
      await this.degrade(err);
      try {
        return await fallback(this.memory);
      } catch (inner) {
        warn(`${where} (memory fallback)`, inner);
        throw inner;
      }
    }
  }

  /* ---------------------------- visits ---------------------------- */

  async putVisit(v: Visit): Promise<void> {
    const backend = await this.ready();

    // Read-then-guard-then-write. The guard throws AppendOnlyError for a
    // mutation attempt, and that error is deliberately NOT swallowed: it is a
    // programming error in a caller, not a storage failure.
    let existing: VisitRow | undefined;
    try {
      existing = await backend.getVisitRow(v.id);
    } catch (err) {
      warn("putVisit/read", err);
      await this.degrade(err);
      existing = await this.memory.getVisitRow(v.id);
    }

    const verdict = assertAppendOnly(v, existing);
    if (verdict.action === "noop") return;

    await this.guarded(
      "putVisit",
      (b) => b.putVisitRow(verdict.row),
      (b) => b.putVisitRow(verdict.row),
    );
    notifyChanged();
  }

  async getVisit(id: string): Promise<Visit | null> {
    const row = await this.guarded(
      "getVisit",
      (b) => b.getVisitRow(id),
      (b) => b.getVisitRow(id),
    );
    return toVisit(row);
  }

  async listVisits(limit = 50): Promise<Visit[]> {
    const rows = await this.guarded(
      "listVisits",
      (b) => b.listNewest(limit),
      (b) => b.listNewest(limit),
    );
    return rows.map((r) => toVisit(r) as Visit);
  }

  /**
   * Completed, not-yet-uploaded visits, oldest first — a bounded read of the
   * by-pending index. Drafts are excluded on purpose: see SYNC_DRAFT.
   */
  async outbox(): Promise<Visit[]> {
    const rows = await this.guarded(
      "outbox",
      (b) => b.pendingRows(OUTBOX_MAX),
      (b) => b.pendingRows(OUTBOX_MAX),
    );
    return rows.map((r) => toVisit(r) as Visit);
  }

  /**
   * The ONLY place `syncedAt` is written. Called with the ids the server
   * explicitly confirmed, never with "everything we sent".
   */
  async markSynced(ids: string[], at: string): Promise<void> {
    const clean = Array.from(new Set(ids.filter((i) => typeof i === "string" && i)));
    if (clean.length === 0) return;
    const stamped = await this.guarded(
      "markSynced",
      (b) => b.stampSynced(clean, at),
      (b) => b.stampSynced(clean, at),
    );
    await this.setMeta(META_LAST_SYNC, at);
    if (stamped > 0) notifyChanged();
  }

  /* ---------------------------- photos ---------------------------- */

  async putPhoto(p: StoredPhoto): Promise<void> {
    await this.guarded(
      "putPhoto",
      (b) => b.putPhotoRow(p),
      (b) => b.putPhotoRow(p),
    );
  }

  async getPhoto(id: string): Promise<StoredPhoto | null> {
    const row = await this.guarded(
      "getPhoto",
      (b) => b.getPhotoRow(id),
      (b) => b.getPhotoRow(id),
    );
    return row ?? null;
  }

  /* ----------------------------- state ---------------------------- */

  async syncState(): Promise<SyncState> {
    const pending = await this.guarded(
      "syncState/pending",
      (b) => b.pendingCount(),
      (b) => b.pendingCount(),
    ).catch(() => 0);

    const last = await this.getMeta(META_LAST_SYNC);

    return {
      pending,
      lastSyncAt: typeof last === "string" ? last : null,
      online: isOnline(),
    };
  }

  async getMeta(key: string): Promise<MetaValue | undefined> {
    try {
      return await this.guarded(
        "getMeta",
        (b) => b.getMeta(key),
        (b) => b.getMeta(key),
      );
    } catch {
      return undefined;
    }
  }

  async setMeta(key: string, value: MetaValue): Promise<void> {
    try {
      await this.guarded(
        "setMeta",
        (b) => b.setMeta(key, value),
        (b) => b.setMeta(key, value),
      );
    } catch {
      // Metadata is a convenience; losing it must not fail a visit.
    }
  }
}

/** Hard ceiling on one outbox read, so a huge backlog cannot stall the UI. */
export const OUTBOX_MAX = 500;

export function isOnline(): boolean {
  try {
    return typeof navigator === "undefined" ? true : navigator.onLine !== false;
  } catch {
    return true;
  }
}

/* ------------------------------------------------------------------ */
/* Singleton                                                           */
/* ------------------------------------------------------------------ */

let singleton: BinaNetStoreImpl | null = null;

/** The app's store. Safe to call anywhere, including during render. */
export function getStore(): BinaNetStore {
  if (!singleton) singleton = new BinaNetStoreImpl();
  return singleton;
}

/** `getStore()` plus a completed `init()`. */
export async function openStore(): Promise<BinaNetStore> {
  const s = getStore();
  await s.init();
  return s;
}

/** Test/dev helper: forget the singleton and close IndexedDB. */
export async function resetStoreForTests(): Promise<void> {
  singleton = null;
  await closeIdb();
}

/* ------------------------------------------------------------------ */
/* Corrections — the append-only way to change a frozen fact           */
/* ------------------------------------------------------------------ */

/** True when this visit is a correction event rather than a field visit. */
export function isCorrection(v: Visit): boolean {
  return v.intake?.[CORRECTION_KEY] === true || typeof v.intake?.[CORRECTS_KEY] === "string";
}

/** The id of the visit this event corrects, if any. */
export function correctsId(v: Visit): string | null {
  const id = v.intake?.[CORRECTS_KEY];
  return typeof id === "string" && id.length > 0 ? id : null;
}

/** True when this record is seed/demo data. */
export function isSeeded(v: Visit): boolean {
  return v.intake?.[SEED_KEY] === true;
}

/**
 * Deterministic id for a correction, so applying the same server resolution
 * twice writes the same record instead of a duplicate. Combined with the
 * "same content is a no-op" rule in `assertAppendOnly`, re-applying a
 * resolution is free — which is what makes the sync retry loop safe.
 */
export function correctionId(visitId: string, at: string, note: string, readings: Reading[]): string {
  let payload = "";
  try {
    payload = JSON.stringify(canonical(readings));
  } catch {
    payload = String(readings.length);
  }
  return `${visitId}~fix-${shortHash(`${at}|${note}|${payload}`)}`;
}

export interface CorrectionOptions {
  /** Server/author timestamp. Defaults to now. Part of the id, so pass the
   *  server's `at` to make the write idempotent. */
  at?: string;
  /** Who produced the correction. Defaults to the original visit's lhwId. */
  lhwId?: string;
  /** Set when the correction is already known to the cloud (the usual case:
   *  the cloud re-read a deferred photo). Such an event is born synced and
   *  never enters the outbox, so we do not upload the server its own data. */
  bornSynced?: boolean;
}

/**
 * Appends a correction. This is the ONLY sanctioned way to change what the
 * record says about a patient after the visit was completed.
 *
 * The original is left exactly as the worker recorded it. The correction is a
 * new, separate, immutable event that points at it via `intake.corrects`, so
 * the full chain — what the phone read, what the cloud later read — stays
 * auditable. Returns the new event, or null if the original is unknown.
 */
export async function appendCorrection(
  store: Store,
  visitId: string,
  readings: Reading[],
  note: string,
  opts: CorrectionOptions = {},
): Promise<Visit | null> {
  const original = await store.getVisit(visitId);
  if (!original) return null;

  const at = opts.at ?? nowIso();
  const id = correctionId(visitId, at, note, readings);

  const correction: Visit = {
    id,
    kind: original.kind,
    household: original.household,
    patientName: original.patientName,
    ageMonths: original.ageMonths,
    gestationWeeks: original.gestationWeeks,
    transcript: note,
    intake: {
      [CORRECTION_KEY]: true,
      [CORRECTS_KEY]: visitId,
      note,
      ...(original.intake?.[SEED_KEY] === true ? { [SEED_KEY]: true } : {}),
    },
    readings,
    answers: [],
    // Classification is deterministic and lives in lib/protocol. The store
    // records the new evidence; it does not decide what it means.
    guidance: null,
    status: "complete",
    lhwId: opts.lhwId ?? original.lhwId,
    startedAt: at,
    completedAt: at,
    ...(opts.bornSynced ? { syncedAt: at } : {}),
  };

  await store.putVisit(correction);
  return correction;
}

/**
 * Event-sourcing fold: the current view of a visit, given its corrections.
 * Readings are merged by `key`, later events winning; the base event is never
 * modified. Purely a storage-layer projection — no clinical interpretation.
 */
export function foldCorrections(base: Visit, corrections: Visit[]): Visit {
  const ordered = corrections
    .filter((c) => correctsId(c) === base.id)
    .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""));
  if (ordered.length === 0) return base;

  const byKey = new Map<string, Reading>();
  for (const r of base.readings) byKey.set(r.key, r);
  for (const c of ordered) for (const r of c.readings) byKey.set(r.key, r);

  return {
    ...base,
    readings: Array.from(byKey.values()),
    // A correction that supplies the deferred reading clears the deferral.
    deferred: undefined,
  };
}

/** Convenience: a visit plus every correction we hold for it. */
export async function getVisitChain(store: Store, visitId: string): Promise<Visit[] | null> {
  const base = await store.getVisit(visitId);
  if (!base) return null;
  const all = await store.listVisits(OUTBOX_MAX);
  return [base, ...all.filter((v) => correctsId(v) === visitId)];
}

export { META_LAST_SYNC, META_SEEDED, META_DEGRADED };
export type { MetaValue, VisitRow };
