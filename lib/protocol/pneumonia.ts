/**
 * Pneumonia — the phone is the instrument. It times 60 seconds while the
 * worker taps each breath, and the tally arrives as a "count" reading.
 *
 * Rule: IMNCI, MNCH Program Sindh.
 *   fast breathing + no danger sign -> non-severe pneumonia, treat at home
 *                                      with amoxicillin DT by weight band
 *   chest indrawing OR stopped drinking -> severe pneumonia, secondary care
 *   no fast breathing, no danger sign   -> cough or cold, home care
 *
 * Dosing is never computed here: it is a lookup in AMOXICILLIN_BANDS.
 */

import type { Action, EvidenceLine, Guidance, Lang, ProtocolFlow, ProtocolInput, Question } from "../types";
import {
  AMOXICILLIN_DAYS,
  AMOXICILLIN_DOSES_PER_DAY,
  AMOXICILLIN_TABLET_MG,
  COUGH_COLD_FOLLOW_UP_DAYS,
  DO_NOT_GO_TO_BHU,
  PNEUMONIA_FOLLOW_UP_DAYS,
  REFER_BHU,
  REFER_SECONDARY_CHILD,
  RULES,
  amoxicillinBand,
  fastBreathingThreshold,
  fmt,
  getNumber,
  isAnswered,
  isYes,
  round2,
  yesNoQuestion,
} from "./thresholds";
import type { AmoxicillinBand } from "./thresholds";

export const RR_KEY = "resp_rate_per_min";
export const WEIGHT_KEY = "weight_kg";

export const Q_INDRAWING = "pneu_chest_indrawing";
export const Q_NOT_DRINKING = "pneu_not_drinking";

const QUESTION_INDRAWING: Question = yesNoQuestion(
  Q_INDRAWING,
  {
    sd: "ساهه کڻڻ وقت ٻار جو سينو اندر وڃي ٿو؟",
    ur: "سانس لیتے وقت بچے کا سینہ اندر دھنستا ہے؟",
  },
  true,
);

const QUESTION_NOT_DRINKING: Question = yesNoQuestion(
  Q_NOT_DRINKING,
  {
    sd: "ٻار پيئڻ بلڪل ڇڏي ڏنو آهي؟",
    ur: "بچے نے پینا بالکل چھوڑ دیا ہے؟",
  },
  true,
);

/* ---------- labels ---------- */

const L_RR: Record<Lang, string> = {
  sd: "ساهه في منٽ",
  ur: "سانس فی منٹ",
};
const L_LIMIT: Record<Lang, string> = {
  sd: "عمر مطابق حد (هن تي يا وڌيڪ تيز)",
  ur: "عمر کے مطابق حد (اس پر یا زیادہ تیز)",
};
const L_AGE_BAND: Record<Lang, string> = {
  sd: "عمر (مهينا)",
  ur: "عمر (مہینے)",
};
const L_GAP: Record<Lang, string> = {
  sd: "فرق (ساهه في منٽ)",
  ur: "فرق (سانس فی منٹ)",
};
const L_INDRAWING: Record<Lang, string> = {
  sd: "سينو اندر وڃڻ",
  ur: "سینہ اندر دھنسنا",
};
const L_NOT_DRINKING: Record<Lang, string> = {
  sd: "پيئڻ ڇڏي ڏنو",
  ur: "پینا چھوڑ دیا",
};
const L_WEIGHT: Record<Lang, string> = {
  sd: "وزن (ڪلو)",
  ur: "وزن (کلو)",
};
const L_BAND: Record<Lang, string> = {
  sd: `وزن جو خانو (ڪلو) ۽ ${AMOXICILLIN_TABLET_MG} ملي گرام گوريون في خوراڪ`,
  ur: `وزن کا خانہ (کلو) اور ${AMOXICILLIN_TABLET_MG} ملی گرام گولیاں فی خوراک`,
};
const YES_WORD = "ها";
const NO_WORD = "نه";

/** Tablet counts as words, so text-to-speech does not read "0.5". */
const TABLET_WORDS: Record<string, Record<Lang, string>> = {
  "0.5": { sd: "اَڌ گوري", ur: "آدھی گولی" },
  "1": { sd: "هڪ گوري", ur: "ایک گولی" },
  "2": { sd: "ٻه گوريون", ur: "دو گولیاں" },
  "3": { sd: "ٽي گوريون", ur: "تین گولیاں" },
};

function tabletWords(band: AmoxicillinBand): Record<Lang, string> {
  const key = String(band.tablets);
  const words = TABLET_WORDS[key];
  if (words !== undefined) return words;
  // Every band in the table has a word above; this is a safety net only.
  return { sd: `${fmt(band.tablets)} گوريون`, ur: `${fmt(band.tablets)} گولیاں` };
}

/* ---------- adaptive questioning ---------- */

/**
 * The breath count comes first, from `requires`. Once there is a count, the
 * two questions that decide treat-at-home against refer are asked: chest
 * indrawing and whether the child has stopped drinking. They are asked even
 * when the count is normal, because chest indrawing is severe pneumonia on
 * its own under IMNCI.
 *
 * As soon as either one is a yes the case is settled as severe, so nothing
 * further is asked.
 */
function nextQuestions(input: ProtocolInput): Question[] {
  if (isYes(input, Q_INDRAWING) || isYes(input, Q_NOT_DRINKING)) return [];

  const rr = getNumber(input, RR_KEY);
  if (rr === null) return []; // count the breaths first
  if (fastBreathingThreshold(input.ageMonths) === null) return []; // age out of range

  const out: Question[] = [];
  if (!isAnswered(input, Q_INDRAWING)) out.push(QUESTION_INDRAWING);
  if (!isAnswered(input, Q_NOT_DRINKING)) out.push(QUESTION_NOT_DRINKING);
  return out;
}

/* ---------- classification ---------- */

function doseActions(band: AmoxicillinBand, firstDoseNow: boolean): Action[] {
  const words = tabletWords(band);
  const actions: Action[] = [
    {
      text: {
        sd: `اموڪسيسلن جي ${words.sd}، ڏينهن ۾ ${AMOXICILLIN_DOSES_PER_DAY} ڀيرا، ${AMOXICILLIN_DAYS} ڏينهن تائين ڏيو.`,
        ur: `اموکسیسلن کی ${words.ur}، دن میں ${AMOXICILLIN_DOSES_PER_DAY} بار، ${AMOXICILLIN_DAYS} دن تک دیں۔`,
      },
      urgent: false,
    },
  ];
  if (firstDoseNow) {
    actions.unshift({
      text: {
        sd: `پهرين خوراڪ هاڻي ئي پنهنجي اڳيان ڏيو: ${words.sd}.`,
        ur: `پہلی خوراک ابھی اپنے سامنے دیں: ${words.ur}۔`,
      },
      urgent: true,
    });
  }
  return actions;
}

function bandEvidence(weight: number | null, band: AmoxicillinBand | null): EvidenceLine[] {
  const lines: EvidenceLine[] = [];
  if (weight !== null) lines.push({ label: L_WEIGHT, value: fmt(weight) });
  if (band !== null) {
    lines.push({
      label: L_BAND,
      value: `${fmt(band.minKg)}–${fmt(band.maxKg)} → ${fmt(band.tablets)} (${fmt(band.mgPerDose)})`,
    });
  }
  return lines;
}

function classify(input: ProtocolInput): Guidance {
  const rule = RULES.pneumonia;
  const rr = getNumber(input, RR_KEY);
  const weight = getNumber(input, WEIGHT_KEY);
  const band = amoxicillinBand(weight);
  const limit = fastBreathingThreshold(input.ageMonths);
  const ageText = input.ageMonths === undefined ? "—" : fmt(input.ageMonths);
  const indrawing = isYes(input, Q_INDRAWING);
  const notDrinking = isYes(input, Q_NOT_DRINKING);

  /* --- Severe pneumonia. Checked before anything else, including before
         the breath count, because a danger sign decides on its own. --- */
  if (indrawing || notDrinking) {
    const evidence: EvidenceLine[] = [];
    if (rr !== null) evidence.push({ label: L_RR, value: fmt(rr) });
    if (limit !== null) evidence.push({ label: L_LIMIT, value: fmt(limit) });
    if (indrawing) {
      evidence.push({ label: L_INDRAWING, value: YES_WORD, decisive: true });
      if (notDrinking) evidence.push({ label: L_NOT_DRINKING, value: YES_WORD });
    } else {
      evidence.push({ label: L_INDRAWING, value: NO_WORD });
      evidence.push({ label: L_NOT_DRINKING, value: YES_WORD, decisive: true });
    }
    evidence.push(...bandEvidence(weight, band));

    const actions: Action[] = [
      {
        text: {
          sd: "ٻار کي هاڻي ئي RHC يا ڊي ايڇ ڪيو اسپتال وٺي وڃو.",
          ur: "بچے کو ابھی RHC یا ڈی ایچ کیو ہسپتال لے جائیں۔",
        },
        urgent: true,
      },
      { text: DO_NOT_GO_TO_BHU, urgent: true },
    ];
    if (band !== null) {
      const words = tabletWords(band);
      actions.push({
        text: {
          sd: `وڃڻ کان اڳ اموڪسيسلن جي پهرين خوراڪ ڏيو: ${words.sd}.`,
          ur: `جانے سے پہلے اموکسیسلن کی پہلی خوراک دیں: ${words.ur}۔`,
        },
        urgent: true,
      });
    }
    actions.push({
      text: {
        sd: "رستي ۾ ماءُ جو کير پياريندا رهو.",
        ur: "راستے میں ماں کا دودھ پلاتے رہیں۔",
      },
      urgent: true,
    });
    actions.push({
      text: {
        sd: "ٻار کي ڪپڙي ۾ ويڙهي گرم رکو.",
        ur: "بچے کو کپڑے میں لپیٹ کر گرم رکھیں۔",
      },
      urgent: false,
    });

    return {
      severity: "emergency",
      title: { sd: "سخت نمونيا", ur: "شدید نمونیا" },
      headline: {
        sd: "هاڻي ئي RHC يا ڊي ايڇ ڪيو اسپتال وٺي وڃو، رات هجي ته به.",
        ur: "ابھی RHC یا ڈی ایچ کیو ہسپتال لے جائیں، رات ہو تو بھی۔",
      },
      actions,
      evidence,
      rule,
      followUpDays: null,
      referTo: REFER_SECONDARY_CHILD,
    };
  }

  /* --- Age outside the IMNCI 0–59 month chart --- */
  if (limit === null) {
    return {
      severity: "refer",
      title: { sd: "عمر IMNCI جي حد کان ٻاهر", ur: "عمر IMNCI کی حد سے باہر" },
      headline: {
        sd: "اڄ ئي BHU وٺي وڃو، اُتي ڏيکاريو.",
        ur: "آج ہی BHU لے جائیں، وہاں دکھائیں۔",
      },
      actions: [
        {
          text: {
            sd: "ٻار کي اڄ ئي BHU وٺي وڃو.",
            ur: "بچے کو آج ہی BHU لے جائیں۔",
          },
          urgent: false,
        },
      ],
      evidence: [
        {
          label: L_AGE_BAND,
          value: ageText,
          decisive: true,
        },
      ],
      rule,
      followUpDays: null,
      referTo: REFER_BHU,
    };
  }

  /* --- No breath count yet --- */
  if (rr === null) {
    return {
      severity: "routine",
      title: { sd: "ساهه اڃا ڳڻيا ناهن", ur: "سانس ابھی گنے نہیں" },
      headline: {
        sd: "هڪ منٽ ۾ ٻار جا ساهه ڳڻيو.",
        ur: "ایک منٹ میں بچے کے سانس گنیں۔",
      },
      actions: [
        {
          text: {
            sd: "فون تي هر ساهه تي ٽيپ ڪريو، پورو هڪ منٽ.",
            ur: "فون پر ہر سانس پر ٹیپ کریں، پورا ایک منٹ۔",
          },
          urgent: false,
        },
      ],
      evidence: [
        { label: L_AGE_BAND, value: ageText },
        { label: L_LIMIT, value: fmt(limit) },
        { label: L_RR, value: "—", decisive: true },
      ],
      rule,
      followUpDays: null,
    };
  }

  const fast = rr >= limit;

  /* --- Fast breathing, no danger sign: non-severe pneumonia --- */
  if (fast) {
    const evidence: EvidenceLine[] = [
      { label: L_AGE_BAND, value: ageText },
      { label: L_RR, value: fmt(rr) },
      { label: L_LIMIT, value: fmt(limit) },
      {
        label: L_GAP,
        value: `${fmt(rr)} − ${fmt(limit)} = ${fmt(round2(rr - limit))}`,
        decisive: true,
      },
      { label: L_INDRAWING, value: NO_WORD },
      { label: L_NOT_DRINKING, value: NO_WORD },
      ...bandEvidence(weight, band),
    ];

    // No usable weight means no dose can be read off the table. The engine
    // refers instead of estimating a dose.
    if (band === null) {
      return {
        severity: "refer",
        title: { sd: "نمونيا، وزن کپي", ur: "نمونیا، وزن درکار" },
        headline: {
          sd: "اڄ ئي BHU وٺي وڃو، وزن ڪرائي دوا وٺو.",
          ur: "آج ہی BHU لے جائیں، وزن کروا کے دوا لیں۔",
        },
        actions: [
          {
            text: {
              sd: "ٻار کي اڄ ئي BHU وٺي وڃو.",
              ur: "بچے کو آج ہی BHU لے جائیں۔",
            },
            urgent: true,
          },
          {
            text: {
              sd: "ترازوءَ تي ٻار جو وزن ڪري ايپ ۾ لکو.",
              ur: "ترازو پر بچے کا وزن کر کے ایپ میں لکھیں۔",
            },
            urgent: false,
          },
        ],
        evidence,
        rule,
        followUpDays: PNEUMONIA_FOLLOW_UP_DAYS,
        referTo: REFER_BHU,
      };
    }

    return {
      severity: "treat",
      title: { sd: "نمونيا، سخت ناهي", ur: "نمونیا، شدید نہیں" },
      headline: {
        sd: "گھر ۾ اموڪسيسلن ڏيو.",
        ur: "گھر پر اموکسیسلن دیں۔",
      },
      actions: [
        ...doseActions(band, true),
        {
          text: {
            sd: `${PNEUMONIA_FOLLOW_UP_DAYS} ڏينهن کان پوءِ ٻار کي ٻيهر ڏسو.`,
            ur: `${PNEUMONIA_FOLLOW_UP_DAYS} دن بعد بچے کو دوبارہ دیکھیں۔`,
          },
          urgent: false,
        },
        {
          text: {
            sd: "ساهه وڌيڪ تيز ٿئي يا پيئڻ ڇڏي ڏي ته هاڻي ئي اسپتال وٺي وڃو.",
            ur: "سانس زیادہ تیز ہو یا پینا چھوڑ دے تو ابھی ہسپتال لے جائیں۔",
          },
          urgent: true,
        },
      ],
      evidence,
      rule,
      followUpDays: PNEUMONIA_FOLLOW_UP_DAYS,
    };
  }

  /* --- No fast breathing, no danger sign: cough or cold --- */
  return {
    severity: "routine",
    title: { sd: "نمونيا ناهي، کنگھ ۽ ٿڌ", ur: "نمونیا نہیں، کھانسی اور زکام" },
    headline: {
      sd: "گھر ۾ سنڀال ڪريو، دوا جي ضرورت ناهي.",
      ur: "گھر پر دیکھ بھال کریں، دوا کی ضرورت نہیں۔",
    },
    actions: [
      {
        text: {
          sd: "ٻار کي ماءُ جو کير ۽ پاڻي وڌيڪ ڏيو.",
          ur: "بچے کو ماں کا دودھ اور پانی زیادہ دیں۔",
        },
        urgent: false,
      },
      {
        text: {
          sd: `${COUGH_COLD_FOLLOW_UP_DAYS} ڏينهن ۾ آرام نه اچي ته BHU وٺي وڃو.`,
          ur: `${COUGH_COLD_FOLLOW_UP_DAYS} دن میں آرام نہ آئے تو BHU لے جائیں۔`,
        },
        urgent: false,
      },
      {
        text: {
          sd: "ساهه تيز ٿئي يا سينو اندر وڃي ته هاڻي ئي اسپتال وٺي وڃو.",
          ur: "سانس تیز ہو جائے یا سینہ اندر دھنسے تو ابھی ہسپتال لے جائیں۔",
        },
        urgent: true,
      },
    ],
    evidence: [
      { label: L_AGE_BAND, value: ageText },
      { label: L_RR, value: fmt(rr) },
      { label: L_LIMIT, value: fmt(limit) },
      {
        label: L_GAP,
        value: `${fmt(limit)} − ${fmt(rr)} = ${fmt(round2(limit - rr))}`,
        decisive: true,
      },
      { label: L_INDRAWING, value: NO_WORD },
      { label: L_NOT_DRINKING, value: NO_WORD },
    ],
    rule,
    followUpDays: COUGH_COLD_FOLLOW_UP_DAYS,
  };
}

export const pneumoniaFlow: ProtocolFlow = {
  kind: "pneumonia",
  intro: {
    sd: "فون هڪ منٽ ڳڻيندو، هر ساهه تي ٽيپ ڪريو.",
    ur: "فون ایک منٹ گنے گا، ہر سانس پر ٹیپ کریں۔",
  },
  requires: [
    {
      key: RR_KEY,
      unit: "per_min",
      prompt: {
        sd: "هڪ منٽ ۾ ٻار جا ساهه ڳڻيو.",
        ur: "ایک منٹ میں بچے کے سانس گنیں۔",
      },
    },
    {
      key: WEIGHT_KEY,
      unit: "kg",
      prompt: {
        sd: "ٻار جو وزن ڪلو ۾ ٻڌايو.",
        ur: "بچے کا وزن کلو میں بتائیں۔",
      },
    },
  ],
  nextQuestions,
  classify,
};
