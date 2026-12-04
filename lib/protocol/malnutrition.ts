/**
 * Malnutrition — MUAC tape.
 *
 * Rule: national IMAM guideline. SAM enrols in the OTP at the BHU and is
 * reported into NMIS; SAM that fails the appetite check, or SAM with
 * bilateral pitting oedema, goes to the stabilisation centre at the
 * secondary hospital instead.
 *
 * Evidence convention used by every flow in this engine: the `value` of an
 * EvidenceLine carries ONLY digits and arithmetic, or a bare yes/no word;
 * all wording — including the unit — lives in the per-language `label`.
 * EvidenceLine.value is a single string, so it cannot be bilingual.
 */

import type { Action, EvidenceLine, Guidance, Lang, ProtocolFlow, ProtocolInput, Question } from "../types";
import {
  GROWTH_MONITORING_FOLLOW_UP_DAYS,
  MAM_FOLLOW_UP_DAYS,
  MUAC_MAM_CM,
  MUAC_SAM_CM,
  REFER_BHU,
  REFER_BHU_OTP,
  REFER_STABILISATION_CENTRE,
  RULES,
  SAM_FOLLOW_UP_DAYS,
  ZINC_DAYS,
  DO_NOT_GO_TO_BHU,
  fmt,
  getNumber,
  isAnswered,
  isYes,
  round2,
  yesNoQuestion,
  zincMgPerDay,
} from "./thresholds";

export const MUAC_KEY = "muac_cm";

export const Q_OEDEMA = "mal_oedema";
export const Q_APPETITE = "mal_appetite";
export const Q_DIARRHOEA = "mal_diarrhoea";

const QUESTION_OEDEMA: Question = yesNoQuestion(
  Q_OEDEMA,
  {
    sd: "ٻار جي ٻنهي پيرن تي سُڄ آهي؟",
    ur: "بچے کے دونوں پیروں پر سوجن ہے؟",
  },
  true,
);

const QUESTION_APPETITE: Question = yesNoQuestion(
  Q_APPETITE,
  {
    sd: "ٻار کائڻ پيئڻ ڇڏي ڏنو آهي؟",
    ur: "بچے نے کھانا پینا چھوڑ دیا ہے؟",
  },
  true,
);

const QUESTION_DIARRHOEA: Question = yesNoQuestion(Q_DIARRHOEA, {
  sd: "ٻار کي دست لڳا آهن؟",
  ur: "بچے کو دست لگے ہوئے ہیں؟",
});

/* ---------- labels ---------- */

const L_MUAC: Record<Lang, string> = {
  sd: "ٻانهن جي ماپ (MUAC، سينٽي ميٽر)",
  ur: "بازو کا ناپ (MUAC، سینٹی میٹر)",
};
const L_SAM_LIMIT: Record<Lang, string> = {
  sd: "SAM جي حد (هن کان گھٽ، سينٽي ميٽر)",
  ur: "SAM کی حد (اس سے کم، سینٹی میٹر)",
};
const L_MAM_LIMIT: Record<Lang, string> = {
  sd: "MAM جي حد (هن کان گھٽ، سينٽي ميٽر)",
  ur: "MAM کی حد (اس سے کم، سینٹی میٹر)",
};
const L_GAP: Record<Lang, string> = {
  sd: "فرق (سينٽي ميٽر)",
  ur: "فرق (سینٹی میٹر)",
};
const L_OEDEMA: Record<Lang, string> = {
  sd: "ٻنهي پيرن تي سُڄ",
  ur: "دونوں پیروں پر سوجن",
};
const L_APPETITE: Record<Lang, string> = {
  sd: "کائڻ پيئڻ ڇڏي ڏنو",
  ur: "کھانا پینا چھوڑ دیا",
};
const YES_WORD = "ها";
const NO_WORD = "نه";

/* ---------- adaptive questioning ---------- */

/**
 * Ask oedema always: it is SAM on its own, so it is never skippable.
 * Ask the appetite question only once the child is already SAM, because
 * that answer is what separates outpatient OTP from inpatient care.
 * Ask about diarrhoea for any acute malnutrition, because ORS and zinc are
 * in LHW scope and go home with her in the same visit.
 */
function nextQuestions(input: ProtocolInput): Question[] {
  const out: Question[] = [];
  if (!isAnswered(input, Q_OEDEMA)) out.push(QUESTION_OEDEMA);

  const muac = getNumber(input, MUAC_KEY);
  const sam = isYes(input, Q_OEDEMA) || (muac !== null && muac < MUAC_SAM_CM);
  const mam = muac !== null && muac >= MUAC_SAM_CM && muac < MUAC_MAM_CM;

  if (sam && !isAnswered(input, Q_APPETITE)) out.push(QUESTION_APPETITE);
  if ((sam || mam) && !isAnswered(input, Q_DIARRHOEA)) out.push(QUESTION_DIARRHOEA);
  return out;
}

/* ---------- classification ---------- */

function diarrhoeaActions(input: ProtocolInput): Action[] {
  if (!isYes(input, Q_DIARRHOEA)) return [];
  const zinc = zincMgPerDay(input.ageMonths);
  return [
    {
      text: {
        sd: "هر دست کان پوءِ ORS جو هڪ پيالو پياريو.",
        ur: "ہر دست کے بعد ORS کا ایک پیالہ پلائیں۔",
      },
      urgent: false,
    },
    {
      text: {
        sd: `زنڪ جي هڪ گوري، ${zinc} ملي گرام، روز ${ZINC_DAYS} ڏينهن تائين ڏيو.`,
        ur: `زنک کی ایک گولی، ${zinc} ملی گرام، روز ${ZINC_DAYS} دن تک دیں۔`,
      },
      urgent: false,
    },
  ];
}

function muacEvidence(muac: number, decisive: "sam" | "mam" | "normal"): EvidenceLine[] {
  const lines: EvidenceLine[] = [
    { label: L_MUAC, value: fmt(muac) },
    { label: L_SAM_LIMIT, value: fmt(MUAC_SAM_CM) },
  ];
  if (decisive === "sam") {
    lines.push({
      label: L_GAP,
      value: `${fmt(MUAC_SAM_CM)} − ${fmt(muac)} = ${fmt(round2(MUAC_SAM_CM - muac))}`,
      decisive: true,
    });
  } else if (decisive === "mam") {
    lines.push({ label: L_MAM_LIMIT, value: fmt(MUAC_MAM_CM) });
    lines.push({
      label: L_GAP,
      value: `${fmt(MUAC_MAM_CM)} − ${fmt(muac)} = ${fmt(round2(MUAC_MAM_CM - muac))}`,
      decisive: true,
    });
  } else {
    lines.push({ label: L_MAM_LIMIT, value: fmt(MUAC_MAM_CM) });
    lines.push({
      label: L_GAP,
      value: `${fmt(muac)} − ${fmt(MUAC_MAM_CM)} = ${fmt(round2(muac - MUAC_MAM_CM))}`,
      decisive: true,
    });
  }
  return lines;
}

function classify(input: ProtocolInput): Guidance {
  const muac = getNumber(input, MUAC_KEY);
  const oedema = isYes(input, Q_OEDEMA);
  const noAppetite = isYes(input, Q_APPETITE);
  const rule = RULES.malnutrition;

  // Nothing measured and no oedema seen: say so, do not guess.
  if (muac === null && !oedema) {
    return {
      severity: "routine",
      title: { sd: "ماپ اڃا ناهي", ur: "ناپ ابھی نہیں ہوا" },
      headline: {
        sd: "پهريائين ٻانهن جي ماپ وٺو.",
        ur: "پہلے بازو کا ناپ لیں۔",
      },
      actions: [
        {
          text: {
            sd: "ٻار جي کٻي ٻانهن تي MUAC پٽي رکي ماپ وٺو.",
            ur: "بچے کی بائیں بازو پر MUAC پٹی رکھ کر ناپ لیں۔",
          },
          urgent: false,
        },
      ],
      evidence: [{ label: L_MUAC, value: "—", decisive: true }],
      rule,
      followUpDays: null,
    };
  }

  const sam = oedema || (muac !== null && muac < MUAC_SAM_CM);
  const mam = !sam && muac !== null && muac >= MUAC_SAM_CM && muac < MUAC_MAM_CM;

  /* --- SAM with oedema or with no appetite: inpatient --- */
  if (sam && (oedema || noAppetite)) {
    const evidence: EvidenceLine[] = [];
    if (muac !== null) {
      evidence.push({ label: L_MUAC, value: fmt(muac) });
      evidence.push({ label: L_SAM_LIMIT, value: fmt(MUAC_SAM_CM) });
      if (muac < MUAC_SAM_CM) {
        evidence.push({
          label: L_GAP,
          value: `${fmt(MUAC_SAM_CM)} − ${fmt(muac)} = ${fmt(round2(MUAC_SAM_CM - muac))}`,
        });
      }
    }
    // The decisive line is the complication, not the tape.
    if (oedema) {
      evidence.push({ label: L_OEDEMA, value: YES_WORD, decisive: true });
      if (noAppetite) evidence.push({ label: L_APPETITE, value: YES_WORD });
    } else {
      evidence.push({ label: L_OEDEMA, value: NO_WORD });
      evidence.push({ label: L_APPETITE, value: YES_WORD, decisive: true });
    }

    return {
      severity: "emergency",
      title: { sd: "سخت غذائي کمي، خطري ۾", ur: "شدید غذائی کمی، خطرے میں" },
      headline: {
        sd: "هاڻي ئي اسٽيبلائيزيشن سينٽر وٺي وڃو، رات هجي ته به.",
        ur: "ابھی سٹیبلائزیشن سنٹر لے جائیں، رات ہو تو بھی۔",
      },
      actions: [
        {
          text: {
            sd: "ٻار کي هاڻي ئي ڊي ايڇ ڪيو اسپتال جي اسٽيبلائيزيشن سينٽر وٺي وڃو.",
            ur: "بچے کو ابھی ڈی ایچ کیو ہسپتال کے سٹیبلائزیشن سنٹر لے جائیں۔",
          },
          urgent: true,
        },
        { text: DO_NOT_GO_TO_BHU, urgent: true },
        {
          text: {
            sd: "رستي ۾ ماءُ جو کير پياريندا رهو.",
            ur: "راستے میں ماں کا دودھ پلاتے رہیں۔",
          },
          urgent: true,
        },
        {
          text: {
            sd: "ٻار کي ڪپڙي ۾ ويڙهي گرم رکو.",
            ur: "بچے کو کپڑے میں لپیٹ کر گرم رکھیں۔",
          },
          urgent: false,
        },
        ...diarrhoeaActions(input),
      ],
      evidence,
      rule,
      followUpDays: null,
      referTo: REFER_STABILISATION_CENTRE,
    };
  }

  /* --- SAM, eating: outpatient OTP at the BHU --- */
  if (sam && muac !== null) {
    return {
      severity: "refer",
      title: { sd: "سخت غذائي کمي (SAM)", ur: "شدید غذائی کمی (SAM)" },
      headline: {
        sd: "اڄ ئي BHU وٺي وڃو ۽ OTP ۾ داخل ڪرايو.",
        ur: "آج ہی BHU لے جائیں اور OTP میں اندراج کروائیں۔",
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
            sd: "BHU تي OTP ۾ داخلا ڪرايو.",
            ur: "BHU پر OTP میں اندراج کروائیں۔",
          },
          urgent: false,
        },
        {
          text: {
            sd: "علاجي خوراڪ (RUTF) جو هفتيوار راشن وٺو.",
            ur: "علاجی غذا (RUTF) کا ہفتہ وار راشن لیں۔",
          },
          urgent: false,
        },
        {
          text: {
            sd: "ڪيس NMIS ۾ درج ڪرايو.",
            ur: "کیس NMIS میں درج کروائیں۔",
          },
          urgent: false,
        },
        ...diarrhoeaActions(input),
      ],
      evidence: muacEvidence(muac, "sam"),
      rule,
      followUpDays: SAM_FOLLOW_UP_DAYS,
      referTo: REFER_BHU_OTP,
    };
  }

  /* --- MAM: supplementary feeding at the BHU --- */
  if (mam && muac !== null) {
    return {
      severity: "refer",
      title: { sd: "وچولي غذائي کمي (MAM)", ur: "درمیانی غذائی کمی (MAM)" },
      headline: {
        sd: "اڄ ئي BHU وٺي وڃو، اضافي خوراڪ لاءِ.",
        ur: "آج ہی BHU لے جائیں، اضافی خوراک کے لیے۔",
      },
      actions: [
        {
          text: {
            sd: "ٻار کي اڄ ئي BHU وٺي وڃو.",
            ur: "بچے کو آج ہی BHU لے جائیں۔",
          },
          urgent: false,
        },
        {
          text: {
            sd: "ڏينهن ۾ پنج ڀيرا کاڌو ڏيو.",
            ur: "دن میں پانچ بار کھانا دیں۔",
          },
          urgent: false,
        },
        {
          text: {
            sd: "ٻن هفتن کان پوءِ ٻيهر ماپ وٺو.",
            ur: "دو ہفتے بعد دوبارہ ناپ لیں۔",
          },
          urgent: false,
        },
        ...diarrhoeaActions(input),
      ],
      evidence: muacEvidence(muac, "mam"),
      rule,
      followUpDays: MAM_FOLLOW_UP_DAYS,
      referTo: REFER_BHU,
    };
  }

  /* --- Normal: MUAC at or above 12.5 cm, no oedema --- */
  // Unreachable with a null MUAC: oedema took the emergency branch above and
  // a null MUAC without oedema returned "not measured yet".
  const normalMuac = muac === null ? MUAC_MAM_CM : muac;
  return {
    severity: "routine",
    title: { sd: "ٻانهن جي ماپ ٺيڪ آهي", ur: "بازو کا ناپ ٹھیک ہے" },
    headline: {
      sd: "گھر ۾ خوراڪ جي صلاح ڏيو.",
      ur: "گھر پر خوراک کا مشورہ دیں۔",
    },
    actions: [
      {
        text: { sd: "ماءُ جو کير جاري رکو.", ur: "ماں کا دودھ جاری رکھیں۔" },
        urgent: false,
      },
      {
        text: {
          sd: "هڪ مهيني کان پوءِ ٻيهر ماپ وٺو.",
          ur: "ایک مہینے بعد دوبارہ ناپ لیں۔",
        },
        urgent: false,
      },
      {
        text: {
          sd: "ٻانهن جي ماپ گھٽجي ته هڪدم BHU وٺي وڃو.",
          ur: "بازو کا ناپ کم ہو جائے تو فوراً BHU لے جائیں۔",
        },
        urgent: true,
      },
      ...diarrhoeaActions(input),
    ],
    evidence: muacEvidence(normalMuac, "normal"),
    rule,
    followUpDays: GROWTH_MONITORING_FOLLOW_UP_DAYS,
  };
}

export const malnutritionFlow: ProtocolFlow = {
  kind: "malnutrition",
  intro: {
    sd: "ٻار جي کٻي ٻانهن تي پٽي رکي ماپ وٺو.",
    ur: "بچے کی بائیں بازو پر پٹی رکھ کر ناپ لیں۔",
  },
  requires: [
    {
      key: MUAC_KEY,
      unit: "cm",
      prompt: {
        sd: "MUAC پٽي جو ماپ سينٽي ميٽر ۾ ٻڌايو.",
        ur: "MUAC پٹی کا ناپ سینٹی میٹر میں بتائیں۔",
      },
    },
  ],
  nextQuestions,
  classify,
};
