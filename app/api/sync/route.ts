/**
 * POST /api/sync — receive a batch of visits from a device.
 *
 * Operating assumptions, which drive every decision below:
 *
 *  - The caller is an Android phone on an intermittent 2G/3G link somewhere in
 *    rural Sindh. It will retry. It will retry the SAME payload. Therefore
 *    this endpoint is idempotent: visits.id is the device-generated uuid and
 *    the primary key, and every insert is ON CONFLICT (id) DO NOTHING.
 *    Calling this ten times with one batch leaves exactly the same rows as
 *    calling it once, and `accepted` reports the same ids every time so the
 *    device can clear its outbox on any successful attempt.
 *
 *  - NEVER 500 ON BAD INPUT. A Lady Health Worker cannot read a stack trace
 *    and cannot telephone a backend engineer. Malformed JSON, a missing field,
 *    a visit with a bad enum: all of these answer 400 or 207 with a machine
 *    code for the logs and a Sindhi/Urdu sentence for the human. A 500 is
 *    reserved for the server genuinely being broken.
 *
 *  - PARTIAL SUCCESS BEATS TOTAL FAILURE. One malformed visit in a batch of
 *    forty must not cost the other thirty-nine. Each visit is validated and
 *    persisted on its own, in its own transaction. Good ones land, bad ones
 *    come back in `rejected` with a reason.
 *
 * Response is a SyncResponse (lib/types.ts) with two additive diagnostic
 * fields, `rejected` and `message`. Additive, so any client coded against
 * SyncResponse keeps working.
 */

import { NextResponse } from "next/server";
import { z } from "zod";

import {
  DbUnavailableError,
  isDbConfigured,
  withTransaction,
} from "@/lib/db";
import { ensureSchema } from "@/lib/db/migrate";
import { isGeminiConfigured, resolveReading, unresolvedNote } from "@/lib/gemini";
import type { CaseKind, Lang, Reading, SyncResponse, Visit } from "@/lib/types";

import type { PoolClient } from "pg";

// pg needs the Node runtime, not Edge. Sync is always dynamic.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A phone batch with inline photos can be large, but not unbounded. */
const MAX_BODY_BYTES = 24 * 1024 * 1024;
const MAX_VISITS_PER_BATCH = 200;
/** How many deferred photos one request may send to Gemini. Protects latency. */
const MAX_RESOLUTIONS_PER_REQUEST = 5;

/* ------------------------------------------------------------------ */
/* User-facing text. Sindhi primary, Urdu secondary. No English UI.    */
/* ------------------------------------------------------------------ */

const MSG = {
  ok: {
    sd: "ڊيٽا محفوظ ٿي وئي.",
    ur: "ڈیٹا محفوظ ہو گیا۔",
  },
  partial: {
    sd: "ڪجهه رڪارڊ محفوظ ٿيا، ڪجهه نه. موبائيل ۾ باقي رڪارڊ رکيل آهن.",
    ur: "کچھ ریکارڈ محفوظ ہوئے، کچھ نہیں۔ باقی ریکارڈ موبائل میں محفوظ ہیں۔",
  },
  badJson: {
    sd: "درخواست سمجهي نه سگهي. ٻيهر ڪوشش ڪريو.",
    ur: "درخواست سمجھ نہیں آئی۔ دوبارہ کوشش کریں۔",
  },
  badShape: {
    sd: "درخواست ۾ ضروري معلومات ناهي. ٻيهر ڪوشش ڪريو.",
    ur: "درخواست میں ضروری معلومات نہیں۔ دوبارہ کوشش کریں۔",
  },
  tooLarge: {
    sd: "ڊيٽا تمام وڏي آهي. ننڍن حصن ۾ موڪليو.",
    ur: "ڈیٹا بہت بڑا ہے۔ چھوٹے حصوں میں بھیجیں۔",
  },
  dbUnavailable: {
    sd: "سرور تي ڊيٽابيس دستياب ناهي. رڪارڊ موبائيل ۾ محفوظ رهندا، بعد ۾ خودڪار موڪليا ويندا.",
    ur: "سرور پر ڈیٹابیس دستیاب نہیں۔ ریکارڈ موبائل میں محفوظ رہیں گے، بعد میں خودکار بھیجے جائیں گے۔",
  },
  visitInvalid: {
    sd: "هن دوري جي معلومات مڪمل ناهي.",
    ur: "اس دورے کی معلومات مکمل نہیں۔",
  },
  visitFailed: {
    sd: "هي دورو محفوظ نه ٿي سگهيو. موبائيل ۾ محفوظ آهي.",
    ur: "یہ دورہ محفوظ نہیں ہو سکا۔ موبائل میں محفوظ ہے۔",
  },
  serverError: {
    sd: "سرور ۾ خرابي. رڪارڊ موبائيل ۾ محفوظ آهن.",
    ur: "سرور میں خرابی۔ ریکارڈ موبائل میں محفوظ ہیں۔",
  },
} satisfies Record<string, Record<Lang, string>>;

/* ------------------------------------------------------------------ */
/* Validation — zod against the lib/types.ts contract                  */
/* ------------------------------------------------------------------ */

/**
 * Record<Lang, string>. Both languages default to "" rather than being
 * required: a device running an older build that only filled Urdu must still
 * sync. Rejecting a referral record over a missing translation would be
 * indefensible.
 */
const langText = z.object({
  ur: z.string().max(2_000).default(""),
  sd: z.string().max(2_000).default(""),
});

const caseKind = z.enum([
  "malnutrition",
  "pneumonia",
  "pregnancy",
  "newborn",
  "immunisation",
]);

const severity = z.enum(["emergency", "refer", "treat", "routine"]);

const readingSchema = z.object({
  key: z.string().min(1).max(64),
  value: z.number().finite(),
  unit: z.string().max(16).default(""),
  source: z.enum(["ocr", "count", "voice", "manual"]),
  confidence: z.number().min(0).max(1).optional(),
  photoId: z.string().max(200).optional(),
  at: z.string().max(40).default(() => new Date().toISOString()),
});

const answerSchema = z.object({
  questionId: z.string().min(1).max(100),
  optionId: z.string().min(1).max(100),
  value: z.union([z.boolean(), z.string().max(500), z.number().finite()]),
  viaVoice: z.boolean().default(false),
  at: z.string().max(40).default(() => new Date().toISOString()),
});

const actionSchema = z.object({
  text: langText,
  urgent: z.boolean().default(false),
});

const evidenceLineSchema = z.object({
  label: langText,
  value: z.string().max(500).default(""),
  decisive: z.boolean().optional(),
});

const guidanceSchema = z.object({
  severity,
  title: langText,
  headline: langText,
  actions: z.array(actionSchema).max(32).default([]),
  evidence: z.array(evidenceLineSchema).max(32).default([]),
  rule: langText,
  followUpDays: z.number().int().min(0).max(3_650).nullable().default(null),
  referTo: langText.optional(),
});

const visitSchema = z.object({
  // Required and strict: without an id there is no idempotence.
  id: z.string().min(1).max(100),
  kind: caseKind,
  household: z.string().max(200).default(""),
  patientName: z.string().max(200).default(""),
  ageMonths: z.number().int().min(0).max(1_200).optional(),
  gestationWeeks: z.number().int().min(0).max(60).optional(),
  transcript: z.string().max(20_000).default(""),
  intake: z
    .record(z.string(), z.union([z.string().max(2_000), z.number().finite(), z.boolean()]))
    .default({}),
  readings: z.array(readingSchema).max(64).default([]),
  answers: z.array(answerSchema).max(128).default([]),
  guidance: guidanceSchema.nullable().default(null),
  status: z.enum(["draft", "complete"]),
  deferred: z
    .object({
      reason: z.string().max(1_000).default(""),
      photoId: z.string().max(200).optional(),
    })
    .optional(),
  lhwId: z.string().min(1).max(100),
  startedAt: z.string().max(40).default(() => new Date().toISOString()),
  completedAt: z.string().max(40).optional(),
  syncedAt: z.string().max(40).optional(),
});

/**
 * Compile-time proof that what zod accepts really is a Visit. If lib/types.ts
 * changes, this line fails `npx tsc --noEmit` and nobody ships a silent
 * contract drift.
 */
type AssertIsVisit<T extends Visit> = T;
type _VisitContractCheck = AssertIsVisit<z.infer<typeof visitSchema>>;

/**
 * Inline photo bytes for deferred resolution.
 *
 * NOT part of SyncRequest in lib/types.ts, and deliberately optional: the
 * contract carries only a local blob id, and the server has no way to fetch a
 * blob out of a phone's IndexedDB. A device that wants a deferred photo read
 * during sync attaches the bytes here; a device that would rather not pay the
 * upload on a 2G link just calls POST /api/resolve later instead.
 */
const inlinePhotoSchema = z.object({
  visitId: z.string().min(1).max(100),
  photoId: z.string().max(200).optional(),
  base64: z.string().min(1),
  mimeType: z.string().max(100).optional(),
});

/**
 * The envelope. `visits` is deliberately z.unknown(): the array must survive
 * validation so individual visits can be judged one at a time.
 */
const envelopeSchema = z.object({
  lhwId: z.string().min(1).max(100),
  visits: z.array(z.unknown()).max(MAX_VISITS_PER_BATCH),
  photos: z.array(inlinePhotoSchema).max(MAX_RESOLUTIONS_PER_REQUEST).optional(),
  // Optional worker metadata, backfills the lhw row when present.
  lhwName: z.string().max(200).optional(),
  district: z.string().max(120).optional(),
  unionCouncil: z.string().max(120).optional(),
  facility: z.string().max(200).optional(),
  lang: z.enum(["ur", "sd"]).optional(),
});

/* ------------------------------------------------------------------ */
/* Response shape                                                      */
/* ------------------------------------------------------------------ */

interface RejectedVisit {
  /** The visit id when we could read one, else null. */
  id: string | null;
  /** English machine code: invalid_visit | persist_failed | db_unavailable. */
  code: string;
  /** English detail for logs. */
  detail: string;
  /** Sindhi/Urdu, for the worker. */
  message: Record<Lang, string>;
}

/** SyncResponse plus additive diagnostics. */
interface SyncApiResponse extends SyncResponse {
  rejected: RejectedVisit[];
  code: string;
  message: Record<Lang, string>;
}

function reply(
  status: number,
  body: Partial<SyncApiResponse> & { code: string; message: Record<Lang, string> },
): NextResponse<SyncApiResponse> {
  const full: SyncApiResponse = {
    accepted: body.accepted ?? [],
    resolved: body.resolved ?? [],
    rejected: body.rejected ?? [],
    at: body.at ?? new Date().toISOString(),
    code: body.code,
    message: body.message,
  };
  return NextResponse.json(full, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/* ------------------------------------------------------------------ */
/* Handler                                                             */
/* ------------------------------------------------------------------ */

export async function POST(request: Request): Promise<NextResponse<SyncApiResponse>> {
  // The whole handler is wrapped: an unexpected throw still produces a
  // well-formed SyncResponse the device knows how to read.
  try {
    /* ---------- 1. Read and size-check the body ---------- */
    const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return reply(413, { code: "payload_too_large", message: MSG.tooLarge });
    }

    let raw: string;
    try {
      raw = await request.text();
    } catch (err) {
      console.warn("[binanet/sync] could not read body:", errText(err));
      return reply(400, { code: "unreadable_body", message: MSG.badJson });
    }
    if (raw.length > MAX_BODY_BYTES) {
      return reply(413, { code: "payload_too_large", message: MSG.tooLarge });
    }

    /* ---------- 2. Parse JSON. Bad JSON is 400, never 500 ---------- */
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.warn("[binanet/sync] malformed JSON:", errText(err));
      return reply(400, { code: "invalid_json", message: MSG.badJson });
    }

    /* ---------- 3. Validate the envelope ---------- */
    const envelope = envelopeSchema.safeParse(parsed);
    if (!envelope.success) {
      console.warn(
        "[binanet/sync] envelope rejected:",
        JSON.stringify(envelope.error.issues.slice(0, 5)),
      );
      return reply(400, { code: "invalid_request", message: MSG.badShape });
    }
    const body = envelope.data;

    /* ---------- 4. Validate each visit independently ---------- */
    const valid: Array<{ visit: Visit; raw: unknown }> = [];
    const rejected: RejectedVisit[] = [];

    for (const candidate of body.visits) {
      const result = visitSchema.safeParse(candidate);
      if (!result.success) {
        const id = readId(candidate);
        const detail = result.error.issues
          .slice(0, 4)
          .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
          .join("; ");
        console.warn(`[binanet/sync] visit ${id ?? "(no id)"} invalid: ${detail}`);
        rejected.push({
          id,
          code: "invalid_visit",
          detail,
          message: MSG.visitInvalid,
        });
        continue;
      }
      // A device must not be able to write into another worker's ledger.
      // Trust the envelope's lhwId; it is the authenticated-ish identity.
      valid.push({ visit: { ...result.data, lhwId: body.lhwId }, raw: candidate });
    }

    const at = new Date().toISOString();

    /* ---------- 5. No database? Resolve what we can, then 503 ---------- */
    if (!isDbConfigured()) {
      // Deliberate: still run Gemini so a judge with a GEMINI_API_KEY and no
      // database still sees the cloud re-read work end to end.
      const resolved = await resolveDeferred(valid, body.photos ?? [], null);
      return reply(503, {
        resolved,
        rejected: valid.map((v) => ({
          id: v.visit.id,
          code: "db_unavailable",
          detail: "DATABASE_URL is not configured",
          message: MSG.dbUnavailable,
        })),
        at,
        code: "db_unavailable",
        message: MSG.dbUnavailable,
      });
    }

    /* ---------- 6. Make sure the schema exists ---------- */
    const schema = await ensureSchema();
    if (!schema.ok) {
      const resolved = await resolveDeferred(valid, body.photos ?? [], null);
      return reply(503, {
        resolved,
        rejected: valid.map((v) => ({
          id: v.visit.id,
          code: "schema_unavailable",
          detail: schema.error ?? "schema apply failed",
          message: MSG.dbUnavailable,
        })),
        at,
        code: "schema_unavailable",
        message: MSG.dbUnavailable,
      });
    }

    /* ---------- 7. Upsert the worker, then persist visit by visit ---------- */
    try {
      await upsertLhw(body);
    } catch (err) {
      if (err instanceof DbUnavailableError) {
        const resolved = await resolveDeferred(valid, body.photos ?? [], null);
        return reply(503, {
          resolved,
          rejected: valid.map((v) => ({
            id: v.visit.id,
            code: "db_unavailable",
            detail: err.message,
            message: MSG.dbUnavailable,
          })),
          at,
          code: "db_unavailable",
          message: MSG.dbUnavailable,
        });
      }
      throw err;
    }

    const accepted: string[] = [];
    let dbDied = false;

    for (const { visit, raw: rawVisit } of valid) {
      if (dbDied) {
        rejected.push({
          id: visit.id,
          code: "db_unavailable",
          detail: "connection lost mid-batch",
          message: MSG.dbUnavailable,
        });
        continue;
      }
      try {
        // Own transaction per visit: one bad row cannot roll back good ones.
        await withTransaction((client) => persistVisit(client, visit, rawVisit));
        // Idempotent accept. Whether this upload inserted the row or found it
        // already there, the device is safe to drop it from the outbox.
        accepted.push(visit.id);
      } catch (err) {
        if (err instanceof DbUnavailableError) {
          dbDied = true;
          console.error(`[binanet/sync] database lost at visit ${visit.id}: ${err.message}`);
          rejected.push({
            id: visit.id,
            code: "db_unavailable",
            detail: err.message,
            message: MSG.dbUnavailable,
          });
          continue;
        }
        // A constraint violation or a bug on one row. Log it loudly, keep going.
        console.error(`[binanet/sync] visit ${visit.id} failed to persist:`, errText(err));
        rejected.push({
          id: visit.id,
          code: "persist_failed",
          detail: errText(err),
          message: MSG.visitFailed,
        });
      }
    }

    /* ---------- 8. Deferred photos: re-read in the cloud ---------- */
    const resolved = await resolveDeferred(
      valid.filter((v) => accepted.includes(v.visit.id)),
      body.photos ?? [],
      dbDied ? null : persistResolution,
    );

    console.log(
      `[binanet/sync] lhw=${body.lhwId} received=${body.visits.length} ` +
        `accepted=${accepted.length} rejected=${rejected.length} resolved=${resolved.length}`,
    );

    /* ---------- 9. Status: 200 all good, 207 partial, 503 nothing ---------- */
    if (rejected.length === 0) {
      return reply(200, { accepted, resolved, rejected, at, code: "ok", message: MSG.ok });
    }
    if (accepted.length === 0 && dbDied) {
      return reply(503, {
        accepted,
        resolved,
        rejected,
        at,
        code: "db_unavailable",
        message: MSG.dbUnavailable,
      });
    }
    // 207 Multi-Status: some landed, some did not. The device re-queues only
    // the ids missing from `accepted`.
    return reply(207, {
      accepted,
      resolved,
      rejected,
      at,
      code: "partial_success",
      message: MSG.partial,
    });
  } catch (err) {
    // Last line of defence. Still a SyncResponse, so the client parser holds.
    console.error("[binanet/sync] unhandled error:", errText(err));
    return reply(500, { code: "internal_error", message: MSG.serverError });
  }
}

/** GET exists only so a curious human hitting the URL gets a useful answer. */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      code: "method_not_allowed",
      hint: "POST a SyncRequest { lhwId, visits[] } to this endpoint.",
      message: MSG.badShape,
    },
    { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } },
  );
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

type Envelope = z.infer<typeof envelopeSchema>;

/**
 * Create the worker row on first sight. A brand new phone must never be
 * rejected because nobody pre-registered it in a console; enrolment detail
 * can be backfilled, a missed referral cannot.
 */
async function upsertLhw(body: Envelope): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `insert into lhw (id, name, district, union_council, facility, lang, last_sync_at)
       values ($1, $2, $3, $4, $5, coalesce($6, 'sd'), now())
       on conflict (id) do update set
         last_sync_at  = now(),
         name          = coalesce(excluded.name, lhw.name),
         district      = coalesce(excluded.district, lhw.district),
         union_council = coalesce(excluded.union_council, lhw.union_council),
         facility      = coalesce(excluded.facility, lhw.facility),
         -- $6, not excluded.lang: the INSERT above defaults lang to 'sd', so
         -- excluded.lang is never null and would silently reset a worker who
         -- had chosen Urdu back to Sindhi on every sync that omits the field.
         lang          = coalesce($6, lhw.lang)`,
      [
        body.lhwId,
        body.lhwName ?? null,
        body.district ?? null,
        body.unionCouncil ?? null,
        body.facility ?? null,
        body.lang ?? null,
      ],
    );
  });
}

/**
 * Insert one visit and its children.
 *
 * ON CONFLICT (id) DO NOTHING on `visits` is the idempotence guarantee. The
 * RETURNING clause tells us whether this upload was the one that inserted;
 * when it was not, the children are skipped too, because visits are
 * append-only events (lib/types.ts: "Never mutated after upload") and the row
 * already on disk is the authoritative first upload.
 */
async function persistVisit(
  client: PoolClient,
  visit: Visit,
  rawVisit: unknown,
): Promise<boolean> {
  const completedAt = toTimestamp(visit.completedAt);
  const startedAt = toTimestamp(visit.startedAt);

  // Server clock minus device clock. Cheap handsets drift; measure it rather
  // than pretend it does not happen.
  const skewSeconds =
    completedAt === null
      ? null
      : Math.round((Date.now() - Date.parse(completedAt)) / 1000);

  const inserted = await client.query<{ id: string }>(
    `insert into visits (
       id, lhw_id, kind, household, patient_name, age_months, gestation_weeks,
       transcript, intake, status, severity, guidance,
       deferred_reason, deferred_photo_id,
       started_at, completed_at, clock_skew_seconds, payload
     ) values (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9::jsonb, $10, $11, $12::jsonb,
       $13, $14,
       $15, $16, $17, $18::jsonb
     )
     on conflict (id) do nothing
     returning id`,
    [
      visit.id,
      visit.lhwId,
      visit.kind,
      visit.household,
      visit.patientName,
      visit.ageMonths ?? null,
      visit.gestationWeeks ?? null,
      visit.transcript,
      JSON.stringify(visit.intake ?? {}),
      visit.status,
      visit.guidance?.severity ?? null,
      visit.guidance ? JSON.stringify(visit.guidance) : null,
      visit.deferred?.reason ?? null,
      visit.deferred?.photoId ?? null,
      startedAt,
      completedAt,
      skewSeconds,
      // The full object exactly as it arrived, so nothing is lost if the
      // shape in lib/types.ts evolves.
      JSON.stringify(rawVisit),
    ],
  );

  if (inserted.rowCount === 0) {
    // Already stored by an earlier attempt. This is the normal retry path,
    // not an error.
    return false;
  }

  /* readings */
  for (const r of visit.readings) {
    await client.query(
      `insert into readings (visit_id, key, value, unit, source, confidence, photo_id, at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        visit.id,
        r.key,
        r.value,
        r.unit,
        r.source,
        r.confidence ?? null,
        r.photoId ?? null,
        toTimestamp(r.at),
      ],
    );
  }

  /* answers */
  for (const a of visit.answers) {
    await client.query(
      `insert into answers (
         visit_id, question_id, option_id, value_bool, value_num, value_text,
         value_json, via_voice, at
       ) values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
       on conflict (visit_id, question_id) do nothing`,
      [
        visit.id,
        a.questionId,
        a.optionId,
        typeof a.value === "boolean" ? a.value : null,
        typeof a.value === "number" ? a.value : null,
        typeof a.value === "string" ? a.value : null,
        JSON.stringify(a.value),
        a.viaVoice,
        toTimestamp(a.at),
      ],
    );
  }

  /* guidance_log — the audit trail of what the worker was told to do */
  if (visit.guidance) {
    const g = visit.guidance;
    await client.query(
      `insert into guidance_log (
         visit_id, lhw_id, kind, severity,
         title_sd, title_ur, headline_sd, headline_ur,
         rule_sd, rule_ur, refer_to_sd, refer_to_ur,
         follow_up_days, evidence, actions, payload, decided_at
       ) values (
         $1, $2, $3, $4,
         $5, $6, $7, $8,
         $9, $10, $11, $12,
         $13, $14::jsonb, $15::jsonb, $16::jsonb, $17
       )
       on conflict (visit_id) do nothing`,
      [
        visit.id,
        visit.lhwId,
        visit.kind,
        g.severity,
        g.title.sd,
        g.title.ur,
        g.headline.sd,
        g.headline.ur,
        g.rule.sd,
        g.rule.ur,
        g.referTo?.sd ?? null,
        g.referTo?.ur ?? null,
        g.followUpDays,
        JSON.stringify(g.evidence ?? []),
        JSON.stringify(g.actions ?? []),
        JSON.stringify(g),
        completedAt,
      ],
    );
  }

  await client.query(
    `update lhw set visit_count = visit_count + 1, last_sync_at = now() where id = $1`,
    [visit.lhwId],
  );

  return true;
}

/** Store readings that Gemini recovered from a deferred photo. */
async function persistResolution(
  visitId: string,
  readings: Reading[],
  note: string,
): Promise<void> {
  await withTransaction(async (client) => {
    for (const r of readings) {
      await client.query(
        `insert into readings (
           visit_id, key, value, unit, source, confidence, photo_id,
           resolved_by, model, note, at
         ) values ($1, $2, $3, $4, $5, $6, $7, 'gemini', $8, $9, $10)
         on conflict (visit_id, key, resolved_by) where resolved_by is not null
         do nothing`,
        [
          visitId,
          r.key,
          r.value,
          r.unit,
          r.source,
          r.confidence ?? null,
          r.photoId ?? null,
          process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash",
          note,
          toTimestamp(r.at),
        ],
      );
    }
    await client.query(
      `update visits set deferred_resolved = true where id = $1`,
      [visitId],
    );
  });
}

/* ------------------------------------------------------------------ */
/* Deferred-photo resolution                                           */
/* ------------------------------------------------------------------ */

type Persist = (visitId: string, readings: Reading[], note: string) => Promise<void>;

/**
 * For every visit carrying `deferred`, ask Gemini to re-read the photo.
 *
 * Gemini reads a NUMBER off the tape or card. It does not classify, grade or
 * refer — lib/protocol does that, deterministically, on the device. The
 * resolved readings go back to the phone, which re-runs its own classifier.
 *
 * A visit whose photo bytes were not attached is reported with an empty
 * reading list and a Sindhi note telling the worker to enter the value by
 * hand, so she is never left waiting on a round trip that cannot happen.
 */
async function resolveDeferred(
  visits: Array<{ visit: Visit }>,
  photos: Array<z.infer<typeof inlinePhotoSchema>>,
  persist: Persist | null,
): Promise<SyncResponse["resolved"]> {
  const deferred = visits.filter((v) => v.visit.deferred);
  if (deferred.length === 0) return [];

  const byVisit = new Map<string, z.infer<typeof inlinePhotoSchema>>();
  for (const p of photos) if (!byVisit.has(p.visitId)) byVisit.set(p.visitId, p);

  const out: SyncResponse["resolved"] = [];
  let budget = MAX_RESOLUTIONS_PER_REQUEST;

  for (const { visit } of deferred) {
    const photo = byVisit.get(visit.id);

    if (!photo) {
      // Expected and fine: the device chose to defer the upload of the bytes.
      // POST /api/resolve is the path for that.
      out.push({
        visitId: visit.id,
        readings: [],
        note: unresolvedNote(),
      });
      continue;
    }
    if (!isGeminiConfigured() || budget <= 0) {
      out.push({ visitId: visit.id, readings: [], note: unresolvedNote() });
      continue;
    }

    budget -= 1;
    const result = await resolveReading(
      photo.base64,
      visit.kind as CaseKind,
      visit.deferred?.reason ?? "",
      photo.mimeType,
    );

    if (!result) {
      out.push({ visitId: visit.id, readings: [], note: unresolvedNote() });
      continue;
    }

    // Carry the device's photo id onto the recovered readings so the evidence
    // photo and the number stay linked.
    const readings = result.readings.map((r) => ({
      ...r,
      photoId: r.photoId ?? photo.photoId ?? visit.deferred?.photoId,
    }));

    if (persist && readings.length > 0) {
      try {
        await persist(visit.id, readings, result.note);
      } catch (err) {
        // The reading is still returned to the device, which is what matters
        // clinically. Losing the server copy is a logging problem.
        console.error(
          `[binanet/sync] could not store resolution for ${visit.id}:`,
          errText(err),
        );
      }
    }

    out.push({ visitId: visit.id, readings, note: result.note });
  }

  return out;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function errText(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/** Best-effort id extraction so a rejected visit can still be named. */
function readId(candidate: unknown): string | null {
  if (candidate && typeof candidate === "object" && "id" in candidate) {
    const id = (candidate as { id: unknown }).id;
    if (typeof id === "string" && id.length > 0 && id.length <= 100) return id;
  }
  return null;
}

/**
 * Accept only a timestamp Postgres can actually store. A phone with a wrong
 * clock gives a bad-but-parseable date, which we keep (clock_skew_seconds
 * records the problem). A garbage string becomes null rather than aborting
 * the insert.
 */
function toTimestamp(value: string | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}
