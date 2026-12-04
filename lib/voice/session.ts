/**
 * lib/voice/session.ts
 *
 * The conversation driver. This is the part of Bina Net a Lady Health Worker
 * actually experiences: the app asks, she answers, the app repeats back what
 * it understood, and it only accepts a clinical number after she has
 * confirmed it out loud.
 *
 * Rules this file obeys, in priority order:
 *
 *   1. NEVER DEADLOCK. Recognition on a cheap Android handset fails in
 *      creative ways: it returns nothing, it returns silence, it hangs, it
 *      never calls back. Every single await in here is bounded by a timeout,
 *      and every failure path leads somewhere.
 *   2. NEVER FALL SILENT. If speech is unavailable the methods still resolve,
 *      and the caller is told to show buttons.
 *   3. RE-PROMPT EXACTLY ONCE. A failed match is re-asked once, more simply.
 *      A third attempt just frustrates her; at that point the UI shows the
 *      option buttons and she taps.
 *   4. NUMBERS ARE CONFIRMED. Anything parsed by numbers.ts is read back and
 *      has to be agreed to before it is returned, because it becomes a
 *      Reading and feeds the deterministic protocol.
 *   5. INTERRUPTIBLE. `abort()` cuts speech and recognition immediately and
 *      every in-flight method resolves instead of hanging.
 */

import type { Answer, Guidance, Lang, ListenResult, Question, VoiceEngine } from "../types";
import { getVoiceEngine, isNullEngine } from "./index";
import { matchOptionDetailed, matchYesNo, type QuestionOption } from "./match";
import { parseSpokenNumber, speakNumber, speakUnit } from "./numbers";

/* ------------------------------------------------------------------ */
/* Spoken phrases. Urdu and Sindhi only, no English, no transliteration */
/* ------------------------------------------------------------------ */

const PHRASES = {
  /** Introduces the list of answers she may say. */
  optionsIntro: { ur: "جواب کے لیے کہیں", sd: "جواب لاءِ چئو" },
  or: { ur: "یا", sd: "يا" },
  notUnderstood: {
    ur: "معاف کیجیے، میں سمجھ نہیں سکی۔",
    sd: "معاف ڪجو، مان سمجهي نه سگهيس.",
  },
  simplerAgain: {
    ur: "میں دوبارہ پوچھتی ہوں۔ صرف ایک لفظ میں جواب دیں۔",
    sd: "مان ٻيهر پڇان ٿي. رڳو هڪ لفظ ۾ جواب ڏيو.",
  },
  useButtons: {
    ur: "براہِ کرم اسکرین پر دکھایا گیا بٹن دبائیں۔",
    sd: "مهرباني ڪري اسڪرين تي ڏيکاريل بٽڻ دٻايو.",
  },
  sayYesOrNo: { ur: "جی ہاں یا نہیں کہیں۔", sd: "ها يا نه چئو." },
  numberPlease: { ur: "نمبر بول کر بتائیں۔", sd: "نمبر ٻڌائي چئو." },
  youSaid: { ur: "آپ نے کہا", sd: "توهان چيو" },
  isThisRight: { ur: "کیا یہ درست ہے؟", sd: "ڇا هي صحيح آهي؟" },
  againPlease: { ur: "ٹھیک ہے، دوبارہ بتائیں۔", sd: "ٺيڪ آهي، ٻيهر ٻڌايو." },
  urgent: { ur: "فوری کام", sd: "فوري ڪم" },
  nowDoThis: { ur: "اب یہ کام کریں۔", sd: "هاڻي هي ڪم ڪريو." },
  daysLater: {
    ur: "دن بعد دوبارہ دیکھنے جائیں۔",
    sd: "ڏينهن کان پوءِ ٻيهر ڏسڻ وڃو.",
  },
  referTo: { ur: "یہاں بھیجیں", sd: "هتي موڪليو" },
  numberNotHeard: {
    ur: "نمبر سمجھ نہیں آیا۔ آہستہ اور صاف بولیں۔",
    sd: "نمبر سمجهه ۾ نه آيو. آرام سان ۽ صاف چئو.",
  },
  numberGiveUp: {
    ur: "نمبر اسکرین پر لکھ دیں۔",
    sd: "نمبر اسڪرين تي لکي ڇڏيو.",
  },
} as const;

/** The pause after each spoken instruction, so she can actually do it. */
const DEFAULT_GAP_MS = 1100;
const DEFAULT_LISTEN_MS = 8000;
const DEFAULT_CONFIRM_MS = 6000;
/** Prompt + one simpler re-prompt. Never a third. */
const ASK_ATTEMPTS = 2;
/** A number gets one more go than a multiple choice: it is harder to say. */
const NUMBER_ATTEMPTS = 3;

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type VoicePhase = "idle" | "speaking" | "listening" | "thinking" | "aborted";

export interface VoiceStatus {
  phase: VoicePhase;
  lang: Lang;
  /** What is being said, or the prompt we are waiting on an answer to. */
  text?: string;
  /** The last transcript, so the UI can show "I heard ...". */
  heard?: string;
  /** 1 for the first attempt, 2 for the simpler re-prompt. */
  attempt?: number;
}

export interface VoiceSessionOptions {
  lang?: Lang;
  /** Inject an engine in tests; otherwise the runtime-selected one is used. */
  engine?: VoiceEngine;
  listenTimeoutMs?: number;
  confirmTimeoutMs?: number;
  /** Pause between spoken actions in readGuidance. */
  gapMs?: number;
  onStatus?: (status: VoiceStatus) => void;
  onTranscript?: (transcript: string, ok: boolean) => void;
  /** Voice has failed twice: the UI must show the option buttons now. */
  onFallback?: (questionId: string) => void;
}

export interface AskOutcome {
  /** null when nothing was understood. */
  answer: Answer | null;
  /** True when the UI must show the option buttons. */
  needsButtons: boolean;
  /** The last thing we heard, verbatim, for the audit transcript. */
  transcript: string;
  attempts: number;
  aborted: boolean;
}

/** Build the Answer a voice reply or a button tap produces. Same shape. */
export function answerFromOption(
  question: Question,
  option: QuestionOption,
  viaVoice: boolean,
): Answer {
  return {
    questionId: question.id,
    optionId: option.id,
    value: option.value,
    viaVoice,
    at: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Resolve with a fallback rather than reject, ever. */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback());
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
        resolve(fallback());
      },
    );
  });
}

function speakBudgetMs(text: string): number {
  return Math.min(50000, 5000 + text.length * 140);
}

/** "ہاں یا نہیں" from the option labels. */
function optionsLine(question: Question, lang: Lang): string {
  const labels = question.options
    .map((o) => (o.label?.[lang] ?? "").trim())
    .filter((l) => l.length > 0);
  if (labels.length === 0) return "";
  return labels.join(` ${PHRASES.or[lang]} `);
}

/* ------------------------------------------------------------------ */
/* VoiceSession                                                        */
/* ------------------------------------------------------------------ */

export class VoiceSession {
  private opts: VoiceSessionOptions;
  private currentLang: Lang;
  private engineRef: VoiceEngine | null;
  /** Bumped by abort(); any in-flight step with an old token bails out. */
  private generation = 0;
  private phase: VoicePhase = "idle";
  private lastSpoken = "";
  private lastHeard = "";
  /** Sleepers waiting on a pause, woken early by abort(). */
  private sleepers = new Set<() => void>();

  constructor(options: VoiceSessionOptions = {}) {
    this.opts = options;
    this.currentLang = options.lang ?? "ur";
    this.engineRef = options.engine ?? null;
  }

  /* ---------------- state ---------------- */

  get lang(): Lang {
    return this.currentLang;
  }

  setLang(lang: Lang): void {
    this.currentLang = lang;
  }

  get status(): VoiceStatus {
    return { phase: this.phase, lang: this.currentLang, text: this.lastSpoken, heard: this.lastHeard };
  }

  /** The last transcript heard, to append to Visit.transcript for audit. */
  get heard(): string {
    return this.lastHeard;
  }

  private emit(phase: VoicePhase, text?: string, attempt?: number): void {
    this.phase = phase;
    const status: VoiceStatus = {
      phase,
      lang: this.currentLang,
      text: text ?? this.lastSpoken,
      heard: this.lastHeard,
      attempt,
    };
    try {
      this.opts.onStatus?.(status);
    } catch {
      /* a UI callback must never break the conversation */
    }
  }

  private async engine(): Promise<VoiceEngine> {
    if (this.engineRef) return this.engineRef;
    this.engineRef = await getVoiceEngine();
    return this.engineRef;
  }

  /**
   * Resolve the engine up front and report whether voice is usable at all,
   * so a screen can decide between "talk to me" and "tap the buttons"
   * before the first question.
   */
  async prepare(): Promise<boolean> {
    const engine = await withTimeout(this.engine(), 6000, () => null as VoiceEngine | null);
    if (!engine || isNullEngine(engine)) return false;
    return withTimeout(engine.available(), 5000, () => false);
  }

  /* ---------------- interruption ---------------- */

  /**
   * Cut everything off now. Safe to call from a button handler, from a
   * screen unmount, or twice in a row.
   */
  abort(): void {
    this.generation += 1;
    this.emit("aborted");
    for (const wake of this.sleepers) {
      try {
        wake();
      } catch {
        /* ignore */
      }
    }
    this.sleepers.clear();
    const engine = this.engineRef;
    if (engine) {
      void engine.stopSpeaking().catch(() => undefined);
      void engine.stopListening().catch(() => undefined);
    }
  }

  async dispose(): Promise<void> {
    this.abort();
    this.phase = "idle";
  }

  private token(): number {
    return this.generation;
  }

  private cancelled(token: number): boolean {
    return token !== this.generation;
  }

  /* ---------------- primitives ---------------- */

  /** Speak one piece of text. Returns false when the session was aborted. */
  private async say(
    text: string,
    lang: Lang,
    token: number,
    interrupt = false,
  ): Promise<boolean> {
    const body = (text ?? "").trim();
    if (body.length === 0) return !this.cancelled(token);
    if (this.cancelled(token)) return false;

    const engine = await this.engine();
    this.lastSpoken = body;
    this.emit("speaking", body);

    await withTimeout(
      engine.speak(body, { lang, interrupt }).then(() => undefined),
      speakBudgetMs(body),
      () => undefined,
    );

    if (this.cancelled(token)) return false;
    this.emit("idle", body);
    return true;
  }

  /** Listen once. Always resolves; ok:false covers silence and every error. */
  private async hear(lang: Lang, token: number, timeoutMs: number): Promise<ListenResult> {
    const fail: ListenResult = { transcript: "", ok: false };
    if (this.cancelled(token)) return fail;

    const engine = await this.engine();
    this.emit("listening", this.lastSpoken);

    // Outer budget sits above the engine's own, so even an engine that
    // forgets to resolve cannot wedge the conversation.
    const result = await withTimeout(
      engine.listen({ lang, timeoutMs }),
      timeoutMs + 3000,
      () => fail,
    );

    if (this.cancelled(token)) return fail;

    this.lastHeard = result.ok ? result.transcript : "";
    this.emit("thinking", this.lastSpoken);
    try {
      this.opts.onTranscript?.(result.transcript ?? "", result.ok === true);
    } catch {
      /* ignore */
    }
    return result;
  }

  /** Interruptible pause. Returns false when aborted while waiting. */
  private pause(ms: number, token: number): Promise<boolean> {
    if (ms <= 0 || this.cancelled(token)) return Promise.resolve(!this.cancelled(token));
    return new Promise<boolean>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.sleepers.delete(finish);
        resolve(!this.cancelled(token));
      };
      const timer = setTimeout(finish, ms);
      this.sleepers.add(finish);
    });
  }

  /* ---------------- announce ---------------- */

  /**
   * Say a result or an instruction. Interrupts whatever is being said,
   * because an announcement is always more current than the prompt it
   * replaces.
   */
  async announce(text: string, lang: Lang = this.currentLang): Promise<void> {
    const token = this.token();
    await this.say(text, lang, token, true);
  }

  /** Say the last utterance again, for the "repeat" button. */
  async repeat(lang: Lang = this.currentLang): Promise<void> {
    if (this.lastSpoken.length === 0) return;
    const token = this.token();
    await this.say(this.lastSpoken, lang, token, true);
  }

  /* ---------------- ask ---------------- */

  /**
   * Ask one protocol question by voice.
   *
   * Speaks the prompt, speaks the options, listens, and matches the reply
   * with match.ts. On a failed match it apologises and re-asks ONCE, more
   * simply: just the option words, nothing else. If that fails too it tells
   * her to use the buttons, calls `onFallback`, and resolves with null, which
   * is the signal to the UI that it owns this question now.
   *
   * Returns null rather than throwing, because a thrown error in the middle
   * of a patient visit is the one outcome we cannot recover from.
   */
  async ask(question: Question, lang: Lang = this.currentLang): Promise<Answer | null> {
    const outcome = await this.askDetailed(question, lang);
    return outcome.answer;
  }

  /** As `ask`, with the detail a UI needs: attempts, transcript, fallback. */
  async askDetailed(question: Question, lang: Lang = this.currentLang): Promise<AskOutcome> {
    const token = this.token();
    const line = optionsLine(question, lang);
    const prompt = question.prompt?.[lang] ?? "";

    const engine = await this.engine();
    if (isNullEngine(engine)) {
      // No speech on this device. Do not apologise, do not pretend to
      // listen: hand the question straight to the buttons.
      this.fallback(question.id);
      return { answer: null, needsButtons: true, transcript: "", attempts: 0, aborted: false };
    }

    let transcript = "";

    for (let attempt = 1; attempt <= ASK_ATTEMPTS; attempt++) {
      this.emit("speaking", prompt, attempt);

      if (attempt === 1) {
        if (!(await this.say(prompt, lang, token))) return this.abortedAsk(transcript, attempt);
        if (line.length > 0) {
          const intro = `${PHRASES.optionsIntro[lang]}: ${line}`;
          if (!(await this.say(intro, lang, token))) return this.abortedAsk(transcript, attempt);
        }
      } else {
        // The simpler re-prompt: apologise, then say only the choices.
        const simpler = `${PHRASES.notUnderstood[lang]} ${PHRASES.simplerAgain[lang]}`;
        if (!(await this.say(simpler, lang, token))) return this.abortedAsk(transcript, attempt);
        const short = line.length > 0 ? line : prompt;
        if (!(await this.say(short, lang, token))) return this.abortedAsk(transcript, attempt);
      }

      const heard = await this.hear(lang, token, this.listenMs);
      if (this.cancelled(token)) return this.abortedAsk(transcript, attempt);
      if (heard.ok) {
        transcript = heard.transcript;
        const match = matchOptionDetailed(heard.transcript, question, lang);
        if (match) {
          this.emit("idle", prompt, attempt);
          return {
            answer: answerFromOption(question, match.option, true),
            needsButtons: false,
            transcript,
            attempts: attempt,
            aborted: false,
          };
        }
      }
    }

    // Two honest tries. Hand it to the buttons.
    await this.say(PHRASES.useButtons[lang], lang, token);
    this.fallback(question.id);
    return {
      answer: null,
      needsButtons: true,
      transcript,
      attempts: ASK_ATTEMPTS,
      aborted: false,
    };
  }

  private abortedAsk(transcript: string, attempts: number): AskOutcome {
    return { answer: null, needsButtons: false, transcript, attempts, aborted: true };
  }

  private fallback(questionId: string): void {
    try {
      this.opts.onFallback?.(questionId);
    } catch {
      /* ignore */
    }
  }

  /** Ask a list of questions in order, stopping at the first that needs the UI. */
  async askMany(
    questions: Question[],
    lang: Lang = this.currentLang,
  ): Promise<{ answers: Answer[]; pending: Question | null; aborted: boolean }> {
    const answers: Answer[] = [];
    for (const q of questions) {
      const outcome = await this.askDetailed(q, lang);
      if (outcome.aborted) return { answers, pending: q, aborted: true };
      if (!outcome.answer) return { answers, pending: q, aborted: false };
      answers.push(outcome.answer);
    }
    return { answers, pending: null, aborted: false };
  }

  /* ---------------- confirm ---------------- */

  /**
   * Yes / no. Re-asks once when the reply is not understood, then gives up
   * and answers false, because a wrongly assumed "yes" is the dangerous one.
   */
  async confirm(text: string, lang: Lang = this.currentLang): Promise<boolean> {
    return (await this.confirmDetailed(text, lang)) === true;
  }

  /** As `confirm`, but null means "never understood", so callers can retry. */
  async confirmDetailed(
    text: string,
    lang: Lang = this.currentLang,
  ): Promise<boolean | null> {
    const token = this.token();
    const engine = await this.engine();
    if (isNullEngine(engine)) return null;

    for (let attempt = 1; attempt <= ASK_ATTEMPTS; attempt++) {
      if (attempt === 1) {
        if (!(await this.say(text, lang, token))) return null;
        if (!(await this.say(PHRASES.sayYesOrNo[lang], lang, token))) return null;
      } else {
        const simpler = `${PHRASES.notUnderstood[lang]} ${PHRASES.sayYesOrNo[lang]}`;
        if (!(await this.say(simpler, lang, token))) return null;
      }

      const heard = await this.hear(lang, token, this.confirmMs);
      if (this.cancelled(token)) return null;
      if (heard.ok) {
        const yn = matchYesNo(heard.transcript, lang);
        if (yn !== null) return yn;
      }
    }

    return null;
  }

  /* ---------------- numbers ---------------- */

  /**
   * Ask for a number, parse it, READ IT BACK and only return it once she has
   * agreed. Any number she speaks becomes clinical data, so an unconfirmed
   * parse is never returned.
   *
   * @param unit a Reading unit key: "kg" | "cm" | "per_min" | ... It is
   *             spoken in her language and read back with the number.
   * @returns the number, or null when it could not be captured by voice, in
   *          which case the UI should offer manual entry.
   */
  async readNumber(
    prompt: string,
    unit: string,
    lang: Lang = this.currentLang,
  ): Promise<number | null> {
    const token = this.token();
    const engine = await this.engine();
    if (isNullEngine(engine)) return null;

    const unitWord = speakUnit(unit, lang);

    for (let attempt = 1; attempt <= NUMBER_ATTEMPTS; attempt++) {
      const head =
        attempt === 1
          ? `${prompt} ${PHRASES.numberPlease[lang]}`
          : `${PHRASES.numberNotHeard[lang]} ${prompt}`;
      if (!(await this.say(head, lang, token))) return null;

      const heard = await this.hear(lang, token, this.listenMs);
      if (this.cancelled(token)) return null;
      if (!heard.ok) continue;

      const value = parseSpokenNumber(heard.transcript, lang);
      if (value === null) continue;

      // Read it back in words: Android's Urdu voice says
      // "گیارہ اعشاریہ پانچ" far more clearly than it reads "11.5".
      const spoken = speakNumber(value, lang);
      const readback = unitWord.length > 0 ? `${spoken} ${unitWord}` : spoken;
      const agreed = await this.confirmDetailed(
        `${PHRASES.youSaid[lang]} ${readback}. ${PHRASES.isThisRight[lang]}`,
        lang,
      );
      if (this.cancelled(token)) return null;
      if (agreed === true) return value;

      // "No" or "did not understand": say so plainly and go round again.
      if (attempt < NUMBER_ATTEMPTS) {
        if (!(await this.say(PHRASES.againPlease[lang], lang, token))) return null;
      }
    }

    await this.say(PHRASES.numberGiveUp[lang], lang, token);
    return null;
  }

  /* ---------------- guidance ---------------- */

  /**
   * Read the result out loud: classification, then the single headline, then
   * every action in order with a pause after each so she can actually do it.
   * Urgent actions are spoken FIRST and each one is repeated once, because
   * that is the instruction that decides whether a child reaches a facility.
   */
  async readGuidance(guidance: Guidance, lang: Lang = this.currentLang): Promise<void> {
    const token = this.token();
    const gap = this.gapMs;

    const title = guidance.title?.[lang] ?? "";
    if (title.length > 0) {
      if (!(await this.say(title, lang, token, true))) return;
      if (!(await this.pause(Math.round(gap / 2), token))) return;
    }

    const headline = guidance.headline?.[lang] ?? "";
    if (headline.length > 0) {
      if (!(await this.say(headline, lang, token))) return;
      if (!(await this.pause(gap, token))) return;
    }

    const actions = guidance.actions ?? [];
    const urgent = actions.filter((a) => a.urgent);
    const routine = actions.filter((a) => !a.urgent);

    if (urgent.length > 0) {
      if (!(await this.say(PHRASES.urgent[lang], lang, token))) return;
      for (const action of urgent) {
        const text = action.text?.[lang] ?? "";
        if (text.length === 0) continue;
        if (!(await this.say(text, lang, token))) return;
        if (!(await this.pause(Math.round(gap / 2), token))) return;
        // repeated once, on purpose
        if (!(await this.say(text, lang, token))) return;
        if (!(await this.pause(gap, token))) return;
      }
    }

    if (routine.length > 0) {
      if (!(await this.say(PHRASES.nowDoThis[lang], lang, token))) return;
      for (const action of routine) {
        const text = action.text?.[lang] ?? "";
        if (text.length === 0) continue;
        if (!(await this.say(text, lang, token))) return;
        if (!(await this.pause(gap, token))) return;
      }
    }

    const referTo = guidance.referTo?.[lang];
    if (referTo && (guidance.severity === "emergency" || guidance.severity === "refer")) {
      if (!(await this.say(`${PHRASES.referTo[lang]}: ${referTo}`, lang, token))) return;
      if (!(await this.pause(Math.round(gap / 2), token))) return;
    }

    if (typeof guidance.followUpDays === "number" && guidance.followUpDays > 0) {
      const days = speakNumber(guidance.followUpDays, lang);
      await this.say(`${days} ${PHRASES.daysLater[lang]}`, lang, token);
    }

    this.emit("idle");
  }

  /* ---------------- tuning ---------------- */

  private get listenMs(): number {
    return Math.max(2000, this.opts.listenTimeoutMs ?? DEFAULT_LISTEN_MS);
  }

  private get confirmMs(): number {
    return Math.max(2000, this.opts.confirmTimeoutMs ?? DEFAULT_CONFIRM_MS);
  }

  private get gapMs(): number {
    return Math.max(0, this.opts.gapMs ?? DEFAULT_GAP_MS);
  }
}

/** Factory, for callers that would rather not use `new`. */
export function createVoiceSession(options: VoiceSessionOptions = {}): VoiceSession {
  return new VoiceSession(options);
}
