/**
 * POST /api/resolve — re-read one deferred photo with Gemini.
 *
 * Why this endpoint exists separately from /api/sync:
 *
 *   The on-device reader (tesseract.js) runs offline and gives a confidence
 *   score. When it is not confident — glare on the MUAC tape, a smudged EPI
 *   card, bad light inside a mud-walled room — it refuses to call the number
 *   and sets Visit.deferred instead of inventing a value. That refusal is the
 *   safe behaviour, but it leaves the worker stuck.
 *
 *   This endpoint is the escalation. The phone uploads just the photo bytes,
 *   Gemini reads the number, and the phone re-runs its OWN classifier on the
 *   returned reading.
 *
 *   It is split out from sync because the photo is the expensive part of the
 *   payload. On a 2G link a device syncs forty text-only visits in one request
 *   and then resolves photos one at a time, when and if signal allows.
 *
 * GEMINI READS THE NUMBER. IT DOES NOT DECIDE ANYTHING.
 *   The response carries readings and a Sindhi note, and no severity, no
 *   referral and no advice. Classification is lib/protocol: deterministic,
 *   offline, auditable. See the header of lib/gemini.ts.
 *
 * Idempotence: safe to call repeatedly. The resolved reading is stored under a
 * partial unique index (visit_id, key, resolved_by), so a retry overwrites
 * nothing and duplicates nothing.
 */

import { NextResponse } from "next/server";
import { z } from "zod";

import { DbUnavailableError, isDbConfigured, queryOne, withTransaction } from "@/lib/db";
import { ensureSchema } from "@/lib/db/migrate";
import { isGeminiConfigured, resolveReading, unresolvedNote } from "@/lib/gemini";
import type { Lang, Reading } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One photo. A 12MP JPEG base64-encodes to roughly 5MB. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/* User-facing text. Sindhi primary, Urdu secondary. No English UI.    */
/* ------------------------------------------------------------------ */

const MSG = {
  ok: {
    sd: "تصوير پڙهي ويئي.",
    ur: "تصویر پڑھ لی گئی۔",
  },
  badJson: {
    sd: "درخواست سمجهي نه سگهي. ٻيهر ڪوشش ڪريو.",
    ur: "درخواست سمجھ نہیں آئی۔ دوبارہ کوشش کریں۔",
  },
  badShape: {
    sd: "تصوير يا ڪيس جي قسم ناهي. ٻيهر ڪوشش ڪريو.",
    ur: "تصویر یا کیس کی قسم موجود نہیں۔ دوبارہ کوشش کریں۔",
  },
  tooLarge: {
    sd: "تصوير تمام وڏي آهي. ننڍي معيار تي ٻيهر ڪڍو.",
    ur: "تصویر بہت بڑی ہے۔ کم معیار پر دوبارہ لیں۔",
  },
  noGemini: {
    sd: "ڪلائوڊ پڙهڻ دستياب ناهي. هٿ سان قدر داخل ڪريو.",
    ur: "کلاؤڈ پڑھائی دستیاب نہیں۔ ہاتھ سے قدر درج کریں۔",
  },
  noDevice: {
    sd: "هن ڪيس ۾ ڪوبه ماپڻ وارو اوزار ناهي.",
    ur: "اس کیس میں کوئی پیمائشی آلہ نہیں۔",
  },
  serverError: {
    sd: "سرور ۾ خرابي. هٿ سان قدر داخل ڪريو.",
    ur: "سرور میں خرابی۔ ہاتھ سے قدر درج کریں۔",
  },
} satisfies Record<string, Record<Lang, string>>;

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

const requestSchema = z.object({
  /**
   * Optional. When present and the visit is already on the server, the
   * resolved reading is stored against it. When absent — the common case
   * where the phone resolves BEFORE it syncs — the reading is simply returned.
   */
  visitId: z.string().min(1).max(100).optional(),
  kind: z.enum(["malnutrition", "pneumonia", "pregnancy", "newborn", "immunisation"]),
  /** base64 image bytes; a `data:image/...;base64,` prefix is tolerated. */
  photoBase64: z.string().min(16),
  mimeType: z.string().max(100).optional(),
  /** The on-device reader's reason for deferring. Sindhi, Urdu or English. */
  hint: z.string().max(1_000).default(""),
  photoId: z.string().max(200).optional(),
  lhwId: z.string().max(100).optional(),
  /** Which language the returned note should be in. Sindhi by default. */
  lang: z.enum(["ur", "sd"]).default("sd"),
});

/**
 * One element of SyncResponse.resolved, plus diagnostics. Shaped so a client
 * can feed it straight back into the same handler it uses for sync results.
 */
interface ResolveApiResponse {
  visitId: string | null;
  readings: Reading[];
  /** Sindhi/Urdu, shown to the worker. Never model-generated prose. */
  note: string;
  /** True when at least one reading was recovered. */
  resolved: boolean;
  /** True when the reading was also stored server-side. */
  stored: boolean;
  at: string;
  /** English machine code for logs. */
  code: string;
  message: Record<Lang, string>;
}

function reply(
  status: number,
  body: Partial<ResolveApiResponse> & { code: string; message: Record<Lang, string> },
): NextResponse<ResolveApiResponse> {
  const full: ResolveApiResponse = {
    visitId: body.visitId ?? null,
    readings: body.readings ?? [],
    note: body.note ?? "",
    resolved: body.resolved ?? false,
    stored: body.stored ?? false,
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

export async function POST(request: Request): Promise<NextResponse<ResolveApiResponse>> {
  try {
    const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return reply(413, { code: "payload_too_large", message: MSG.tooLarge });
    }

    let raw: string;
    try {
      raw = await request.text();
    } catch (err) {
      console.warn("[binanet/resolve] could not read body:", errText(err));
      return reply(400, { code: "unreadable_body", message: MSG.badJson });
    }
    if (raw.length > MAX_BODY_BYTES) {
      return reply(413, { code: "payload_too_large", message: MSG.tooLarge });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.warn("[binanet/resolve] malformed JSON:", errText(err));
      return reply(400, { code: "invalid_json", message: MSG.badJson });
    }

    const validated = requestSchema.safeParse(parsed);
    if (!validated.success) {
      console.warn(
        "[binanet/resolve] rejected:",
        JSON.stringify(validated.error.issues.slice(0, 5)),
      );
      return reply(400, { code: "invalid_request", message: MSG.badShape });
    }
    const body = validated.data;
    const note = (lang: Lang) => unresolvedNote(lang);

    // The antenatal flow has no measuring device. Answer plainly rather than
    // burning a Gemini call on a photo that cannot contain a reading.
    if (body.kind === "pregnancy") {
      return reply(200, {
        visitId: body.visitId ?? null,
        note: MSG.noDevice[body.lang],
        code: "no_readable_device",
        message: MSG.noDevice,
      });
    }

    if (!isGeminiConfigured()) {
      console.warn("[binanet/resolve] GEMINI_API_KEY not configured");
      return reply(503, {
        visitId: body.visitId ?? null,
        note: MSG.noGemini[body.lang],
        code: "gemini_unavailable",
        message: MSG.noGemini,
      });
    }

    /* ---------- The actual re-read ---------- */
    const started = Date.now();
    const result = await resolveReading(
      body.photoBase64,
      body.kind,
      body.hint,
      body.mimeType,
    );
    const elapsed = Date.now() - started;

    if (!result) {
      console.warn(
        `[binanet/resolve] kind=${body.kind} visit=${body.visitId ?? "-"} failed in ${elapsed}ms`,
      );
      return reply(200, {
        visitId: body.visitId ?? null,
        note: note(body.lang),
        code: "unresolved",
        message: MSG.noGemini,
      });
    }

    // Keep the evidence photo linked to the number it produced.
    const readings = result.readings.map((r) => ({
      ...r,
      photoId: r.photoId ?? body.photoId,
    }));

    /* ---------- Store it, if we can and if the visit is here ---------- */
    let stored = false;
    if (body.visitId && readings.length > 0 && isDbConfigured()) {
      try {
        const schema = await ensureSchema();
        if (schema.ok) {
          stored = await storeResolution(body.visitId, readings, result.note);
        }
      } catch (err) {
        // Deliberate: a storage failure must NOT withhold the reading from the
        // phone. The clinical value is in the response; the server copy is
        // bookkeeping and the next sync will carry it anyway.
        if (err instanceof DbUnavailableError) {
          console.warn(`[binanet/resolve] database unavailable: ${err.message}`);
        } else {
          console.error("[binanet/resolve] could not store resolution:", errText(err));
        }
      }
    }

    console.log(
      `[binanet/resolve] kind=${body.kind} visit=${body.visitId ?? "-"} ` +
        `readings=${readings.length} stored=${stored} in ${elapsed}ms`,
    );

    return reply(200, {
      visitId: body.visitId ?? null,
      readings,
      note: result.note,
      resolved: readings.length > 0,
      stored,
      code: readings.length > 0 ? "ok" : "unresolved",
      message: readings.length > 0 ? MSG.ok : MSG.noGemini,
    });
  } catch (err) {
    console.error("[binanet/resolve] unhandled error:", errText(err));
    return reply(500, { code: "internal_error", message: MSG.serverError });
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      code: "method_not_allowed",
      hint: "POST { kind, photoBase64, hint?, visitId? } to this endpoint.",
      message: MSG.badShape,
    },
    { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } },
  );
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

/**
 * Attach resolved readings to a visit that is already on the server.
 *
 * Returns false when the visit has not been synced yet, which is the normal
 * case — the phone usually resolves a photo before it uploads the visit. The
 * readings then travel to the server inside the visit itself on the next sync.
 */
async function storeResolution(
  visitId: string,
  readings: Reading[],
  note: string,
): Promise<boolean> {
  const existing = await queryOne<{ id: string }>(
    "select id from visits where id = $1",
    [visitId],
  );
  if (!existing) return false;

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";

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
          model,
          note,
          toTimestamp(r.at),
        ],
      );
    }
    await client.query("update visits set deferred_resolved = true where id = $1", [
      visitId,
    ]);
  });

  return true;
}

function errText(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

function toTimestamp(value: string | undefined): string | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}
