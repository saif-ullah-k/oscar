"use client";

/**
 * OSCAR — the React wiring between voice, the protocol engine and the
 * offline store.
 *
 * This file is deliberately the ONLY place in the UI layer that imports a
 * sibling module (lib/protocol, lib/voice, lib/store). Components take props
 * and pages take hooks, so if a sibling renames an export there is exactly
 * one file to fix.
 *
 * Three rules it enforces:
 *   1. No clinical decision is made here. `classify()` in lib/protocol is the
 *      only thing that decides anything; this file just collects fields.
 *   2. Nothing is guessed. A reading the device could not read becomes a
 *      DEFERRED visit with its photo, never an estimate.
 *   3. Every write is a draft until she finishes. Completed visits are frozen
 *      by the store (append-only), so the final write happens exactly once.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  Answer,
  CaseKind,
  Guidance,
  Lang,
  ProtocolFlow,
  ProtocolInput,
  Question,
  Reading,
  ReadingSource,
  SyncState,
  Visit,
} from "@/lib/types";

/* ---- the deterministic clinical core ----------------------------- */
import { FLOWS, classify } from "@/lib/protocol";

/* ---- voice ------------------------------------------------------- */
import {
  engine,
  getVoiceCapability,
  matchOption,
  matchYesNo,
  parseSpokenNumber,
  speakNumber,
  speakUnit,
  voiceSetupNotice,
  type VoiceCapability,
} from "@/lib/voice";

/* ---- offline store ----------------------------------------------- */
import { getStore, newId, subscribeStoreChanges } from "@/lib/store";
import { syncNow, startAutoSync, watchSyncState } from "@/lib/store/sync";
import { getFieldProfile, seedIfEmpty, SEED_LHW_ID, type FieldProfile } from "@/lib/store/seed";
import { savePhoto } from "@/lib/store/photos";

import { LANG_TAG } from "@/lib/i18n";

/* ================================================================== */
/* Voice                                                               */
/* ================================================================== */

/**
 * `engine` from lib/voice is a proxy that resolves native-vs-web at runtime
 * and degrades to a null engine when the handset has no speech at all, so
 * every call below is safe to make unconditionally — it resolves, it never
 * rejects, and the UI simply leads with its tap controls instead.
 */
export type { VoiceCapability };

/* ================================================================== */
/* useVoice — the persistent mic state machine                         */
/* ================================================================== */

export type MicState = "idle" | "listening" | "speaking";

/** How long we wait for her to answer before offering the tap path. */
const LISTEN_TIMEOUT_MS = 9000;

export interface VoiceController {
  state: MicState;
  /** True when a real engine answered. When false the UI must lead with taps. */
  ready: boolean;
  capability: VoiceCapability | null;
  /** The last thing the app said, for the "listen again" button. */
  lastPrompt: string;
  /** The last thing the recogniser returned, shown so she can see it worked. */
  heard: string;
  /** Set when the last listen produced nothing we could use. */
  missed: boolean;
  /**
   * One sentence, in her language, when this handset cannot do what she will
   * expect — no voice installed, no Sindhi voice (so Urdu speaks the Sindhi
   * text), or speech that needs a signal. Null when the device is fine.
   */
  setupNotice: string | null;

  speak(text: string): Promise<void>;
  repeat(): Promise<void>;
  listen(): Promise<string>;
  /** Speak a prompt, then listen. The whole app is built out of this. */
  ask(prompt: string): Promise<string>;
  /** Speak a number back and get a yes / no / no-answer. */
  confirm(prompt: string): Promise<boolean | null>;
  /** Ask for a number and parse it. Null means "do not guess". */
  askNumber(prompt: string): Promise<number | null>;
  cancel(): Promise<void>;
  clearMiss(): void;
}

export function useVoice(lang: Lang): VoiceController {
  const [state, setState] = useState<MicState>("idle");
  const [ready, setReady] = useState(false);
  const [cap, setCap] = useState<VoiceCapability | null>(null);
  const [heard, setHeard] = useState("");
  const [missed, setMissed] = useState(false);
  const [setupNotice, setSetupNotice] = useState<string | null>(null);
  // State, not a ref: it is rendered, and a ref read during render is not
  // guaranteed to be the value React actually painted.
  const [lastPrompt, setLastPrompt] = useState("");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      const [c, usable] = await Promise.all([
        getVoiceCapability(),
        engine.available().catch(() => false),
      ]);
      if (!alive.current) return;
      setCap(c);
      // Readiness is "can this device do voice AT ALL", not "does it have a
      // voice in her language". Those are different questions and conflating
      // them was a bug: a desktop browser has no Urdu or Sindhi TTS voice but
      // recognises speech perfectly and can speak with a substitute, so the
      // app declared voice dead while it was in fact working. A missing
      // language voice is a substitution notice, not a failure — the whole
      // design is that a wrong accent beats silence.
      setReady(usable);
      // One honest sentence when the handset cannot do what she expects:
      // no voice at all, no Sindhi voice, or speech that needs a signal.
      const notice = await voiceSetupNotice(lang);
      if (alive.current) setSetupNotice(notice);
    })();
    return () => {
      alive.current = false;
      // Leaving a screen must silence the phone — she may be in a quiet room.
      void engine.stopSpeaking().catch(() => {});
      void engine.stopListening().catch(() => {});
    };
  }, [lang]);

  const speak = useCallback(
    async (text: string) => {
      if (!text) return;
      setLastPrompt(text);
      setState("speaking");
      try {
        await engine.speak(text, { lang, interrupt: true });
      } catch {
        // Never fall silent *and* stuck: just drop back to idle.
      } finally {
        if (alive.current) setState("idle");
      }
    },
    [lang],
  );

  const repeat = useCallback(async () => {
    if (lastPrompt) await speak(lastPrompt);
  }, [speak, lastPrompt]);

  const listen = useCallback(async () => {
    setState("listening");
    setMissed(false);
    try {
      const res = await engine.listen({ lang, timeoutMs: LISTEN_TIMEOUT_MS });
      const text = res?.ok ? (res.transcript ?? "").trim() : "";
      if (alive.current) {
        setHeard(text);
        setMissed(!text);
      }
      return text;
    } catch {
      if (alive.current) setMissed(true);
      return "";
    } finally {
      if (alive.current) setState("idle");
    }
  }, [lang]);

  const ask = useCallback(
    async (prompt: string) => {
      await speak(prompt);
      return listen();
    },
    [speak, listen],
  );

  const confirm = useCallback(
    async (prompt: string) => {
      const text = await ask(prompt);
      if (!text) return null;
      return matchYesNo(text, lang);
    },
    [ask, lang],
  );

  const askNumber = useCallback(
    async (prompt: string) => {
      const text = await ask(prompt);
      if (!text) return null;
      return parseSpokenNumber(text, lang);
    },
    [ask, lang],
  );

  const cancel = useCallback(async () => {
    try {
      await engine.stopListening();
    } catch {
      /* ignore */
    }
    try {
      await engine.stopSpeaking();
    } catch {
      /* ignore */
    }
    if (alive.current) setState("idle");
  }, []);

  const clearMiss = useCallback(() => setMissed(false), []);

  return useMemo(
    () => ({
      state,
      ready,
      capability: cap,
      lastPrompt,
      heard,
      missed,
      setupNotice,
      speak,
      repeat,
      listen,
      ask,
      confirm,
      askNumber,
      cancel,
      clearMiss,
    }),
    [
      state,
      ready,
      cap,
      lastPrompt,
      heard,
      missed,
      setupNotice,
      speak,
      repeat,
      listen,
      ask,
      confirm,
      askNumber,
      cancel,
      clearMiss,
    ],
  );
}

/** Exposed so a screen can show which locale the TTS is actually using. */
export function voiceTag(lang: Lang): string {
  return LANG_TAG[lang];
}

/**
 * A number plus its unit, spelled out for TTS.
 *
 * Android's Urdu voice reads "يارهن نقطو پنج سينٽي ميٽر" far better than the
 * glyphs "11.5 cm", so number-to-words lives in lib/voice and components
 * compose their sentences through here rather than importing it themselves.
 */
export function numberPhrase(n: number, unit: string | undefined, lang: Lang): string {
  return [speakNumber(n, lang), speakUnit(unit, lang)].filter(Boolean).join(" ");
}

/* ================================================================== */
/* The visit flow                                                      */
/* ================================================================== */

export type Requirement = ProtocolFlow["requires"][number];

export type FlowStage =
  /** Spoken opening line for the case. */
  | { stage: "intro" }
  /** She speaks freely. */
  | { stage: "intake" }
  /** Age in months, or gestation in weeks — thresholds depend on it. */
  | { stage: "age" }
  /** One protocol question, re-derived after every answer. */
  | { stage: "question"; question: Question; index: number; total: number }
  /** One required reading, captured with the right instrument. */
  | { stage: "reading"; req: Requirement }
  | { stage: "guidance"; guidance: Guidance }
  /** A reading could not be taken: the photo goes up, nothing is guessed. */
  | { stage: "deferred" }
  | { stage: "saved" };

/* Private bookkeeping kept inside Visit.intake so a reload resumes. */
const K_INTRO = "_introDone";
const K_INTAKE = "_intakeDone";
const deferKey = (key: string) => `_deferred:${key}`;
const DEFER_REASON = "_deferReason";

function toInput(kind: CaseKind, v: Visit): ProtocolInput {
  return {
    kind,
    ageMonths: v.ageMonths,
    gestationWeeks: v.gestationWeeks,
    readings: v.readings,
    answers: v.answers,
  };
}

function flowFor(kind: CaseKind): ProtocolFlow | null {
  const table = FLOWS as unknown as Record<string, ProtocolFlow | undefined>;
  return table?.[kind] ?? null;
}

function hasDeferral(v: Visit): boolean {
  return Object.keys(v.intake).some((k) => k.startsWith("_deferred:") && v.intake[k] === true);
}

/** Pregnancy is the mother; every other case is the child. */
function needsGestation(kind: CaseKind): boolean {
  return kind === "pregnancy";
}

function blankVisit(kind: CaseKind, lhwId: string): Visit {
  return {
    id: newId(),
    kind,
    household: "",
    patientName: "",
    transcript: "",
    intake: {},
    readings: [],
    answers: [],
    guidance: null,
    status: "draft",
    lhwId,
    startedAt: new Date().toISOString(),
  };
}

function computeStage(kind: CaseKind, flow: ProtocolFlow | null, v: Visit): FlowStage {
  if (v.status === "complete") return { stage: "saved" };
  if (!flow) return { stage: "intro" };
  if (v.intake[K_INTRO] !== true) return { stage: "intro" };
  if (v.intake[K_INTAKE] !== true) return { stage: "intake" };

  if (needsGestation(kind)) {
    if (typeof v.gestationWeeks !== "number") return { stage: "age" };
  } else if (typeof v.ageMonths !== "number") {
    return { stage: "age" };
  }

  const input = toInput(kind, v);

  // Adaptive: the question set is re-derived from everything known so far,
  // which is why readings can unlock further questions below.
  let questions: Question[] = [];
  try {
    questions = flow.nextQuestions(input) ?? [];
  } catch {
    questions = [];
  }
  const pending = questions.filter((q) => !v.answers.some((a) => a.questionId === q.id));
  if (pending.length > 0) {
    return {
      stage: "question",
      question: pending[0],
      index: questions.length - pending.length + 1,
      total: questions.length,
    };
  }

  const missing = (flow.requires ?? []).filter(
    (r) => !v.readings.some((x) => x.key === r.key) && v.intake[deferKey(r.key)] !== true,
  );
  if (missing.length > 0) return { stage: "reading", req: missing[0] };

  // A reading we could not take means we must not conclude.
  if (hasDeferral(v)) return { stage: "deferred" };

  try {
    const g = classify(input);
    if (g) return { stage: "guidance", guidance: g };
  } catch {
    /* fall through */
  }
  return { stage: "deferred" };
}

export interface VisitFlowApi {
  kind: CaseKind;
  lang: Lang;
  flow: ProtocolFlow | null;
  visit: Visit;
  stage: FlowStage;
  /** Rough position in the visit, for the step strip. */
  progress: { done: number; total: number };
  voice: VoiceController;
  profile: FieldProfile | null;
  saving: boolean;

  /** The questions she was actually asked, in order, for the LHS record. */
  askedQuestions: Question[];

  /** Called by the view once the spoken case introduction has finished. */
  beginIntake(): void;
  /** Keep the raw speech verbatim, per the contract. */
  submitIntake(transcript: string): void;
  skipIntake(): void;
  setAge(months: number): void;
  setGestation(weeks: number): void;
  answerQuestion(q: Question, optionId: string, viaVoice: boolean): void;
  /** Match a transcript to an option. Null means re-prompt, never guess. */
  matchAnswer(q: Question, transcript: string): Question["options"][number] | null;
  addReading(r: {
    key: string;
    value: number;
    unit: string;
    source: ReadingSource;
    confidence?: number;
    photoId?: string;
  }): void;
  /** No reading taken: record why, keep the photo, do not estimate. */
  deferReading(key: string, reason: string, photoId?: string): void;
  attachPhoto(blob: Blob): Promise<string | null>;
  /** Freeze the visit and hand it to the outbox. */
  finish(): Promise<void>;
}

export function useVisitFlow(kind: CaseKind, lang: Lang): VisitFlowApi {
  const voice = useVoice(lang);
  const flow = useMemo(() => flowFor(kind), [kind]);
  const [profile, setProfile] = useState<FieldProfile | null>(null);
  const lhwId = profile?.lhw.code ?? SEED_LHW_ID;

  const [visit, setVisit] = useState<Visit>(() => blankVisit(kind, SEED_LHW_ID));
  const [saving, setSaving] = useState(false);
  const [askedQuestions, setAskedQuestions] = useState<Question[]>([]);

  // Field profile: names the real facilities and the supervising LHS.
  useEffect(() => {
    let on = true;
    void (async () => {
      const store = getStore();
      try {
        await store.init();
        await seedIfEmpty(store);
      } catch {
        /* a visit must never be blocked by storage */
      }
      const p = await getFieldProfile(store);
      if (on && p) setProfile(p);
    })();
    return () => {
      on = false;
    };
  }, []);

  // Keep the draft on disk. Fire-and-forget: storage problems degrade to
  // memory inside the store and must not interrupt her.
  const persist = useCallback((v: Visit) => {
    void (async () => {
      try {
        const store = getStore();
        await store.init();
        await store.putVisit(v);
      } catch {
        /* ignore — the store already warns and degrades */
      }
    })();
  }, []);

  const update = useCallback((fn: (v: Visit) => Visit) => setVisit(fn), []);

  /**
   * Keep the draft on disk whenever it changes. This is an effect rather
   * than part of the updater, because a store write is not a pure state
   * transition and React may run an updater twice.
   *
   * The pristine blank visit is skipped, so opening a case and backing
   * straight out does not leave an empty row in the register.
   */
  useEffect(() => {
    if (visit.status === "complete") return;
    if (visit.intake[K_INTRO] !== true) return;
    persist(visit);
  }, [visit, persist]);

  const stage = useMemo(() => computeStage(kind, flow, visit), [kind, flow, visit]);

  /**
   * Leave the intro. The VIEW calls this after the opening line has finished
   * being spoken — not a timer — because speak() interrupts, and a timer
   * would cut the case introduction off mid-sentence.
   */
  const beginIntake = useCallback(() => {
    update((v) =>
      v.intake[K_INTRO] === true ? v : { ...v, intake: { ...v.intake, [K_INTRO]: true } },
    );
  }, [update]);

  const submitIntake = useCallback(
    (transcript: string) => {
      update((v) => ({
        ...v,
        // Verbatim, appended, never overwritten — this is the audit trail.
        transcript: [v.transcript, transcript].filter(Boolean).join(" — "),
        intake: { ...v.intake, [K_INTAKE]: true },
      }));
    },
    [update],
  );

  const skipIntake = useCallback(() => {
    update((v) => ({ ...v, intake: { ...v.intake, [K_INTAKE]: true } }));
  }, [update]);

  const setAge = useCallback(
    (months: number) => update((v) => ({ ...v, ageMonths: months })),
    [update],
  );

  const setGestation = useCallback(
    (weeks: number) => update((v) => ({ ...v, gestationWeeks: weeks })),
    [update],
  );

  const answerQuestion = useCallback(
    (q: Question, optionId: string, viaVoice: boolean) => {
      const option = q.options.find((o) => o.id === optionId);
      if (!option) return;
      // Answer only stores ids, so keep the Question itself for EvidenceBlock.
      setAskedQuestions((prev) => (prev.some((x) => x.id === q.id) ? prev : [...prev, q]));
      const entry: Answer = {
        questionId: q.id,
        optionId: option.id,
        value: option.value,
        viaVoice,
        at: new Date().toISOString(),
      };
      update((v) => ({
        ...v,
        answers: [...v.answers.filter((a) => a.questionId !== q.id), entry],
      }));
    },
    [update],
  );

  const matchAnswer = useCallback(
    (q: Question, transcript: string) => (transcript ? matchOption(transcript, q, lang) : null),
    [lang],
  );

  const addReading = useCallback(
    (r: {
      key: string;
      value: number;
      unit: string;
      source: ReadingSource;
      confidence?: number;
      photoId?: string;
    }) => {
      const reading: Reading = { ...r, at: new Date().toISOString() };
      update((v) => ({
        ...v,
        readings: [...v.readings.filter((x) => x.key !== r.key), reading],
        // Taking a reading clears any earlier deferral of the same key.
        intake: { ...v.intake, [deferKey(r.key)]: false },
      }));
    },
    [update],
  );

  const deferReading = useCallback(
    (key: string, reason: string, photoId?: string) => {
      update((v) => ({
        ...v,
        intake: { ...v.intake, [deferKey(key)]: true, [DEFER_REASON]: reason },
        deferred: { reason, photoId: photoId ?? v.deferred?.photoId },
      }));
    },
    [update],
  );

  const attachPhoto = useCallback(
    async (blob: Blob) => {
      try {
        return await savePhoto(blob, visit.id);
      } catch {
        return null;
      }
    },
    [visit.id],
  );

  const finish = useCallback(async () => {
    setSaving(true);
    const guidance = stage.stage === "guidance" ? stage.guidance : null;
    const done: Visit = {
      ...visit,
      lhwId,
      guidance,
      status: "complete",
      completedAt: new Date().toISOString(),
    };
    try {
      const store = getStore();
      await store.init();
      await store.putVisit(done);
      setVisit(done);
      // Opportunistic: offline this fails quietly and auto-sync retries.
      void syncNow(store, lhwId).catch(() => {});
    } catch {
      // Keep the UI truthful: if it could not be frozen it stays a draft.
    } finally {
      setSaving(false);
    }
  }, [visit, stage, lhwId]);

  const progress = useMemo(() => {
    const qCount = (() => {
      if (!flow) return 0;
      try {
        return flow.nextQuestions(toInput(kind, visit)).length;
      } catch {
        return 0;
      }
    })();
    const total = 2 + Math.max(qCount, 1) + (flow?.requires?.length ?? 0) + 1;
    const order: Record<FlowStage["stage"], number> = {
      intro: 0,
      intake: 1,
      age: 2,
      question: 2 + Math.max(visit.answers.length, 0) + 1,
      reading: 2 + Math.max(qCount, 1) + visit.readings.length + 1,
      deferred: total,
      guidance: total,
      saved: total,
    };
    return { done: Math.min(order[stage.stage], total), total };
  }, [flow, kind, visit, stage.stage]);

  return {
    kind,
    lang,
    flow,
    visit,
    stage,
    progress,
    voice,
    profile,
    saving,
    askedQuestions,
    beginIntake,
    submitIntake,
    skipIntake,
    setAge,
    setGestation,
    answerQuestion,
    matchAnswer,
    addReading,
    deferReading,
    attachPhoto,
    finish,
  };
}

/* ================================================================== */
/* Home screen data                                                    */
/* ================================================================== */

export interface HomeApi {
  visits: Visit[];
  sync: SyncState;
  profile: FieldProfile | null;
  loading: boolean;
  syncing: boolean;
  sendNow(): Promise<void>;
}

const IDLE_SYNC: SyncState = { pending: 0, lastSyncAt: null, online: false };

export function useHome(limit = 30): HomeApi {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [sync, setSync] = useState<SyncState>(IDLE_SYNC);
  const [profile, setProfile] = useState<FieldProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const lhwId = profile?.lhw.code ?? SEED_LHW_ID;

  // Open the store, put the demo register in place once, then read.
  useEffect(() => {
    let on = true;
    const store = getStore();

    const reload = async () => {
      try {
        const list = await store.listVisits(limit);
        if (on) setVisits(list);
      } catch {
        if (on) setVisits([]);
      }
    };

    void (async () => {
      try {
        await store.init();
        await seedIfEmpty(store);
      } catch {
        /* open anyway, with whatever is there */
      }
      const p = await getFieldProfile(store);
      if (!on) return;
      if (p) setProfile(p);
      await reload();
      if (on) setLoading(false);
    })();

    const offChange = subscribeStoreChanges(() => {
      void reload();
    });
    const offSync = watchSyncState(store, (st) => {
      if (on) setSync(st);
    });

    return () => {
      on = false;
      offChange();
      offSync();
    };
  }, [limit]);

  // Background uploader. Reference-counted inside lib/store/sync.
  useEffect(() => {
    const handle = startAutoSync(getStore(), lhwId);
    return () => handle.stop();
  }, [lhwId]);

  const sendNow = useCallback(async () => {
    setSyncing(true);
    try {
      await syncNow(getStore(), lhwId);
    } catch {
      /* syncNow never throws, but belt and braces */
    } finally {
      setSyncing(false);
    }
  }, [lhwId]);

  return { visits, sync, profile, loading, syncing, sendNow };
}
