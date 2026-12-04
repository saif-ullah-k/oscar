/**
 * Bina Net — shared contract.
 *
 * EVERY module codes against this file. Do not change a type here without
 * saying so, because other modules are being written against it in parallel.
 *
 * Design rule that governs the whole app:
 *   Numbers and thresholds are DETERMINISTIC. A language model may help turn
 *   speech into fields, but it never decides a clinical outcome. Classification
 *   is pure TypeScript in lib/protocol so it runs offline and can be audited.
 */

/* ------------------------------------------------------------------ */
/* Cases                                                               */
/* ------------------------------------------------------------------ */

/**
 * The five cases, constrained to what an LHW actually carries.
 *
 * The real LHW kit is a MUAC tape, a weighing scale, ORS / zinc /
 * amoxicillin DT, registers and EPI cards. They do NOT have blood
 * pressure machines — that is Lady Health Visitor and facility work.
 * Nothing below may assume equipment outside that kit.
 */
export type CaseKind =
  /** MUAC tape, camera-read. Threshold 11.5 cm. */
  | "malnutrition"
  /** Respiratory rate. The PHONE is the instrument: it times 60s while
   *  she taps each breath. Threshold 50/min under 12mo, 40/min 12-59mo. */
  | "pneumonia"
  /** ANC danger signs by voice only. No device: swelling, headache,
   *  blurred vision, bleeding, reduced fetal movement, fits. */
  | "pregnancy"
  /** Weight spoken aloud from the kit scale, plus the IMCI sign
   *  "feels cold to touch" and "not feeding". Threshold 2.5 kg. */
  | "newborn"
  /** EPI card, camera-read handwriting, checked against the schedule. */
  | "immunisation";

export type Severity = "emergency" | "refer" | "treat" | "routine";

/**
 * App languages. There is no English UI — the users are Urdu and Sindhi
 * speaking health workers. English appears only in code and dev docs.
 *
 * Voice caveat, handled in lib/voice: Android ships a reliable ur-PK TTS
 * voice, but sd-PK is not present on many devices. When Sindhi text is
 * selected and no Sindhi voice exists, speak with the Urdu voice and keep
 * the Sindhi text on screen. Never fall silent.
 */
export type Lang = "ur" | "sd";

/* ------------------------------------------------------------------ */
/* Readings — anything measured, however it was captured               */
/* ------------------------------------------------------------------ */

export type ReadingSource =
  | "ocr"      // camera read a printed scale / device display / card
  | "count"    // app-timed tally (respiratory rate)
  | "voice"    // spoken by the worker
  | "manual";  // typed as a fallback

export interface Reading {
  key: string;             // "muac_cm" | "systolic" | "weight_kg" | ...
  value: number;
  unit: string;            // "cm" | "mmHg" | "kg" | "C" | "per_min"
  source: ReadingSource;
  confidence?: number;     // 0..1, OCR only
  photoId?: string;        // local blob id of the evidence photo
  at: string;              // ISO timestamp
}

/* ------------------------------------------------------------------ */
/* Protocol questions — the app decides which to ask, from what it has */
/* ------------------------------------------------------------------ */

export interface Question {
  id: string;
  /** Spoken aloud by TTS. Keep it one short sentence. */
  prompt: Record<Lang, string>;
  /** Spoken options. First match wins on loose voice matching. */
  options: Array<{
    id: string;
    label: Record<Lang, string>;
    /** Spoken forms the recogniser might return for this option. */
    accept: string[];
    value: boolean | string | number;
  }>;
  /** True when a positive answer is itself a danger sign. */
  dangerSign?: boolean;
}

export interface Answer {
  questionId: string;
  optionId: string;
  value: boolean | string | number;
  viaVoice: boolean;
  at: string;
}

/* ------------------------------------------------------------------ */
/* Guidance — what the worker must actually do                         */
/* ------------------------------------------------------------------ */

export interface Action {
  /** Spoken and shown. Imperative, one instruction. */
  text: Record<Lang, string>;
  urgent: boolean;
}

/** One line of the arithmetic shown on screen and kept for audit. */
export interface EvidenceLine {
  label: Record<Lang, string>;
  value: string;
  /** Set when this line is the threshold the decision turned on. */
  decisive?: boolean;
}

export interface Guidance {
  severity: Severity;
  /** Short classification, e.g. "شدید غذائی کمی". */
  title: Record<Lang, string>;
  /** The single instruction, e.g. "آج ہی BHU بھیجیں". */
  headline: Record<Lang, string>;
  actions: Action[];
  /** The visible arithmetic: measurement, threshold, gap. */
  evidence: EvidenceLine[];
  /** Named rule the decision came from, e.g. "National IMAM guideline". */
  rule: Record<Lang, string>;
  /** Days until the follow-up visit, null when none. */
  followUpDays: number | null;
  /** Where to send, when referring. */
  referTo?: Record<Lang, string>;
}

/* ------------------------------------------------------------------ */
/* Visits — append-only events, which is why sync has no conflicts     */
/* ------------------------------------------------------------------ */

export type VisitStatus = "draft" | "complete";

export interface Visit {
  id: string;                 // uuid, generated on device
  kind: CaseKind;
  household: string;          // "HH 0431"
  patientName: string;
  ageMonths?: number;         // children
  gestationWeeks?: number;    // pregnancy
  /** Raw speech, kept verbatim for audit. */
  transcript: string;
  /** Fields the model pulled out of the transcript. */
  intake: Record<string, string | number | boolean>;
  readings: Reading[];
  answers: Answer[];
  guidance: Guidance | null;
  status: VisitStatus;
  /** Set when the on-device reader was not confident and deferred. */
  deferred?: { reason: string; photoId?: string };
  lhwId: string;
  startedAt: string;
  completedAt?: string;
  /** Sync bookkeeping. Never mutated after upload. */
  syncedAt?: string;
}

/* ------------------------------------------------------------------ */
/* Voice — one interface, two implementations (native + web)           */
/* ------------------------------------------------------------------ */

export interface SpeakOptions {
  lang?: Lang;
  /** Interrupt anything currently being spoken. */
  interrupt?: boolean;
}

export interface ListenResult {
  transcript: string;
  /** False when recognition failed or the user said nothing. */
  ok: boolean;
  /** True when it ran without a network (native recogniser, offline pack). */
  offline?: boolean;
}

/**
 * Implemented twice:
 *   lib/voice/native.ts  — Capacitor plugins → Android STT/TTS, works offline
 *   lib/voice/web.ts     — Web Speech API, browser fallback for judges
 * Chosen at runtime by lib/voice/index.ts.
 */
export interface VoiceEngine {
  readonly kind: "native" | "web";
  available(): Promise<boolean>;
  speak(text: string, opts?: SpeakOptions): Promise<void>;
  stopSpeaking(): Promise<void>;
  listen(opts?: { lang?: Lang; timeoutMs?: number }): Promise<ListenResult>;
  stopListening(): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* Offline store                                                       */
/* ------------------------------------------------------------------ */

export interface StoredPhoto {
  id: string;
  blob: Blob;
  visitId: string;
  at: string;
}

export interface SyncState {
  pending: number;
  lastSyncAt: string | null;
  online: boolean;
}

export interface Store {
  init(): Promise<void>;
  putVisit(v: Visit): Promise<void>;
  getVisit(id: string): Promise<Visit | null>;
  listVisits(limit?: number): Promise<Visit[]>;
  /** Visits not yet uploaded, oldest first. */
  outbox(): Promise<Visit[]>;
  markSynced(ids: string[], at: string): Promise<void>;
  putPhoto(p: StoredPhoto): Promise<void>;
  getPhoto(id: string): Promise<StoredPhoto | null>;
  syncState(): Promise<SyncState>;
}

/* ------------------------------------------------------------------ */
/* Protocol engine — the deterministic core                            */
/* ------------------------------------------------------------------ */

export interface ProtocolInput {
  kind: CaseKind;
  ageMonths?: number;
  gestationWeeks?: number;
  readings: Reading[];
  answers: Answer[];
}

export interface ProtocolFlow {
  kind: CaseKind;
  /** Spoken opening line for this case. */
  intro: Record<Lang, string>;
  /** Readings this case requires before it can conclude. */
  requires: Array<{ key: string; unit: string; prompt: Record<Lang, string> }>;
  /** Which questions to ask, given what is known so far. */
  nextQuestions(input: ProtocolInput): Question[];
  /** Pure function. Same input always gives the same guidance. */
  classify(input: ProtocolInput): Guidance;
}

/* ------------------------------------------------------------------ */
/* Sync API — app/api/sync                                             */
/* ------------------------------------------------------------------ */

export interface SyncRequest {
  lhwId: string;
  visits: Visit[];
}

export interface SyncResponse {
  accepted: string[];
  /** Readings the cloud re-read for deferred photos. */
  resolved: Array<{ visitId: string; readings: Reading[]; note: string }>;
  at: string;
}
