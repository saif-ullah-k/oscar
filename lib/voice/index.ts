/**
 * lib/voice/index.ts
 *
 * Public entry point for the voice layer. Everything else in the app talks
 * to the voice layer through this file.
 *
 *   import { speak, listen, VoiceSession, getVoiceCapability } from "@/lib/voice";
 *
 * Engine selection, in order:
 *   1. native  — Capacitor plugins, when running inside the Android shell and
 *                the plugins report themselves available. Works OFFLINE.
 *   2. web     — Web Speech API, when a browser exposes it. Needs a network.
 *   3. null    — neither. `speak` resolves immediately, `listen` returns
 *                { ok: false }. Nothing throws, so the UI simply falls back
 *                to its visible buttons instead of crashing.
 *
 * THE SINDHI FALLBACK (the single most important behaviour here)
 *   Android ships a dependable `ur-PK` voice. `sd-PK` is missing on most
 *   handsets. When the selected language is Sindhi we query the installed
 *   voices; if there is no Sindhi voice we speak the text with the URDU
 *   voice while the Sindhi text stays on screen. We never fall silent: the
 *   worker may not be able to read, so silence means the app has failed her.
 *   `getVoiceCapability()` lets the UI warn her once at setup, and
 *   `VOICE_SETUP_HELP` is the spoken/visible instruction for installing the
 *   pack.
 */

import { Capacitor } from "@capacitor/core";
import type { Lang, ListenResult, SpeakOptions, VoiceEngine } from "../types";

export type { Lang, ListenResult, SpeakOptions, VoiceEngine } from "../types";

export { VoiceSession, createVoiceSession } from "./session";
export type { VoiceSessionOptions, VoicePhase, VoiceStatus, AskOutcome } from "./session";
export {
  matchOption,
  matchOptionDetailed,
  matchYesNo,
  matchAny,
  normalize,
  tokenize,
  ACCEPT_SCORE,
} from "./match";
export { parseSpokenNumber, parseSpokenQuantity, speakNumber, speakUnit, UNIT_SPOKEN } from "./numbers";

/* ------------------------------------------------------------------ */
/* Capability                                                          */
/* ------------------------------------------------------------------ */

export interface VoiceCapability {
  /** An Urdu voice is installed (or the engine claims it can speak Urdu). */
  ur: boolean;
  /** A Sindhi voice is installed. Usually false, hence the fallback. */
  sd: boolean;
  /** Speech works with no network. Only ever true on the native engine. */
  offline: boolean;
}

/* ------------------------------------------------------------------ */
/* The null engine                                                     */
/* ------------------------------------------------------------------ */

/**
 * No speech at all. `kind` has to be "native" | "web" by contract, so it
 * reports "web" and simply answers false to available(). Everything resolves,
 * nothing rejects: the UI reads `available()` (or getVoiceCapability) and
 * shows buttons.
 */
class NullVoiceEngine implements VoiceEngine {
  readonly kind = "web" as const;
  async available(): Promise<boolean> {
    return false;
  }
  async speak(): Promise<void> {
    return;
  }
  async stopSpeaking(): Promise<void> {
    return;
  }
  async listen(): Promise<ListenResult> {
    return { transcript: "", ok: false };
  }
  async stopListening(): Promise<void> {
    return;
  }
}

export const nullEngine: VoiceEngine = new NullVoiceEngine();

/** True when the resolved engine can actually do anything. */
export function isNullEngine(engine: VoiceEngine | null): boolean {
  return engine === null || engine === nullEngine;
}

/* ------------------------------------------------------------------ */
/* Engine selection                                                    */
/* ------------------------------------------------------------------ */

let resolved: VoiceEngine | null = null;
let resolving: Promise<VoiceEngine> | null = null;
let capability: VoiceCapability | null = null;
let capabilityPromise: Promise<VoiceCapability> | null = null;

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

async function selectEngine(): Promise<VoiceEngine> {
  // The plugin modules are imported dynamically so that a browser build
  // never evaluates the native bridge, and so the Next.js server render
  // never touches either implementation.
  if (isNative()) {
    try {
      const { nativeEngine } = await import("./native");
      if (await nativeEngine.available()) return nativeEngine;
    } catch {
      /* fall through to the web engine */
    }
  }

  if (typeof window !== "undefined") {
    try {
      const { webEngine } = await import("./web");
      if (await webEngine.available()) return webEngine;
    } catch {
      /* fall through to the null engine */
    }
  }

  return nullEngine;
}

/**
 * The engine for this device. Memoised, safe to call from anywhere, declared
 * as a function so the session <-> index import cycle cannot trip on it.
 */
export function getVoiceEngine(): Promise<VoiceEngine> {
  if (resolved) return Promise.resolve(resolved);
  if (!resolving) {
    resolving = selectEngine()
      .then((e) => {
        resolved = e;
        return e;
      })
      .catch(() => {
        resolved = nullEngine;
        return nullEngine;
      });
  }
  return resolving;
}

/** The already-resolved engine, or null if nothing has asked for one yet. */
export function currentVoiceEngine(): VoiceEngine | null {
  return resolved;
}

/**
 * A synchronous VoiceEngine handle.
 *
 * Engine selection is asynchronous (it asks the plugins what they can do), but
 * React components and hooks want an object they can hold right away. This
 * proxy is that object: every method resolves the real engine internally and
 * then delegates, and nothing it exposes rejects. `kind` answers from the
 * platform before selection has finished, which is the same answer selection
 * will reach.
 */
class ProxyVoiceEngine implements VoiceEngine {
  get kind(): "native" | "web" {
    if (resolved && resolved !== nullEngine) return resolved.kind;
    return isNative() ? "native" : "web";
  }
  async available(): Promise<boolean> {
    try {
      const e = await getVoiceEngine();
      if (e === nullEngine) return false;
      return await e.available();
    } catch {
      return false;
    }
  }
  speak(text: string, opts?: SpeakOptions): Promise<void> {
    return speak(text, opts);
  }
  stopSpeaking(): Promise<void> {
    return stopSpeaking();
  }
  listen(opts?: { lang?: Lang; timeoutMs?: number }): Promise<ListenResult> {
    return listen(opts);
  }
  stopListening(): Promise<void> {
    return stopListening();
  }
}

/** The engine handle UI code should hold. Safe to import at module scope. */
export const voiceEngine: VoiceEngine = new ProxyVoiceEngine();

/** Shorter alias for the same handle. */
export const engine: VoiceEngine = voiceEngine;

/** "native" | "web" | null, for a status badge in the UI. */
export function voiceEngineKind(): "native" | "web" | null {
  if (!resolved) return null;
  if (resolved === nullEngine) return null;
  return resolved.kind;
}

/**
 * Drop every cached decision. Call after the worker installs a language pack
 * or changes an OS voice setting, so the next prompt re-discovers the voices.
 */
export function resetVoice(): void {
  resolved = null;
  resolving = null;
  capability = null;
  capabilityPromise = null;
  clearNativeCaches();
}

/** Only touches the native module when we are actually on the device. */
function clearNativeCaches(): void {
  if (!isNative()) return;
  void import("./native")
    .then((m) => m.resetNativeVoiceCache())
    .catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Public speech API                                                   */
/* ------------------------------------------------------------------ */

export async function speak(text: string, opts?: SpeakOptions): Promise<void> {
  const engine = await getVoiceEngine();
  try {
    await engine.speak(text, opts);
  } catch {
    // A failed prompt must not break a visit. The text is on screen too.
  }
}

export async function listen(opts?: { lang?: Lang; timeoutMs?: number }): Promise<ListenResult> {
  const engine = await getVoiceEngine();
  try {
    return await engine.listen(opts);
  } catch {
    return { transcript: "", ok: false };
  }
}

export async function stopSpeaking(): Promise<void> {
  const engine = currentVoiceEngine();
  if (!engine) return;
  try {
    await engine.stopSpeaking();
  } catch {
    /* ignore */
  }
}

export async function stopListening(): Promise<void> {
  const engine = currentVoiceEngine();
  if (!engine) return;
  try {
    await engine.stopListening();
  } catch {
    /* ignore */
  }
}

/**
 * What this device can do, so the UI can warn ONCE at setup rather than
 * failing silently in the middle of a visit.
 *
 *   { ur: false, sd: false }  -> no voice at all: show buttons, show
 *                               VOICE_SETUP_HELP, offer openVoiceInstall()
 *   { ur: true,  sd: false }  -> the normal Android case. Sindhi text will be
 *                               spoken by the Urdu voice.
 *   { offline: false }        -> speech needs a signal (browser engine, or a
 *                               network-only voice): warn her before she
 *                               walks into a village with no coverage.
 */
export function getVoiceCapability(): Promise<VoiceCapability> {
  if (capability) return Promise.resolve(capability);
  if (!capabilityPromise) {
    capabilityPromise = loadCapability()
      .then((c) => {
        capability = c;
        return c;
      })
      .catch(() => {
        capability = { ur: false, sd: false, offline: false };
        return capability;
      });
  }
  return capabilityPromise;
}

async function loadCapability(): Promise<VoiceCapability> {
  const engine = await getVoiceEngine();
  if (engine === nullEngine) return { ur: false, sd: false, offline: false };

  if (engine.kind === "native") {
    try {
      const { nativeVoiceCapability } = await import("./native");
      return await nativeVoiceCapability();
    } catch {
      return { ur: false, sd: false, offline: false };
    }
  }

  try {
    const { webVoiceCapability } = await import("./web");
    return await webVoiceCapability();
  } catch {
    return { ur: false, sd: false, offline: false };
  }
}

/** Re-run detection, e.g. straight after returning from the install screen. */
export function refreshVoiceCapability(): Promise<VoiceCapability> {
  capability = null;
  capabilityPromise = null;
  clearNativeCaches();
  return getVoiceCapability();
}

/**
 * True when the given language will be spoken by a substitute voice, which is
 * the cue for the UI to keep the written text prominently on screen.
 */
export async function isVoiceSubstituted(lang: Lang): Promise<boolean> {
  const cap = await getVoiceCapability();
  return lang === "sd" ? !cap.sd : !cap.ur;
}

/**
 * Android's "install voice data" screen. Returns false when the platform has
 * no such screen (any browser), in which case the UI should just show
 * VOICE_SETUP_HELP as text.
 */
export async function openVoiceInstall(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const { openNativeVoiceInstall } = await import("./native");
    const ok = await openNativeVoiceInstall();
    if (ok) refreshVoiceCapability();
    return ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Spoken and written setup guidance                                   */
/* ------------------------------------------------------------------ */

/** How to install the voice pack. Said aloud and shown, once, at setup. */
export const VOICE_SETUP_HELP: Record<Lang, string> = {
  ur: "فون کی سیٹنگز کھولیں، پھر زبان اور اندراج میں ٹیکسٹ ٹو سپیچ منتخب کریں، اور اردو آواز ڈاؤن لوڈ کریں۔ یہ صرف ایک بار کرنا ہے، اس کے بعد ایپ انٹرنیٹ کے بغیر بھی بولے گی۔",
  sd: "فون جون سيٽنگون کوليو، پوءِ ٻولي ۽ لکڻ ۾ ٽيڪسٽ ٽو اسپيچ چونڊيو، ۽ اردو آواز ڊائون لوڊ ڪريو. هي رڳو هڪ ڀيرو ڪرڻو آهي، پوءِ ايپ انٽرنيٽ کان سواءِ به ڳالهائيندي.",
};

/** Said once when no voice at all is installed. */
export const VOICE_MISSING_WARNING: Record<Lang, string> = {
  ur: "اس فون میں بولنے والی آواز موجود نہیں ہے۔ ابھی آپ اسکرین پر بٹن دبا کر کام جاری رکھ سکتی ہیں۔",
  sd: "هن فون ۾ ڳالهائيندڙ آواز موجود ناهي. هينئر توهان اسڪرين تي بٽڻ دٻائي ڪم جاري رکي سگهو ٿا.",
};

/**
 * Said once when Sindhi is selected and only the Urdu voice exists. Written
 * in Sindhi because that is the language she chose and will read on screen.
 */
export const SINDHI_VOICE_SUBSTITUTED_NOTICE: Record<Lang, string> = {
  ur: "اس فون میں سندھی آواز موجود نہیں ہے، اس لیے ایپ اردو آواز میں بولے گی۔ لکھا ہوا متن سندھی میں رہے گا۔",
  sd: "هن فون ۾ سنڌي آواز موجود ناهي، تنهنڪري ايپ اردو آواز ۾ ڳالهائيندي. لکيل متن سنڌي ۾ رهندو.",
};

/** Said once when speech needs a signal, before she leaves coverage. */
export const VOICE_ONLINE_ONLY_WARNING: Record<Lang, string> = {
  ur: "آواز صرف انٹرنیٹ کے ساتھ کام کرے گی۔ گاؤں میں سگنل نہ ہونے پر بٹن استعمال کریں۔",
  sd: "آواز رڳو انٽرنيٽ سان ڪم ڪندي. ڳوٺ ۾ سگنل نه هجي ته بٽڻ استعمال ڪريو.",
};

/**
 * The one sentence the UI should say and show at setup, or null when the
 * device is fine. Keeping this here means the warning wording lives next to
 * the detection that produces it.
 */
export async function voiceSetupNotice(lang: Lang): Promise<string | null> {
  const cap = await getVoiceCapability();
  if (!cap.ur && !cap.sd) {
    return `${VOICE_MISSING_WARNING[lang]} ${VOICE_SETUP_HELP[lang]}`;
  }
  if (lang === "sd" && !cap.sd) {
    return SINDHI_VOICE_SUBSTITUTED_NOTICE[lang];
  }
  if (!cap.offline) {
    return VOICE_ONLINE_ONLY_WARNING[lang];
  }
  return null;
}
