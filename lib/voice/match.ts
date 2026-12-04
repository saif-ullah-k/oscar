/**
 * lib/voice/match.ts
 *
 * Fuzzy matching of a messy speech transcript onto a Question option.
 *
 * Why this file is not trivial:
 *   The Android recogniser running `ur-PK` returns whatever spelling its
 *   language model prefers. The same spoken word comes back with different
 *   ya / he / kaf variants on different handsets, and a Sindhi speaker's
 *   answer recognised by an Urdu model comes back in Urdu-ish letters.
 *   So we never compare raw strings. Everything on both sides goes through
 *   `normalize()` first, and after that we accept exact, token, substring
 *   and edit-distance-1 hits.
 *
 * Normalisation does, in order:
 *   1. NFKC, strip zero-width / bidi marks
 *   2. strip harakat, tatweel and Urdu punctuation (but keep 11.5 intact)
 *   3. convert Arabic-Indic and extended Arabic-Indic digits to Latin
 *   4. fold Arabic/Urdu/Sindhi letter variants onto one canonical letter
 *      (ya variants -> U+06CC, kaf variants -> U+06A9, he variants -> U+06C1,
 *      retroflex/implosive Sindhi letters -> their Urdu neighbour, ...)
 *      This deliberately collapses the Sindhi letters onto the Urdu ones,
 *      because that is exactly the confusion an Urdu recogniser produces
 *      when it is fed Sindhi speech.
 *   5. collapse doubled letters (Sindhi six and Urdu six then agree)
 *   6. collapse whitespace
 */

import type { Lang, Question } from "../types";

export type QuestionOption = Question["options"][number];

export type MatchVia = "exact" | "token" | "substring" | "fuzzy" | "digits";

export interface OptionMatch {
  option: QuestionOption;
  /** 0..100. Anything at or above ACCEPT_SCORE is treated as a real answer. */
  score: number;
  via: MatchVia;
  /** The accept string that produced the hit, useful when debugging on device. */
  candidate: string;
}

/** Below this we refuse to guess and let the caller re-prompt. */
export const ACCEPT_SCORE = 60;

/* ------------------------------------------------------------------ */
/* Digits                                                              */
/* ------------------------------------------------------------------ */

/**
 * Arabic-Indic (U+0660..) and extended Arabic-Indic / Urdu (U+06F0..)
 * digits to Latin, plus the Arabic decimal and thousands separators.
 * Exported because numbers.ts needs the same pass.
 */
export function latinDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const c = ch.codePointAt(0) as number;
    if (c >= 0x0660 && c <= 0x0669) out += String.fromCharCode(48 + (c - 0x0660));
    else if (c >= 0x06f0 && c <= 0x06f9) out += String.fromCharCode(48 + (c - 0x06f0));
    else if (c === 0x066b) out += "."; // arabic decimal separator
    else if (c === 0x066c) out += ""; // arabic thousands separator
    else out += ch;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Normalisation                                                       */
/* ------------------------------------------------------------------ */

/**
 * Letter folding table. Keys and values are explicit code points so that
 * nobody "tidies up" a look-alike character by accident later.
 */
const FOLD: Record<string, string> = {
  "آ": "ا", // alef madda -> alef
  "أ": "ا", // alef hamza above -> alef
  "إ": "ا", // alef hamza below -> alef
  "ٱ": "ا", // alef wasla -> alef
  "ى": "ی", // alef maksura -> farsi ya
  "ي": "ی", // arabic ya -> farsi ya
  "ے": "ی", // bari ya -> farsi ya
  "ۓ": "ی", // bari ya hamza -> farsi ya
  "ۍ": "ی", // sindhi/pashto ya tail -> farsi ya
  "ې": "ی", // e -> farsi ya
  "ئ": "ی", // ya hamza -> farsi ya
  "ك": "ک", // arabic kaf -> keheh
  "ڪ": "ک", // sindhi swash kaf -> keheh
  "ق": "ک", // qaf -> keheh
  "ه": "ہ", // arabic/sindhi he -> heh goal
  "ھ": "ہ", // do-chashmi he -> heh goal
  "ۂ": "ہ", // heh goal hamza -> heh goal
  "ۃ": "ہ", // teh marbuta goal -> heh goal
  "ۀ": "ہ", // heh with yeh above -> heh goal
  "ة": "ہ", // teh marbuta -> heh goal
  "ؤ": "و", // waw hamza -> waw
  "ۄ": "و",
  "ۅ": "و",
  "ۆ": "و",
  "ۇ": "و",
  "ۈ": "و",
  "ۋ": "و",
  "ٹ": "ت", // urdu tteh -> teh
  "ٺ": "ت", // sindhi tteheh -> teh
  "ٽ": "ت", // sindhi teh three dots -> teh
  "ٿ": "ت", // sindhi teheh -> teh
  "ط": "ت", // tah -> teh
  "ث": "س", // theh -> seen
  "ص": "س", // sad -> seen
  "ض": "ز", // dad -> zain
  "ظ": "ز", // zah -> zain
  "ذ": "ز", // thal -> zain
  "ژ": "ز", // jeh -> zain
  "ڈ": "د", // urdu ddal -> dal
  "ڊ": "د", // sindhi dal dot -> dal
  "ڋ": "د",
  "ڌ": "د", // sindhi dahal -> dal
  "ڍ": "د", // sindhi ddahal -> dal
  "ڏ": "د", // sindhi dal three dots -> dal
  "ڑ": "ر", // urdu rreh -> reh
  "ڙ": "ر", // sindhi reh four dots -> reh
  "ٻ": "ب", // sindhi beeh -> beh
  "ڀ": "ب", // sindhi beheh -> beh
  "ڃ": "ج", // sindhi nyeh -> jeem
  "ڄ": "ج", // sindhi dyeh -> jeem
  "ڇ": "چ", // sindhi tcheheh -> cheh
  "ڱ": "گ", // sindhi ngoeh -> gaf
  "ڳ": "گ", // sindhi gueh -> gaf
  "ګ": "گ", // kaf ring -> gaf
  "ں": "ن", // noon ghunna -> noon
  "ڻ": "ن", // sindhi rnoon -> noon
  "ع": "", // ain dropped: recognisers drop it constantly
  "ء": "", // hamza dropped
};

/** Normalise one string for comparison. Idempotent. */
export function normalize(input: string): string {
  if (!input) return "";
  let s = String(input);
  try {
    s = s.normalize("NFKC");
  } catch {
    /* a few engines throw on NFKC; carry on unnormalised rather than fail */
  }
  // zero-width, bidi controls, soft hyphen
  s = s.replace(/[​-‏‪-‮⁠﻿­]/g, "");
  // harakat, Quranic marks, tatweel
  s = s.replace(/[ً-ٰٟۖ-ۭـ]/g, "");
  s = latinDigits(s);
  // Protect a decimal point that sits between digits, clear all other
  // punctuation, then restore it.
  s = s.replace(/(\d)\s*[.]\s*(\d)/g, "$1$2");
  s = s.replace(
    /[.,!?;:'"()[\]{}\-_/\\،؛؟۔٪‘’“”]/g,
    " ",
  );
  s = s.replace(//g, ".");
  let folded = "";
  for (const ch of s) {
    const f = FOLD[ch];
    folded += f === undefined ? ch : f;
  }
  // collapse doubled letters, never digits
  folded = folded.replace(/([^\s\d])\1+/gu, "$1");
  return folded.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Normalised whitespace-separated tokens. */
export function tokenize(input: string): string[] {
  const n = normalize(input);
  return n.length === 0 ? [] : n.split(" ");
}

/* ------------------------------------------------------------------ */
/* Edit distance                                                       */
/* ------------------------------------------------------------------ */

/**
 * Levenshtein distance, bounded. Returns `max + 1` as soon as it is clear
 * the real distance exceeds `max`, so the common "not even close" case is
 * cheap. Operates on code points so Urdu letters count as one unit.
 */
export function editDistance(a: string, b: string, max = 2): number {
  if (a === b) return 0;
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > max) return max + 1;
  if (x.length === 0) return y.length;
  if (y.length === 0) return x.length;

  let prev = new Array<number>(y.length + 1);
  let cur = new Array<number>(y.length + 1);
  for (let j = 0; j <= y.length; j++) prev[j] = j;

  for (let i = 1; i <= x.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return prev[y.length];
}

/** True when the two strings differ by at most one edit. */
export function within1(a: string, b: string): boolean {
  if (a.length < 3 || b.length < 3) return a === b;
  return editDistance(a, b, 1) <= 1;
}

/* ------------------------------------------------------------------ */
/* Candidate scoring                                                   */
/* ------------------------------------------------------------------ */

/**
 * Everything we are willing to hear for one option: its explicit accept
 * forms first (they are hand written for exactly this purpose), then the
 * visible labels in both languages, then the option id.
 * `lang` only decides which label is tried first; both are always allowed,
 * because a Sindhi answer often comes back in Urdu letters and the reverse.
 */
export function candidatesFor(option: QuestionOption, lang: Lang): string[] {
  const other: Lang = lang === "ur" ? "sd" : "ur";
  const raw = [...option.accept, option.label[lang], option.label[other], option.id];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    if (typeof r !== "string") continue;
    const n = normalize(r);
    if (n.length === 0 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

interface Scored {
  score: number;
  via: MatchVia;
  candidate: string;
}

/** Score one normalised candidate against an already normalised transcript. */
function scoreCandidate(hay: string, hayTokens: string[], cand: string): Scored | null {
  if (cand.length === 0) return null;

  if (hay === cand) return { score: 100, via: "exact", candidate: cand };

  // a whole token equals the candidate, i.e. the answer sits in a sentence
  if (hayTokens.includes(cand)) return { score: 92, via: "token", candidate: cand };

  // A multi-word candidate appearing verbatim, on word boundaries. The
  // boundaries matter: the Urdu word for "yes" is a substring of several
  // ordinary words, and matching it mid-word would accept a "yes" she never
  // said. Clinical confirmations go through here, so this stays strict.
  const padded = ` ${hay} `;
  if (cand.length >= 2 && padded.includes(` ${cand} `)) {
    // longer candidates are more trustworthy than two-letter ones
    const bonus = Math.min(Array.from(cand).length, 12) * 0.5;
    return { score: 78 + bonus, via: "substring", candidate: cand };
  }

  // Mid-word containment, only for candidates long enough that an accident
  // is implausible.
  if (Array.from(cand).length >= 5 && hay.includes(cand)) {
    return { score: 72, via: "substring", candidate: cand };
  }

  // The worker said less than the full candidate, e.g. one word of a
  // two-word accept form. Again on word boundaries.
  if (Array.from(hay).length >= 3 && ` ${cand} `.includes(` ${hay} `)) {
    return { score: 74, via: "substring", candidate: cand };
  }

  if (within1(hay, cand)) return { score: 70, via: "fuzzy", candidate: cand };

  for (const t of hayTokens) {
    if (within1(t, cand)) return { score: 64, via: "fuzzy", candidate: cand };
  }

  return null;
}

/** Bare Latin / Arabic-Indic numbers present in the transcript. */
function digitsIn(hay: string): number[] {
  const out: number[] = [];
  const re = /\d+(?:\.\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(hay)) !== null) {
    const v = Number(m[0]);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

/**
 * Best option for a transcript, or null when nothing is close enough.
 * Options are scanned in order and ties go to the earlier option, which is
 * the "first match wins" rule promised in lib/types.ts.
 */
export function matchOptionDetailed(
  transcript: string,
  question: Question,
  lang: Lang,
): OptionMatch | null {
  const hay = normalize(transcript);
  if (hay.length === 0) return null;
  const hayTokens = hay.split(" ");
  const nums = digitsIn(hay);

  let best: OptionMatch | null = null;

  for (const option of question.options) {
    let local: Scored | null = null;

    for (const cand of candidatesFor(option, lang)) {
      const s = scoreCandidate(hay, hayTokens, cand);
      if (s && (!local || s.score > local.score)) local = s;
    }

    // numeric option values spoken back as a digit string
    if (typeof option.value === "number" && nums.includes(option.value)) {
      const s: Scored = { score: 95, via: "digits", candidate: String(option.value) };
      if (!local || s.score > local.score) local = s;
    }

    if (local && local.score >= ACCEPT_SCORE && (!best || local.score > best.score)) {
      best = { option, score: local.score, via: local.via, candidate: local.candidate };
    }
  }

  return best;
}

/** Convenience wrapper: just the option, or null. */
export function matchOption(
  transcript: string,
  question: Question,
  lang: Lang,
): QuestionOption | null {
  return matchOptionDetailed(transcript, question, lang)?.option ?? null;
}

/** True when the transcript matches any of the given accept forms. */
export function matchAny(transcript: string, accept: string[]): boolean {
  const hay = normalize(transcript);
  if (hay.length === 0) return false;
  const hayTokens = hay.split(" ");
  for (const a of accept) {
    const cand = normalize(a);
    const s = scoreCandidate(hay, hayTokens, cand);
    if (s && s.score >= ACCEPT_SCORE) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Yes / No                                                            */
/* ------------------------------------------------------------------ */

/**
 * Affirmatives and negatives in both languages. Both lists are always
 * tried regardless of the selected language.
 */
export const YES_WORDS: string[] = [
  // Urdu
  "ہاں",
  "جی",
  "جی ہاں",
  "ہاں جی",
  "بالکل",
  "ٹھیک",
  "ٹھیک ہے",
  "صحیح",
  "درست",
  "ہو گیا",
  "موجود",
  // Sindhi
  "ها",
  "هائو",
  "جي ها",
  "بلڪل",
  "ٺيڪ",
  "ٺيڪ آهي",
  "صحيح",
  "آهي",
];

export const NO_WORDS: string[] = [
  // Urdu
  "نہیں",
  "نہ",
  "ناں",
  "نا",
  "نہیں ہے",
  "جی نہیں",
  "غلط",
  "بالکل نہیں",
  "کچھ نہیں",
  // Sindhi
  "نه",
  "ناهي",
  "ڪونه",
  "ڪو نه",
  "نه آهي",
];

/**
 * Tri-state yes/no. null means "did not understand", so the caller can
 * re-prompt instead of silently assuming an answer.
 *
 * On a tie we return false. A false "yes" would let a wrong clinical number
 * through; a false "no" only costs one more question.
 */
export function matchYesNo(transcript: string, _lang: Lang): boolean | null {
  const hay = normalize(transcript);
  if (hay.length === 0) return null;
  const hayTokens = hay.split(" ");

  const bestOf = (words: string[]): number => {
    let top = 0;
    for (const w of words) {
      const s = scoreCandidate(hay, hayTokens, normalize(w));
      if (s && s.score > top) top = s.score;
    }
    return top;
  };

  const yes = bestOf(YES_WORDS);
  const no = bestOf(NO_WORDS);

  if (yes < ACCEPT_SCORE && no < ACCEPT_SCORE) return null;
  if (no >= yes) return false;
  return true;
}
