/**
 * lib/voice/native.ts
 *
 * The VoiceEngine that matters: Android's own recogniser and TTS through the
 * Capacitor community plugins.
 *
 * Why this path is the real one
 *   Once the language pack is installed on the handset, Android's recogniser
 *   and its text-to-speech both run ON DEVICE with no network at all. A Lady
 *   Health Worker in a village with no signal can still be asked a question
 *   and still be heard. The Web Speech API cannot do this: Chrome ships the
 *   audio to Google's servers. So web.ts is for judges with a URL, and this
 *   file is for the field.
 *
 * The Sindhi problem, handled here and documented again in index.ts
 *   Android ships a dependable `ur-PK` TTS voice. `sd-PK` is absent on most
 *   handsets. When Sindhi is selected we query the installed voices; if no
 *   Sindhi voice exists we speak the Sindhi text with the URDU voice and let
 *   the UI keep the Sindhi text on screen. The pronunciation is imperfect but
 *   intelligible, and the alternative is silence, which is useless to a
 *   worker who cannot read. The same fallback applies to recognition: the
 *   `ur-PK` recogniser is used for Sindhi speech, and match.ts is built to
 *   absorb the resulting spelling mess.
 */

import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { QueueStrategy, TextToSpeech } from "@capacitor-community/text-to-speech";
import type { Lang, ListenResult, SpeakOptions, VoiceEngine } from "../types";

/** BCP 47 tags to try, best first, per app language. */
const TTS_TAGS: Record<Lang, string[]> = {
  ur: ["ur-PK", "ur-IN", "ur"],
  sd: ["sd-PK", "sd-IN", "sd"],
};

const STT_TAGS: Record<Lang, string[]> = {
  ur: ["ur-PK", "ur-IN", "ur"],
  sd: ["sd-PK", "sd-IN", "sd"],
};

/** Slightly slower than default: these prompts must be understood first time. */
const SPEAK_RATE = 0.92;

const DEFAULT_LISTEN_MS = 8000;

/** Never wait forever on a plugin promise. */
function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(onTimeout());
    }, ms);
    p.then(
      (v) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(onTimeout());
      },
    );
  });
}

/** Budget for one utterance: generous, but bounded. */
function speakBudgetMs(text: string): number {
  return Math.min(45000, 4000 + text.length * 130);
}

/* ------------------------------------------------------------------ */
/* Voice discovery                                                     */
/* ------------------------------------------------------------------ */

interface VoicePick {
  /** The BCP 47 tag we will actually hand to the TTS engine. */
  tag: string;
  /** Index into getSupportedVoices(), when we found a specific voice. */
  index?: number;
  /** True when the tag is not the requested language (Sindhi -> Urdu). */
  substituted: boolean;
  /** True when the chosen voice is installed locally, so it works offline. */
  local: boolean;
}

interface NativeVoiceInfo {
  ur: VoicePick | null;
  sd: VoicePick | null;
}

let voiceInfo: NativeVoiceInfo | null = null;
let voiceInfoPromise: Promise<NativeVoiceInfo> | null = null;

async function supportedVoices(): Promise<
  Array<{ lang: string; name: string; localService: boolean }>
> {
  try {
    const res = await withTimeout(TextToSpeech.getSupportedVoices(), 4000, () => ({
      voices: [],
    }));
    return (res.voices ?? []).map((v) => ({
      lang: String(v?.lang ?? ""),
      name: String(v?.name ?? ""),
      localService: v?.localService !== false,
    }));
  } catch {
    return [];
  }
}

async function isTagSupported(tag: string): Promise<boolean> {
  try {
    const res = await withTimeout(TextToSpeech.isLanguageSupported({ lang: tag }), 3000, () => ({
      supported: false,
    }));
    return res.supported === true;
  } catch {
    return false;
  }
}

async function pickFor(
  lang: Lang,
  voices: Array<{ lang: string; name: string; localService: boolean }>,
): Promise<VoicePick | null> {
  for (const tag of TTS_TAGS[lang]) {
    const prefix = tag.split("-")[0].toLowerCase();
    // installed voices first: an index gives us the exact voice, and
    // localService tells us whether it works without a network
    const candidates = voices
      .map((v, i) => ({ ...v, i }))
      .filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(prefix));
    if (candidates.length > 0) {
      const exact = candidates.find(
        (c) => c.lang.toLowerCase().replace("_", "-") === tag.toLowerCase(),
      );
      const local = candidates.find((c) => c.localService);
      const chosen = exact ?? local ?? candidates[0];
      return { tag: chosen.lang || tag, index: chosen.i, substituted: false, local: chosen.localService };
    }
    // the engine may still support a language it did not enumerate
    if (await isTagSupported(tag)) {
      return { tag, substituted: false, local: true };
    }
  }
  return null;
}

async function loadVoiceInfo(): Promise<NativeVoiceInfo> {
  const voices = await supportedVoices();
  const ur = await pickFor("ur", voices);
  const sd = await pickFor("sd", voices);
  return { ur, sd };
}

function voices(): Promise<NativeVoiceInfo> {
  if (voiceInfo) return Promise.resolve(voiceInfo);
  if (!voiceInfoPromise) {
    voiceInfoPromise = loadVoiceInfo()
      .then((info) => {
        voiceInfo = info;
        return info;
      })
      .catch(() => {
        voiceInfo = { ur: null, sd: null };
        return voiceInfo;
      });
  }
  return voiceInfoPromise;
}

/** Forget what we discovered, e.g. after the worker installed a language pack. */
export function resetNativeVoiceCache(): void {
  voiceInfo = null;
  voiceInfoPromise = null;
  sttTagCache = null;
  permissionGranted = null;
  sttAvailable = null;
}

/**
 * Resolve the voice to speak `lang` with.
 * THIS is the Sindhi fallback: no Sindhi voice means the Urdu voice speaks
 * the Sindhi text. We only return null when nothing at all is installed, and
 * even then speak() still calls the engine with a plain tag rather than
 * giving up, because a handset sometimes speaks a language it never listed.
 */
export async function resolveSpeakVoice(lang: Lang): Promise<VoicePick> {
  const info = await voices();
  const own = lang === "ur" ? info.ur : info.sd;
  if (own) return own;
  if (lang === "sd" && info.ur) {
    return { ...info.ur, substituted: true };
  }
  if (lang === "ur" && info.sd) {
    return { ...info.sd, substituted: true };
  }
  // last resort: hand the engine the plain tag and let it do what it can
  return { tag: TTS_TAGS[lang][0], substituted: false, local: false };
}

/* ------------------------------------------------------------------ */
/* Recognition language                                               */
/* ------------------------------------------------------------------ */

let sttTagCache: Record<Lang, string> | null = null;

async function resolveListenTag(lang: Lang): Promise<string> {
  if (sttTagCache) return sttTagCache[lang];
  let langs: string[] = [];
  try {
    // getSupportedLanguages is not available on Android 13+, which is fine:
    // an empty list just means we fall through to the default tags.
    const res = await withTimeout(SpeechRecognition.getSupportedLanguages(), 3000, () => ({
      languages: [] as string[],
    }));
    langs = (res.languages ?? []).map((l) => String(l).toLowerCase().replace("_", "-"));
  } catch {
    langs = [];
  }

  const pick = (l: Lang): string => {
    for (const tag of STT_TAGS[l]) {
      if (langs.includes(tag.toLowerCase())) return tag;
    }
    if (langs.length === 0) return STT_TAGS[l][0];
    const prefix = STT_TAGS[l][0].split("-")[0];
    const loose = langs.find((x) => x.startsWith(prefix));
    return loose ?? "";
  };

  const ur = pick("ur") || "ur-PK";
  // No Sindhi recogniser on nearly any handset, so Sindhi speech is
  // recognised by the Urdu model and cleaned up in match.ts.
  const sd = pick("sd") || ur;
  sttTagCache = { ur, sd };
  return sttTagCache[lang];
}

/* ------------------------------------------------------------------ */
/* Permissions                                                         */
/* ------------------------------------------------------------------ */

let permissionGranted: boolean | null = null;

/**
 * RECORD_AUDIO on Android. Checked first so we do not throw a dialog at the
 * worker on every single question, requested only when actually missing.
 */
export async function ensureMicPermission(): Promise<boolean> {
  if (permissionGranted === true) return true;
  try {
    const cur = await withTimeout(SpeechRecognition.checkPermissions(), 4000, () => ({
      speechRecognition: "prompt" as const,
    }));
    if (cur.speechRecognition === "granted") {
      permissionGranted = true;
      return true;
    }
    if (cur.speechRecognition === "denied") {
      // A hard denial needs the OS settings screen; the UI shows buttons.
      permissionGranted = false;
      return false;
    }
    const asked = await withTimeout(SpeechRecognition.requestPermissions(), 30000, () => ({
      speechRecognition: "denied" as const,
    }));
    permissionGranted = asked.speechRecognition === "granted";
    return permissionGranted;
  } catch {
    permissionGranted = false;
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Capability                                                          */
/* ------------------------------------------------------------------ */

/**
 * What this handset can actually do. `offline` means at least one of the
 * usable voices is installed locally, i.e. speech will work with no signal.
 */
export async function nativeVoiceCapability(): Promise<{
  ur: boolean;
  sd: boolean;
  offline: boolean;
}> {
  const info = await voices();
  const ur = info.ur !== null;
  const sd = info.sd !== null;
  const offline = (info.ur?.local ?? false) || (info.sd?.local ?? false);
  return { ur, sd, offline };
}

/**
 * Opens Android's "install voice data" screen so the worker can download the
 * Urdu pack. Returns false when the platform has no such screen.
 */
export async function openNativeVoiceInstall(): Promise<boolean> {
  try {
    await TextToSpeech.openInstall();
    resetNativeVoiceCache();
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

let sttAvailable: boolean | null = null;

async function recogniserAvailable(): Promise<boolean> {
  if (sttAvailable !== null) return sttAvailable;
  try {
    const res = await withTimeout(SpeechRecognition.available(), 4000, () => ({
      available: false,
    }));
    sttAvailable = res.available === true;
  } catch {
    sttAvailable = false;
  }
  return sttAvailable;
}

class NativeVoiceEngine implements VoiceEngine {
  readonly kind = "native" as const;

  /**
   * Available when the recogniser exists OR some TTS voice exists. Speaking
   * without listening is still a usable app (prompts aloud, answers by
   * button), so we do not require both.
   */
  async available(): Promise<boolean> {
    const [stt, cap] = await Promise.all([recogniserAvailable(), nativeVoiceCapability()]);
    return stt || cap.ur || cap.sd;
  }

  async speak(text: string, opts?: SpeakOptions): Promise<void> {
    const body = (text ?? "").trim();
    if (body.length === 0) return;
    const lang: Lang = opts?.lang ?? "ur";

    if (opts?.interrupt) await this.stopSpeaking();

    const pick = await resolveSpeakVoice(lang);
    const options: Parameters<typeof TextToSpeech.speak>[0] = {
      text: body,
      lang: pick.tag,
      rate: SPEAK_RATE,
      pitch: 1.0,
      volume: 1.0,
      queueStrategy: opts?.interrupt ? QueueStrategy.Flush : QueueStrategy.Add,
    };
    if (pick.index !== undefined) options.voice = pick.index;

    // Resolves when the utterance finishes; the timeout exists so a wedged
    // TTS service cannot deadlock the conversation driver.
    await withTimeout(
      TextToSpeech.speak(options).then(() => undefined),
      speakBudgetMs(body),
      () => undefined,
    );
  }

  async stopSpeaking(): Promise<void> {
    await withTimeout(
      TextToSpeech.stop().then(() => undefined),
      2000,
      () => undefined,
    );
  }

  async listen(opts?: { lang?: Lang; timeoutMs?: number }): Promise<ListenResult> {
    const lang: Lang = opts?.lang ?? "ur";
    const budget = Math.max(2000, opts?.timeoutMs ?? DEFAULT_LISTEN_MS);
    const fail: ListenResult = { transcript: "", ok: false };

    if (!(await recogniserAvailable())) return fail;
    if (!(await ensureMicPermission())) return fail;

    // Clear a session left behind by an aborted question.
    try {
      const state = await withTimeout(SpeechRecognition.isListening(), 1500, () => ({
        listening: false,
      }));
      if (state.listening) await this.stopListening();
    } catch {
      /* ignore: a stale session is not worth failing the question over */
    }

    const language = await resolveListenTag(lang);

    let timedOut = false;
    const result = await withTimeout(
      SpeechRecognition.start({
        language,
        maxResults: 5,
        // Partial results off on purpose: we want one settled utterance, and
        // on Android partial results also disable the popup-free path.
        partialResults: false,
        popup: false,
      }),
      budget,
      () => {
        timedOut = true;
        return { matches: [] as string[] };
      },
    );

    if (timedOut) {
      await this.stopListening();
      return fail;
    }

    const matches = (result?.matches ?? []).filter(
      (m): m is string => typeof m === "string" && m.trim().length > 0,
    );
    if (matches.length === 0) return fail;

    return {
      transcript: matches[0].trim(),
      ok: true,
      // True only when we can prove there was no network to use, which is
      // the honest reading of this flag. On-device recognition may well have
      // been used while online too; we just cannot see that from here.
      offline: typeof navigator !== "undefined" ? navigator.onLine === false : undefined,
    };
  }

  async stopListening(): Promise<void> {
    await withTimeout(
      SpeechRecognition.stop().then(() => undefined),
      2000,
      () => undefined,
    );
  }

  /** All alternatives from the last utterance, for debugging on device. */
  async listenAlternatives(opts?: {
    lang?: Lang;
    timeoutMs?: number;
  }): Promise<{ matches: string[]; ok: boolean }> {
    const lang: Lang = opts?.lang ?? "ur";
    const budget = Math.max(2000, opts?.timeoutMs ?? DEFAULT_LISTEN_MS);
    if (!(await recogniserAvailable())) return { matches: [], ok: false };
    if (!(await ensureMicPermission())) return { matches: [], ok: false };
    const language = await resolveListenTag(lang);
    const res = await withTimeout(
      SpeechRecognition.start({ language, maxResults: 5, partialResults: false, popup: false }),
      budget,
      () => ({ matches: [] as string[] }),
    );
    const matches = (res?.matches ?? []).filter(
      (m): m is string => typeof m === "string" && m.trim().length > 0,
    );
    return { matches, ok: matches.length > 0 };
  }
}

export const nativeEngine = new NativeVoiceEngine();
