/**
 * Server-side text-to-speech, for devices with no Urdu or Sindhi voice.
 *
 * Why this exists
 * ---------------
 * Android ships an ur-PK voice once the pack is installed, and the native
 * engine then speaks offline, which is the real product. But a laptop — and
 * a phone whose owner has not installed the pack — has no Urdu voice at all.
 * The browser then reads Sindhi text through an English voice, which is
 * worse than useless to anyone who actually speaks the language.
 *
 * So when there IS a network and no local voice, the app asks here instead
 * and gets properly pronounced audio back.
 *
 * This never replaces the on-device path. It is the online fallback only:
 * offline, the native engine still does the work, and that is the claim the
 * product rests on.
 *
 * POST { text, lang }  ->  audio/wav
 */

import { NextRequest } from "next/server";


export const runtime = "nodejs";

/** A TTS-capable model. Verified returning audio/wav on this project. */
const TTS_MODEL = process.env.GEMINI_TTS_MODEL?.trim() || "gemini-3.8-flash-tts";

/** Prebuilt voice. These are multilingual, so one serves both languages. */
const VOICE = process.env.GEMINI_TTS_VOICE?.trim() || "Kore";

/** Prompts are short sentences by design; anything longer is a bug. */
const MAX_CHARS = 400;
const TIMEOUT_MS = 20_000;

/**
 * The app says the same few dozen prompts over and over, so caching turns
 * most requests into a memory read. Bounded, because a Cloud Run instance
 * has limited memory and this is not worth an eviction policy beyond FIFO.
 */
const CACHE_LIMIT = 120;
const cache = new Map<string, Buffer>();

function remember(key: string, wav: Buffer) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, wav);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function apiKey(): string | undefined {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    undefined
  );
}

/**
 * Called over REST rather than through @google/genai on purpose.
 *
 * The SDK pins the v1 API, and the speech models only exist on v1beta — it
 * returns 404 for the model and rejects `speechConfig` as an unknown field.
 * The REST shape below is verified working against this project, and a plain
 * fetch has no version coupling to go stale.
 */
async function synthesize(
  text: string,
  lang: "ur" | "sd",
  key: string,
  signal: AbortSignal,
): Promise<{ data: string; mimeType: string } | null> {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `${encodeURIComponent(TTS_MODEL)}:generateContent?key=${encodeURIComponent(key)}`;

  const prompt =
    `Read this aloud clearly and calmly, at an unhurried pace, as a ` +
    `community health worker speaking to a mother. ` +
    `Language: ${lang === "ur" ? "Urdu" : "Sindhi"}. ` +
    `Read only the text, add nothing:\n\n${text}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal,
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } },
        },
      },
    }),
  });

  if (!res.ok) {
    console.warn("[oscar/speak] upstream", res.status, (await res.text()).slice(0, 200));
    return null;
  }

  const json = await res.json();
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  const part = parts.find(
    (p: { inlineData?: { data?: string } }) => p?.inlineData?.data,
  );
  if (!part?.inlineData?.data) return null;
  return {
    data: part.inlineData.data as string,
    mimeType: (part.inlineData.mimeType as string) ?? "",
  };
}

/** Raw PCM needs a RIFF header; audio/wav already has one. */
function toWav(data: Buffer, mimeType: string): Buffer {
  if (/wav/i.test(mimeType)) return data;

  const rate = Number(/rate=(\d+)/i.exec(mimeType)?.[1] ?? 24000);
  const channels = 1;
  const bits = 16;
  const blockAlign = (channels * bits) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export async function POST(req: NextRequest) {
  let text = "";
  let lang = "sd";
  try {
    const body = await req.json();
    text = String(body?.text ?? "").trim().slice(0, MAX_CHARS);
    lang = body?.lang === "ur" ? "ur" : "sd";
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400 });
  }

  if (!text) return Response.json({ error: "empty_text" }, { status: 400 });

  const key = `${lang}:${text}`;
  const hit = cache.get(key);
  if (hit) {
    return new Response(new Uint8Array(hit), {
      headers: {
        "content-type": "audio/wav",
        "cache-control": "public, max-age=86400",
        "x-oscar-tts": "cache",
      },
    });
  }

  const gkey = apiKey();
  if (!gkey) return Response.json({ error: "tts_unconfigured" }, { status: 503 });

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const audio = await synthesize(text, lang as "ur" | "sd", gkey, abort.signal);
    if (!audio) return Response.json({ error: "no_audio" }, { status: 502 });

    const wav = toWav(Buffer.from(audio.data, "base64"), audio.mimeType);
    remember(key, wav);

    return new Response(new Uint8Array(wav), {
      headers: {
        "content-type": "audio/wav",
        "cache-control": "public, max-age=86400",
        "x-oscar-tts": "live",
      },
    });
  } catch (err) {
    // The caller falls back to the local voice. A failure here must never
    // leave the worker with a silent screen.
    console.warn("[oscar/speak]", (err as Error)?.message);
    return Response.json({ error: "tts_failed" }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
