/**
 * lib/voice/numbers.ts
 *
 * Spoken Urdu / Sindhi numbers to JS numbers.
 *
 * Everything a Lady Health Worker says out loud that ends up as a Reading
 * passes through here: weight from the kit scale, MUAC in centimetres when
 * the camera could not read the tape, respiratory rate, gestation weeks.
 * It is therefore deliberately conservative: when it is not sure, it returns
 * null and the session re-asks. It never guesses a clinical number.
 *
 * Handled forms
 *   - number words 0..99 plus hundred and thousand, in Urdu and Sindhi
 *   - Arabic-Indic digits, extended Arabic-Indic (Urdu) digits, Latin digits
 *   - decimals spoken with the Urdu/Sindhi word for "point", e.g.
 *     eleven point two -> 11.2, including when the tail is a two-digit word
 *     (two point twenty five -> 2.25)
 *   - the quarter/half words every Pakistani speaker uses for weights:
 *     +0.5, +0.25, -0.25 prefixes and the standalone 1.5 / 2.5 / 0.5 words
 *   - compound units: "two kilo hundred gram" -> 2.1, "eleven cm five mm"
 *     -> 11.5
 *
 * Deliberate non-feature
 *   Two bare numbers with no "point" word and no unit between them (for
 *   example eleven then five) resolve to the FIRST number, not 11.5. Guessing
 *   a decimal point into clinical data is worse than re-asking, and the
 *   session always reads the parsed number back for confirmation anyway.
 */

import type { Lang } from "../types";
import { latinDigits, normalize } from "./match";

/* ------------------------------------------------------------------ */
/* Lexicon source data                                                 */
/* ------------------------------------------------------------------ */

interface Numeral {
  v: number;
  /** Urdu spellings. The first one is what we say back to the worker. */
  ur: string[];
  /** Sindhi spellings, where we are confident of them. */
  sd?: string[];
}

/**
 * 0..99 in Urdu, with Sindhi alongside for the range a health worker
 * actually speaks. Spelling variants matter less than they look: every entry
 * is passed through normalize() before use, which folds the ya / he / kaf /
 * retroflex variants together, so one spelling covers a family of them.
 */
const NUMERALS: Numeral[] = [
  { v: 0, ur: ["صفر"], sd: ["ٻڙي", "صفر"] },
  { v: 1, ur: ["ایک"], sd: ["هڪ"] },
  { v: 2, ur: ["دو"], sd: ["ٻه"] },
  { v: 3, ur: ["تین"], sd: ["ٽي"] },
  { v: 4, ur: ["چار"], sd: ["چار"] },
  { v: 5, ur: ["پانچ"], sd: ["پنج"] },
  { v: 6, ur: ["چھ", "چھے", "چھو"], sd: ["ڇهه"] },
  { v: 7, ur: ["سات"], sd: ["ست"] },
  { v: 8, ur: ["آٹھ"], sd: ["اٺ"] },
  { v: 9, ur: ["نو"], sd: ["نو"] },
  { v: 10, ur: ["دس"], sd: ["ڏهه"] },
  { v: 11, ur: ["گیارہ"], sd: ["يارهن"] },
  { v: 12, ur: ["بارہ"], sd: ["ٻارهن"] },
  { v: 13, ur: ["تیرہ"], sd: ["تيرهن"] },
  { v: 14, ur: ["چودہ"], sd: ["چوڏهن"] },
  { v: 15, ur: ["پندرہ"], sd: ["پندرهن"] },
  { v: 16, ur: ["سولہ"], sd: ["سورهن"] },
  { v: 17, ur: ["سترہ"], sd: ["سترهن"] },
  { v: 18, ur: ["اٹھارہ"], sd: ["ارڙهن"] },
  { v: 19, ur: ["انیس"], sd: ["اوڻويهه"] },
  { v: 20, ur: ["بیس"], sd: ["ويهه"] },
  { v: 21, ur: ["اکیس"], sd: ["ايڪويهه"] },
  { v: 22, ur: ["بائیس"], sd: ["ٻاويهه"] },
  { v: 23, ur: ["تیئس"], sd: ["ٽيويهه"] },
  { v: 24, ur: ["چوبیس"], sd: ["چوويهه"] },
  { v: 25, ur: ["پچیس"], sd: ["پنجويهه"] },
  { v: 26, ur: ["چھبیس"], sd: ["ڇهويهه"] },
  { v: 27, ur: ["ستائیس"], sd: ["ستاويهه"] },
  { v: 28, ur: ["اٹھائیس"], sd: ["اٺاويهه"] },
  { v: 29, ur: ["انتیس"], sd: ["اوڻٽيهه"] },
  { v: 30, ur: ["تیس"], sd: ["ٽيهه"] },
  { v: 31, ur: ["اکتیس"], sd: ["ايڪٽيهه"] },
  { v: 32, ur: ["بتیس"], sd: ["ٻٽيهه"] },
  { v: 33, ur: ["تینتیس"], sd: ["ٽيٽيهه"] },
  { v: 34, ur: ["چونتیس"], sd: ["چوٽيهه"] },
  { v: 35, ur: ["پینتیس"], sd: ["پنجٽيهه"] },
  { v: 36, ur: ["چھتیس"], sd: ["ڇٽيهه"] },
  { v: 37, ur: ["سینتیس"], sd: ["سٽيهه"] },
  { v: 38, ur: ["اڑتیس"], sd: ["اڙٽيهه"] },
  { v: 39, ur: ["انتالیس"], sd: ["اوڻيتاليهه"] },
  { v: 40, ur: ["چالیس"], sd: ["چاليهه"] },
  { v: 41, ur: ["اکتالیس"] },
  { v: 42, ur: ["بیالیس"] },
  { v: 43, ur: ["تینتالیس"] },
  { v: 44, ur: ["چوالیس"] },
  { v: 45, ur: ["پینتالیس"] },
  { v: 46, ur: ["چھیالیس"] },
  { v: 47, ur: ["سینتالیس"] },
  { v: 48, ur: ["اڑتالیس"] },
  { v: 49, ur: ["انچاس"] },
  { v: 50, ur: ["پچاس"], sd: ["پنجاهه"] },
  { v: 51, ur: ["اکاون"] },
  { v: 52, ur: ["باون"] },
  { v: 53, ur: ["ترپن"] },
  { v: 54, ur: ["چون"] },
  { v: 55, ur: ["پچپن"] },
  { v: 56, ur: ["چھپن"] },
  { v: 57, ur: ["ستاون"] },
  { v: 58, ur: ["اٹھاون"] },
  { v: 59, ur: ["انسٹھ"] },
  { v: 60, ur: ["ساٹھ"], sd: ["سٺ"] },
  { v: 61, ur: ["اکسٹھ"] },
  { v: 62, ur: ["باسٹھ"] },
  { v: 63, ur: ["تریسٹھ"] },
  { v: 64, ur: ["چونسٹھ"] },
  { v: 65, ur: ["پینسٹھ"] },
  { v: 66, ur: ["چھیاسٹھ"] },
  { v: 67, ur: ["سڑسٹھ"] },
  { v: 68, ur: ["اڑسٹھ"] },
  { v: 69, ur: ["انہتر"] },
  { v: 70, ur: ["ستر"], sd: ["ستر"] },
  { v: 71, ur: ["اکہتر"] },
  { v: 72, ur: ["بہتر"] },
  { v: 73, ur: ["تہتر"] },
  { v: 74, ur: ["چوہتر"] },
  { v: 75, ur: ["پچہتر"] },
  { v: 76, ur: ["چھہتر"] },
  { v: 77, ur: ["ستہتر"] },
  { v: 78, ur: ["اٹھہتر"] },
  { v: 79, ur: ["اناسی"] },
  { v: 80, ur: ["اسی"], sd: ["اسي"] },
  { v: 81, ur: ["اکیاسی"] },
  { v: 82, ur: ["بیاسی"] },
  { v: 83, ur: ["تراسی"] },
  { v: 84, ur: ["چوراسی"] },
  { v: 85, ur: ["پچاسی"] },
  { v: 86, ur: ["چھیاسی"] },
  { v: 87, ur: ["ستاسی"] },
  { v: 88, ur: ["اٹھاسی"] },
  { v: 89, ur: ["نواسی"] },
  { v: 90, ur: ["نوے"], sd: ["نوي"] },
  { v: 91, ur: ["اکانوے"] },
  { v: 92, ur: ["بانوے"] },
  { v: 93, ur: ["ترانوے"] },
  { v: 94, ur: ["چورانوے"] },
  { v: 95, ur: ["پچانوے"] },
  { v: 96, ur: ["چھیانوے"] },
  { v: 97, ur: ["ستانوے"] },
  { v: 98, ur: ["اٹھانوے"] },
  { v: 99, ur: ["ننانوے"] },
];

/**
 * Standalone fractional words. These are not politeness, they are how
 * weights are actually spoken: a worker says the word for 2.5 far more often
 * than "two point five".
 */
const FRACTION_WORDS: Numeral[] = [
  { v: 0.5, ur: ["آدھا", "آدھ", "نصف"], sd: ["اڌ"] },
  { v: 1.5, ur: ["ڈیڑھ"], sd: ["ڏيڍ"] },
  { v: 2.5, ur: ["ڈھائی"], sd: ["ڍائي"] },
];

/** Prefix words that shift the number that follows them. */
const FRACTION_PREFIX: Array<{ delta: number; ur: string[]; sd?: string[] }> = [
  { delta: 0.5, ur: ["ساڑھے"], sd: ["ساڍا"] },
  { delta: 0.25, ur: ["سوا"], sd: ["سوا"] },
  { delta: -0.25, ur: ["پونے"], sd: ["پوڻا"] },
];

const MULTIPLIERS: Array<{ v: number; words: string[] }> = [
  { v: 100, words: ["سو", "سؤ", "سئو"] },
  { v: 1000, words: ["ہزار", "هزار"] },
];

/** Decimal point. Urdu and Sindhi forms, plus the loanword workers use. */
const DECIMAL_WORDS: string[] = [
  "اعشاریہ",
  "عشاریہ",
  "اعشاريه",
  "عشاريه",
  "نقطہ",
  "نقطو",
  "پوائنٹ",
  "پوائنٽ",
];

export type UnitKind = "kg" | "g" | "cm" | "mm" | "min" | "week" | "month" | "degree" | "percent";

const UNIT_WORDS: Array<{ kind: UnitKind; words: string[] }> = [
  { kind: "kg", words: ["کلو", "کلوگرام", "کیلو", "کلو گرام", "ڪلو", "ڪلوگرام"] },
  { kind: "g", words: ["گرام", "گرامز"] },
  // Nothing in the LHW kit measures metres, so a bare "metre" is treated as
  // centimetres rather than rejected.
  { kind: "cm", words: ["سینٹی", "سینٹی میٹر", "سنٹی میٹر", "سينٽي", "سينٽي ميٽر", "میٹر", "ميٽر"] },
  { kind: "mm", words: ["ملی میٹر", "ملي ميٽر", "ملی"] },
  { kind: "min", words: ["منٹ", "منٽ"] },
  { kind: "week", words: ["ہفتے", "ہفتہ", "ہفتوں", "هفتا", "هفتن", "هفتي"] },
  { kind: "month", words: ["مہینے", "مہینہ", "مہینوں", "ماہ", "مهينا", "مهينن", "مهيني"] },
  { kind: "degree", words: ["ڈگری", "ڊگري"] },
  { kind: "percent", words: ["فیصد", "سيڪڙو"] },
];

/** Filler that carries no numeric meaning. */
const SKIP_WORDS: string[] = [
  "فی",
  "في",
  "اور",
  "ہے",
  "ہیں",
  "آهي",
  "آهن",
  "تقریبا",
  "تقریباً",
  "تقريبن",
  "کا",
  "کی",
  "کے",
  "جی",
  "میں",
  "جو",
  "وزن",
  "وڄن",
  "تي",
];

/** Spoken names of the Reading units used across the app. */
export const UNIT_SPOKEN: Record<string, Record<Lang, string>> = {
  kg: { ur: "کلوگرام", sd: "ڪلوگرام" },
  g: { ur: "گرام", sd: "گرام" },
  cm: { ur: "سینٹی میٹر", sd: "سينٽي ميٽر" },
  mm: { ur: "ملی میٹر", sd: "ملي ميٽر" },
  per_min: { ur: "فی منٹ", sd: "في منٽ" },
  min: { ur: "منٹ", sd: "منٽ" },
  C: { ur: "ڈگری", sd: "ڊگري" },
  mmHg: { ur: "ملی میٹر پارہ", sd: "ملي ميٽر پارو" },
  weeks: { ur: "ہفتے", sd: "هفتا" },
  months: { ur: "مہینے", sd: "مهينا" },
  years: { ur: "سال", sd: "سال" },
  percent: { ur: "فیصد", sd: "سيڪڙو" },
};

/* ------------------------------------------------------------------ */
/* Lexicon, built once on first use                                    */
/* ------------------------------------------------------------------ */

interface Lexicon {
  /** normalised word -> value */
  words: Map<string, number>;
  /** normalised word -> multiplier */
  mult: Map<string, number>;
  /** normalised word -> additive shift applied to the following number */
  prefix: Map<string, number>;
  decimal: Set<string>;
  units: Map<string, UnitKind>;
  skip: Set<string>;
  /** value -> spoken word per language, for reading a number back */
  say: Map<number, Partial<Record<Lang, string>>>;
  /** longest unit phrase in words, so multi-word units can be looked ahead */
  maxPhrase: number;
}

let LEXICON: Lexicon | null = null;

/**
 * Built lazily rather than at module scope: it keeps this module free of
 * top-level work, which matters because match.ts and numbers.ts reference
 * each other and Next.js may evaluate either one first.
 */
function lex(): Lexicon {
  if (LEXICON) return LEXICON;

  const words = new Map<string, number>();
  const mult = new Map<string, number>();
  const prefix = new Map<string, number>();
  const decimal = new Set<string>();
  const units = new Map<string, UnitKind>();
  const skip = new Set<string>();
  const say = new Map<number, Partial<Record<Lang, string>>>();
  let maxPhrase = 1;

  const put = (map: Map<string, number>, word: string, value: number) => {
    const n = normalize(word);
    if (n.length === 0) return;
    // first spelling wins, so an accidental collision cannot silently
    // redefine a number that already parses
    if (!map.has(n)) map.set(n, value);
  };

  const addNumerals = (list: Numeral[]) => {
    for (const entry of list) {
      for (const w of entry.ur) put(words, w, entry.v);
      for (const w of entry.sd ?? []) put(words, w, entry.v);
      const prev = say.get(entry.v) ?? {};
      if (prev.ur === undefined) prev.ur = entry.ur[0];
      if (prev.sd === undefined && entry.sd && entry.sd.length > 0) prev.sd = entry.sd[0];
      say.set(entry.v, prev);
    }
  };

  addNumerals(NUMERALS);
  addNumerals(FRACTION_WORDS);

  for (const p of FRACTION_PREFIX) {
    for (const w of p.ur) put(prefix, w, p.delta);
    for (const w of p.sd ?? []) put(prefix, w, p.delta);
  }

  for (const m of MULTIPLIERS) for (const w of m.words) put(mult, w, m.v);

  for (const w of DECIMAL_WORDS) {
    const n = normalize(w);
    if (n.length > 0) decimal.add(n);
  }

  for (const u of UNIT_WORDS) {
    for (const w of u.words) {
      const n = normalize(w);
      if (n.length === 0 || units.has(n)) continue;
      units.set(n, u.kind);
      const len = n.split(" ").length;
      if (len > maxPhrase) maxPhrase = len;
    }
  }

  for (const w of SKIP_WORDS) {
    const n = normalize(w);
    if (n.length > 0) skip.add(n);
  }

  // hundred / thousand also need spoken forms for read-back
  say.set(100, { ur: "سو", sd: "سؤ" });
  say.set(1000, { ur: "ہزار", sd: "هزار" });

  LEXICON = { words, mult, prefix, decimal, units, skip, say, maxPhrase };
  return LEXICON;
}

/* ------------------------------------------------------------------ */
/* Tokenising                                                          */
/* ------------------------------------------------------------------ */

type Atom =
  | { t: "num"; v: number }
  | { t: "mult"; v: number }
  | { t: "prefix"; v: number }
  | { t: "dec" }
  | { t: "unit"; kind: UnitKind }
  | { t: "skip" };

function atomsOf(text: string): Atom[] {
  const L = lex();
  // keep digits apart from letters so "5کلو" still parses
  let prepared = latinDigits(text);
  prepared = prepared.replace(/(\d)([^\d\s.])/gu, "$1 $2").replace(/([^\d\s.])(\d)/gu, "$1 $2");
  const tokens = normalize(prepared).split(" ").filter((t) => t.length > 0);

  const atoms: Atom[] = [];
  let i = 0;
  while (i < tokens.length) {
    // multi-word unit phrases first, longest match wins
    let matchedPhrase = false;
    for (let span = Math.min(L.maxPhrase, tokens.length - i); span >= 2; span--) {
      const phrase = tokens.slice(i, i + span).join(" ");
      const kind = L.units.get(phrase);
      if (kind) {
        atoms.push({ t: "unit", kind });
        i += span;
        matchedPhrase = true;
        break;
      }
    }
    if (matchedPhrase) continue;

    const tok = tokens[i];
    i += 1;

    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      const v = Number(tok);
      if (Number.isFinite(v)) atoms.push({ t: "num", v });
      continue;
    }

    const unit = L.units.get(tok);
    if (unit) {
      atoms.push({ t: "unit", kind: unit });
      continue;
    }
    if (L.decimal.has(tok)) {
      atoms.push({ t: "dec" });
      continue;
    }
    const pre = L.prefix.get(tok);
    if (pre !== undefined) {
      atoms.push({ t: "prefix", v: pre });
      continue;
    }
    const num = L.words.get(tok);
    if (num !== undefined) {
      atoms.push({ t: "num", v: num });
      continue;
    }
    const m = L.mult.get(tok);
    if (m !== undefined) {
      atoms.push({ t: "mult", v: m });
      continue;
    }
    if (L.skip.has(tok)) {
      atoms.push({ t: "skip" });
      continue;
    }
    // Unknown word. Ignored on purpose: recognisers pad answers with
    // chatter and one stray word must not void a valid number.
    atoms.push({ t: "skip" });
  }
  return atoms;
}

/* ------------------------------------------------------------------ */
/* Folding atoms into segments                                         */
/* ------------------------------------------------------------------ */

interface Segment {
  value: number;
  unit?: UnitKind;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function foldAtoms(atoms: Atom[]): Segment[] {
  const segments: Segment[] = [];

  let total = 0;
  let cur = 0;
  let seen = false;
  let afterMult = false;
  let decimals: string | null = null;
  let delta = 0;

  const close = (unit?: UnitKind) => {
    if (!seen) {
      // a unit with no number in front of it, e.g. a stray "kilo"
      if (unit && segments.length > 0 && segments[segments.length - 1].unit === undefined) {
        segments[segments.length - 1].unit = unit;
      }
      delta = 0;
      return;
    }
    let v = total + cur;
    if (decimals !== null && decimals.length > 0) {
      const f = Number("0." + decimals);
      if (Number.isFinite(f)) v += f;
    }
    v += delta;
    segments.push(unit ? { value: round3(v), unit } : { value: round3(v) });
    total = 0;
    cur = 0;
    seen = false;
    afterMult = false;
    decimals = null;
    delta = 0;
  };

  for (const a of atoms) {
    switch (a.t) {
      case "num": {
        if (decimals !== null) {
          // after the decimal word the digits are concatenated, so
          // "point twenty five" becomes .25 and "point two" becomes .2
          if (Number.isInteger(a.v)) decimals += String(a.v);
          break;
        }
        if (afterMult && a.v < 100) {
          cur += a.v;
          afterMult = false;
          seen = true;
          break;
        }
        if (seen) {
          // Urdu and Sindhi say 0..99 as single words, so a second bare
          // number starts a new quantity rather than adding to this one.
          close();
        }
        cur = a.v;
        seen = true;
        break;
      }
      case "mult": {
        if (decimals !== null) break;
        if (a.v === 1000) {
          total += (seen && cur !== 0 ? cur : 1) * 1000;
          cur = 0;
        } else {
          cur = (seen && cur !== 0 ? cur : 1) * a.v;
        }
        seen = true;
        afterMult = true;
        break;
      }
      case "prefix": {
        if (seen) close();
        delta = a.v;
        break;
      }
      case "dec": {
        if (decimals === null) decimals = "";
        break;
      }
      case "unit": {
        close(a.kind);
        break;
      }
      case "skip":
      default:
        break;
    }
  }
  close();

  return segments;
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Parse a transcript into a single number, or null when nothing usable was
 * heard. `lang` is accepted for symmetry with the rest of the voice layer;
 * both lexicons are always searched, because an Urdu recogniser is what
 * usually transcribes Sindhi speech and it mixes the two.
 */
export function parseSpokenNumber(text: string, _lang: Lang): number | null {
  if (!text || text.trim().length === 0) return null;

  const segments = foldAtoms(atomsOf(text));
  if (segments.length === 0) return null;

  const find = (kind: UnitKind) => segments.find((s) => s.unit === kind);

  // kilograms plus grams, the way a scale reading is actually spoken
  const kg = find("kg");
  const g = find("g");
  if (kg && g) return round3(kg.value + g.value / 1000);
  if (kg) return round3(kg.value);
  // grams alone are still a weight, so they come back in kilograms:
  // "five hundred gram" for a newborn is 0.5
  if (g) return round3(g.value / 1000);

  // centimetres plus millimetres, for a MUAC tape read out loud
  const cm = find("cm");
  const mm = find("mm");
  if (cm && mm) return round3(cm.value + mm.value / 10);
  if (cm) return round3(cm.value);
  if (mm) return round3(mm.value / 10);

  const other = segments.find((s) => s.unit !== undefined);
  if (other) return round3(other.value);

  return round3(segments[0].value);
}

/**
 * Same, but tells the caller which unit it heard. Useful when a prompt asked
 * for kilograms and the worker answered in grams.
 */
export function parseSpokenQuantity(
  text: string,
  lang: Lang,
): { value: number; unit?: UnitKind } | null {
  const value = parseSpokenNumber(text, lang);
  if (value === null) return null;
  const segments = foldAtoms(atomsOf(text));
  const unit = segments.find((s) => s.unit !== undefined)?.unit;
  return unit ? { value, unit } : { value };
}

/** The word for one value, falling back to Urdu when Sindhi is unknown. */
function wordFor(v: number, lang: Lang): string | null {
  const entry = lex().say.get(v);
  if (!entry) return null;
  return entry[lang] ?? entry.ur ?? entry.sd ?? null;
}

/**
 * Render a number as words so TTS reads it clearly, because Android's Urdu
 * voice handles "گیارہ اعشاریہ پانچ" far better than the glyphs "11.5".
 * Used for the read-back confirmation in session.readNumber.
 */
export function speakNumber(n: number, lang: Lang): string {
  if (!Number.isFinite(n)) return "";
  const neg = n < 0;
  const abs = Math.abs(round3(n));
  const whole = Math.floor(abs);
  // two decimal places is more than any reading in the LHW kit needs
  const fracPart = Math.round((abs - whole) * 100);

  const parts: string[] = [];

  const intWords = (value: number): string => {
    const direct = wordFor(value, lang);
    if (direct) return direct;
    if (value < 100) return String(value);
    if (value < 1000) {
      const h = Math.floor(value / 100);
      const r = value % 100;
      const hw = wordFor(h, lang) ?? String(h);
      const hundred = wordFor(100, lang) ?? "";
      const head = `${hw} ${hundred}`.trim();
      return r === 0 ? head : `${head} ${intWords(r)}`;
    }
    return String(value);
  };

  parts.push(intWords(whole));

  if (fracPart > 0) {
    const point = lang === "sd" ? "اعشاريه" : "اعشاریہ";
    // spoken digit by digit, which is how a decimal is read aloud here
    const digits = String(fracPart).replace(/0+$/, "") || "0";
    const spoken = Array.from(digits)
      .map((d) => wordFor(Number(d), lang) ?? d)
      .join(" ");
    parts.push(point, spoken);
  }

  const out = parts.join(" ").replace(/\s+/g, " ").trim();
  return neg ? `${lang === "sd" ? "منفي" : "منفی"} ${out}` : out;
}

/** Spoken name of a Reading unit, empty string when we have no name for it. */
export function speakUnit(unit: string | undefined, lang: Lang): string {
  if (!unit) return "";
  return UNIT_SPOKEN[unit]?.[lang] ?? "";
}
