/**
 * lib/voice/web.ts
 *
 * Web Speech API fallback, so the app can be tried from a plain URL.
 *
 * This engine exists for demos and for judges. It is NOT the field path:
 *   - Chrome's `webkitSpeechRecognition` streams the audio to Google, so it
 *     needs a network. A worker with no signal gets nothing from it.
 *   - Firefox has no recogniser at all.
 *   - iOS Safari exposes the constructor but frequently errors immediately.
 *   - `speechSynthesis.getVoices()` returns an empty array until the browser
 *     has loaded its voice list, and desktop browsers rarely ship an Urdu
 *     voice at all.
 *
 * Therefore every single access in this file is guarded and every failure
 * degrades to "not available" rather than throwing. Nothing here may crash
 * the UI, because the UI's job on failure is to show the buttons.
 */

import type { Lang, ListenResult, SpeakOptions, VoiceEngine } from "../types";

const TTS_TAGS: Record<Lang, string[]> = {
  ur: ["ur-PK", "ur-IN", "ur"],
  sd: ["sd-PK", "sd-IN", "sd"],
};

/**
 * Recognition tags. Both languages listen as Urdu: no browser engine has a
 * Sindhi recogniser, and asking for `sd-PK` makes Chrome fail the session
 * outright instead of falling back.
 */
const LISTEN_TAGS: Record<Lang, string> = { ur: "ur-PK", sd: "ur-PK" };

const SPEAK_RATE = 0.95;
const DEFAULT_LISTEN_MS = 8000;

/* ------------------------------------------------------------------ */
/* Minimal local typings                                               */
/* ------------------------------------------------------------------ */

/**
 * Declared locally instead of relying on lib.dom, whose SpeechRecognition
 * typings differ between TypeScript releases and are absent in older ones.
 */
interface SRAlternative {
  transcript: string;
  confidence: number;
}
interface SRResult {
  readonly length: number;
  readonly isFinal: boolean;
  [index: number]: SRAlternative;
}
interface SRResultList {
  readonly length: number;
  [index: number]: SRResult;
}
interface SREvent {
  results: SRResultList;
  resultIndex: number;
}
interface SRErrorEvent {
  error?: string;
  message?: string;
}
interface WebRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  onnomatch: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => WebRecognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  try {
    const w = window as unknown as Record<string, unknown>;
    const c = w["SpeechRecognition"] ?? w["webkitSpeechRecognition"];
    return typeof c === "function" ? (c as RecognitionCtor) : null;
  } catch {
    return null;
  }
}

function synth(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  try {
    const s = window.speechSynthesis;
    return s && typeof s.speak === "function" ? s : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Voices                                                              */
/* ------------------------------------------------------------------ */

/**
 * Voice lists arrive asynchronously in Chrome. Wait briefly for them, then
 * carry on regardless: a missing list must not stall a prompt.
 */
async function loadVoices(waitMs = 1200): Promise<SpeechSynthesisVoice[]> {
  const s = synth();
  if (!s) return [];
  const read = (): SpeechSynthesisVoice[] => {
    try {
      return s.getVoices() ?? [];
    } catch {
      return [];
    }
  };
  const first = read();
  if (first.length > 0) return first;

  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        s.onvoiceschanged = null;
      } catch {
        /* ignore */
      }
      resolve(read());
    };
    try {
      s.onvoiceschanged = finish;
    } catch {
      /* ignore */
    }
    setTimeout(finish, waitMs);
  });
}

interface WebVoicePick {
  tag: string;
  voice: SpeechSynthesisVoice | null;
  substituted: boolean;
}

function pick(lang: Lang, voices: SpeechSynthesisVoice[]): WebVoicePick | null {
  for (const tag of TTS_TAGS[lang]) {
    const prefix = tag.split("-")[0].toLowerCase();
    const list = voices.filter((v) =>
      String(v.lang ?? "")
        .toLowerCase()
        .replace("_", "-")
        .startsWith(prefix),
    );
    if (list.length > 0) {
      const exact = list.find(
        (v) => String(v.lang).toLowerCase().replace("_", "-") === tag.toLowerCase(),
      );
      const local = list.find((v) => v.localService);
      const chosen = exact ?? local ?? list[0];
      return { tag: chosen.lang || tag, voice: chosen, substituted: false };
    }
  }
  return null;
}

/**
 * Same Sindhi fallback as native.ts: if the browser has no Sindhi voice, the
 * Sindhi text is spoken by the Urdu voice. Never fall silent.
 */
async function resolveWebVoice(lang: Lang): Promise<WebVoicePick> {
  const voices = await loadVoices();
  const own = pick(lang, voices);
  if (own) return own;
  const other: Lang = lang === "ur" ? "sd" : "ur";
  const alt = pick(other, voices);
  if (alt) return { ...alt, substituted: true };

  // No Urdu and no Sindhi voice — the normal state of a desktop browser.
  //
  // Assign a REAL voice explicitly. Setting utterance.lang to "ur-PK" while
  // leaving utterance.voice null does NOT make Chrome fall back to its
  // default: it produces no audio at all, silently. That silence was the bug
  // this branch was written to prevent.
  //
  // So take the browser's default voice, or any voice, and speak the Sindhi
  // or Urdu text through it. The pronunciation will be wrong. It is still
  // infinitely more use to a health worker who cannot read than silence.
  const fallback = voices.find((v) => v.default) ?? voices[0];
  if (fallback) {
    return {
      tag: fallback.lang || TTS_TAGS[lang][0],
      voice: fallback,
      substituted: true,
    };
  }

  // No voices at all (getVoices() empty, or synthesis unsupported).
  return { tag: TTS_TAGS[lang][0], voice: null, substituted: true };
}

/**
 * Capability for the browser engine. `offline` is always false: the Web
 * Speech recogniser is a cloud service, which is the whole reason the native
 * engine exists.
 */
export async function webVoiceCapability(): Promise<{
  ur: boolean;
  sd: boolean;
  offline: boolean;
}> {
  const voices = await loadVoices();
  return {
    ur: pick("ur", voices) !== null,
    sd: pick("sd", voices) !== null,
    offline: false,
  };
}

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

function speakBudgetMs(text: string): number {
  return Math.min(45000, 4000 + text.length * 130);
}

/** Utterances are kept alive here: Chrome garbage-collects them mid-speech. */
const live = new Set<SpeechSynthesisUtterance>();

/* ------------------------------------------------------------------ */
/* Cloud voice — only when no local voice exists and there is a network */
/* ------------------------------------------------------------------ */

const SPEAK_BASE = (process.env.NEXT_PUBLIC_SYNC_BASE_URL ?? "").replace(/\/+$/, "");
const SPEAK_ENDPOINT = `${SPEAK_BASE}/api/speak`;

let cloudAudio: HTMLAudioElement | null = null;

/** Objects URLs leak if they are not revoked, and this runs all day. */
function stopCloudAudio(): void {
  if (!cloudAudio) return;
  try {
    cloudAudio.pause();
    if (cloudAudio.src.startsWith("blob:")) URL.revokeObjectURL(cloudAudio.src);
  } catch {
    /* ignore */
  }
  cloudAudio = null;
}

/**
 * Returns true only when audio actually played to the end. Any failure —
 * offline, server down, autoplay blocked, unsupported — returns false so the
 * caller falls through to the local voice. A silent screen is never an
 * acceptable outcome for a worker who cannot read.
 */
async function speakViaCloud(text: string, lang: Lang): Promise<boolean> {
  try {
    const res = await fetch(SPEAK_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, lang }),
    });
    if (!res.ok) return false;

    const blob = await res.blob();
    if (blob.size < 128) return false;

    stopCloudAudio();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    cloudAudio = audio;

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        if (cloudAudio === audio) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            /* ignore */
          }
          cloudAudio = null;
        }
        resolve(ok);
      };
      // Never hang the conversation on a stalled element.
      const guard = setTimeout(() => done(false), 45_000);
      audio.onended = () => done(true);
      audio.onerror = () => done(false);
      audio.play().catch(() => done(false));
    });
  } catch {
    return false;
  }
}

class WebVoiceEngine implements VoiceEngine {
  readonly kind = "web" as const;

  private recognition: WebRecognition | null = null;
  private listening = false;

  async available(): Promise<boolean> {
    return recognitionCtor() !== null || synth() !== null;
  }

  async speak(text: string, opts?: SpeakOptions): Promise<void> {
    const body = (text ?? "").trim();
    if (body.length === 0) return;
    const s = synth();
    const lang: Lang = opts?.lang ?? "ur";

    if (opts?.interrupt) {
      stopCloudAudio();
      try {
        s?.cancel();
      } catch {
        /* ignore */
      }
    }

    let chosen: WebVoicePick;
    try {
      chosen = await resolveWebVoice(lang);
    } catch {
      chosen = { tag: TTS_TAGS[lang][0], voice: null, substituted: true };
    }

    // No real Urdu or Sindhi voice on this device, but there is a network:
    // fetch properly pronounced audio rather than reading Sindhi aloud in an
    // English voice. The on-device engine is still what runs offline, and
    // that remains the product's actual claim — this only covers the case
    // where the language pack is simply not installed.
    if (chosen.substituted && navigator.onLine) {
      const spoke = await speakViaCloud(body, lang);
      if (spoke) return;
    }

    if (!s) return;

    await new Promise<void>((resolve) => {
      let done = false;
      let u: SpeechSynthesisUtterance;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        live.delete(u);
        resolve();
      };
      const timer = setTimeout(finish, speakBudgetMs(body));
      try {
        u = new SpeechSynthesisUtterance(body);
        u.lang = chosen.tag;
        u.rate = SPEAK_RATE;
        u.pitch = 1;
        u.volume = 1;
        if (chosen.voice) u.voice = chosen.voice;
        u.onend = finish;
        u.onerror = finish;
        live.add(u);
        s.speak(u);
      } catch {
        finish();
      }
    });
  }

  async stopSpeaking(): Promise<void> {
    // Cloud audio first, and unconditionally: a device with no speech
    // synthesis at all still plays cloud audio, so returning early on a
    // missing synth would leave it talking after she left the screen.
    stopCloudAudio();
    const s = synth();
    if (!s) return;
    try {
      s.cancel();
    } catch {
      /* ignore */
    }
    live.clear();
  }

  async listen(opts?: { lang?: Lang; timeoutMs?: number }): Promise<ListenResult> {
    const fail: ListenResult = { transcript: "", ok: false, offline: false };
    const Ctor = recognitionCtor();
    if (!Ctor) return fail;

    const lang: Lang = opts?.lang ?? "ur";
    const budget = Math.max(2000, opts?.timeoutMs ?? DEFAULT_LISTEN_MS);

    // Only one recogniser at a time; a leftover one throws InvalidStateError.
    await this.stopListening();

    let rec: WebRecognition;
    try {
      rec = new Ctor();
    } catch {
      return fail;
    }

    // There is no Sindhi recogniser in any browser, so Sindhi listens as
    // Urdu and match.ts absorbs the spelling differences.
    const tag = LISTEN_TAGS[lang];
    try {
      rec.lang = tag;
      rec.continuous = false;
      rec.interimResults = false;
      rec.maxAlternatives = 3;
    } catch {
      /* some implementations make these read-only; defaults will do */
    }

    this.recognition = rec;
    this.listening = true;

    return new Promise<ListenResult>((resolve) => {
      let done = false;
      const settle = (r: ListenResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.listening = false;
        this.recognition = null;
        try {
          rec.onresult = null;
          rec.onerror = null;
          rec.onend = null;
          rec.onnomatch = null;
        } catch {
          /* ignore */
        }
        resolve(r);
      };

      const timer = setTimeout(() => {
        try {
          rec.abort();
        } catch {
          /* ignore */
        }
        settle(fail);
      }, budget);

      rec.onresult = (e: SREvent) => {
        let transcript = "";
        try {
          const results = e?.results;
          if (results && results.length > 0) {
            const best = results[results.length - 1];
            if (best && best.length > 0) transcript = String(best[0]?.transcript ?? "");
          }
        } catch {
          transcript = "";
        }
        const t = transcript.trim();
        settle(t.length > 0 ? { transcript: t, ok: true, offline: false } : fail);
      };
      rec.onerror = () => settle(fail);
      rec.onnomatch = () => settle(fail);
      rec.onend = () => settle(fail);

      try {
        rec.start();
      } catch {
        settle(fail);
      }
    });
  }

  async stopListening(): Promise<void> {
    const rec = this.recognition;
    this.recognition = null;
    this.listening = false;
    if (!rec) return;
    try {
      rec.abort();
    } catch {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }
  }

  get isListening(): boolean {
    return this.listening;
  }
}

export const webEngine = new WebVoiceEngine();
