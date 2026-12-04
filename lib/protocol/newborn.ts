/**
 * Newborn — weight from the kit scale, spoken aloud, plus two observed
 * signs. There is NO thermometer, so "feels cold to touch" is the sign that
 * stands in for hypothermia, exactly as the young-infant chart allows at
 * community level.
 *
 * Rule: PSBI (Possible Serious Bacterial Infection) protocol and Essential
 * Newborn Care, MNCH Program Sindh.
 *   cold to touch OR not feeding -> PSBI danger sign, secondary care now
 *   weight < 2.0 kg              -> very low weight, secondary care now
 *   weight < 2.5 kg              -> low birth weight, BHU today + KMC
 *   weight >= 2.5 kg             -> normal, Essential Newborn Care advice
 *
 * A sick newborn is referred to an RHC with C-EmONC or above, because
 * C-EmONC covers newborn care; a plain BHU cannot keep a sick newborn.
 */

import type { Action, EvidenceLine, Guidance, Lang, ProtocolFlow, ProtocolInput, Question } from "../types";
import {
  DO_NOT_GO_TO_BHU,
  NEWBORN_LOW_WEIGHT_FOLLOW_UP_DAYS,
  NEWBORN_LOW_WEIGHT_KG,
  NEWBORN_ROUTINE_FOLLOW_UP_DAYS,
  NEWBORN_VERY_LOW_WEIGHT_KG,
  REFER_BHU,
  REFER_RHC_CEMONC,
  RULES,
  fmt,
  getNumber,
  isAnswered,
  isYes,
  round2,
  yesNoQuestion,
} from "./thresholds";

export const WEIGHT_KEY = "weight_kg";

export const Q_FEELS_COLD = "nb_feels_cold";
export const Q_NOT_FEEDING = "nb_not_feeding";

const QUESTION_FEELS_COLD: Question = yesNoQuestion(
  Q_FEELS_COLD,
  {
    sd: "ٻار کي هٿ لائڻ تي ٿڌو لڳي ٿو؟",
    ur: "بچہ چھونے پر ٹھنڈا لگتا ہے؟",
  },
  true,
);

const QUESTION_NOT_FEEDING: Question = yesNoQuestion(
  Q_NOT_FEEDING,
  {
    sd: "ٻار ماءُ جو کير نٿو پيئي؟",
    ur: "بچہ ماں کا دودھ نہیں پی رہا؟",
  },
  true,
);

/* ---------- labels ---------- */

const L_WEIGHT: Record<Lang, string> = {
  sd: "ٻار جو وزن (ڪلو)",
  ur: "بچے کا وزن (کلو)",
};
const L_LOW_LIMIT: Record<Lang, string> = {
  sd: "گھٽ وزن جي حد (هن کان گھٽ، ڪلو)",
  ur: "کم وزن کی حد (اس سے کم، کلو)",
};
const L_VERY_LOW_LIMIT: Record<Lang, string> = {
  sd: "تمام گھٽ وزن جي حد (هن کان گھٽ، ڪلو)",
  ur: "بہت کم وزن کی حد (اس سے کم، کلو)",
};
const L_GAP: Record<Lang, string> = {
  sd: "فرق (ڪلو)",
  ur: "فرق (کلو)",
};
const L_COLD: Record<Lang, string> = {
  sd: "هٿ لائڻ تي ٿڌو",
  ur: "چھونے پر ٹھنڈا",
};
const L_NOT_FEEDING: Record<Lang, string> = {
  sd: "کير نٿو پيئي",
  ur: "دودھ نہیں پی رہا",
};
const YES_WORD = "ها";
const NO_WORD = "نه";

/* ---------- adaptive questioning ---------- */

/**
 * Both signs are asked whatever the scale says, because either one is a
 * PSBI danger sign on its own. Once one is a yes the case is settled and
 * nothing more is asked.
 */
function nextQuestions(input: ProtocolInput): Question[] {
  if (isYes(input, Q_FEELS_COLD) || isYes(input, Q_NOT_FEEDING)) return [];

  const out: Question[] = [];
  if (!isAnswered(input, Q_FEELS_COLD)) out.push(QUESTION_FEELS_COLD);
  if (!isAnswered(input, Q_NOT_FEEDING)) out.push(QUESTION_NOT_FEEDING);
  return out;
}

/* ---------- classification ---------- */

function goNowActions(): Action[] {
  return [
    {
      text: {
        sd: "ٻار کي هاڻي ئي C-EmONC واري RHC يا ڊي ايڇ ڪيو اسپتال وٺي وڃو.",
        ur: "بچے کو ابھی C-EmONC والے RHC یا ڈی ایچ کیو ہسپتال لے جائیں۔",
      },
      urgent: true,
    },
    { text: DO_NOT_GO_TO_BHU, urgent: true },
    {
      text: {
        sd: "ٻار کي ماءُ جي کَل سان لائي، ٻنهي کي هڪ ڪپڙي ۾ ويڙهيو.",
        ur: "بچے کو ماں کی جلد سے لگا کر دونوں کو ایک کپڑے میں لپیٹیں۔",
      },
      urgent: true,
    },
    {
      text: {
        sd: "رستي ۾ هر اڌ ڪلاڪ ۾ ماءُ جو کير چمچي سان ڏيو.",
        ur: "راستے میں ہر آدھے گھنٹے میں ماں کا دودھ چمچ سے دیں۔",
      },
      urgent: true,
    },
    {
      text: {
        sd: "ٻار جي ناف تي ڪجھ به نه لڳايو، صاف ۽ سُڪل رکو.",
        ur: "بچے کی ناف پر کچھ نہ لگائیں، صاف اور خشک رکھیں۔",
      },
      urgent: false,
    },
  ];
}

function classify(input: ProtocolInput): Guidance {
  const rule = RULES.newborn;
  const weight = getNumber(input, WEIGHT_KEY);
  const cold = isYes(input, Q_FEELS_COLD);
  const notFeeding = isYes(input, Q_NOT_FEEDING);

  /* --- PSBI danger sign: decided before the scale is even read --- */
  if (cold || notFeeding) {
    const evidence: EvidenceLine[] = [];
    if (weight !== null) {
      evidence.push({ label: L_WEIGHT, value: fmt(weight) });
      evidence.push({ label: L_LOW_LIMIT, value: fmt(NEWBORN_LOW_WEIGHT_KG) });
    }
    if (cold) {
      evidence.push({ label: L_COLD, value: YES_WORD, decisive: true });
      evidence.push({ label: L_NOT_FEEDING, value: notFeeding ? YES_WORD : NO_WORD });
    } else {
      evidence.push({ label: L_COLD, value: NO_WORD });
      evidence.push({ label: L_NOT_FEEDING, value: YES_WORD, decisive: true });
    }

    return {
      severity: "emergency",
      title: { sd: "نوزائيده خطري ۾", ur: "نومولود خطرے میں" },
      headline: {
        sd: "هاڻي ئي C-EmONC واري RHC يا اسپتال وٺي وڃو، رات هجي ته به.",
        ur: "ابھی C-EmONC والے RHC یا ہسپتال لے جائیں، رات ہو تو بھی۔",
      },
      actions: goNowActions(),
      evidence,
      rule,
      followUpDays: null,
      referTo: REFER_RHC_CEMONC,
    };
  }

  /* --- No weight yet --- */
  if (weight === null) {
    return {
      severity: "routine",
      title: { sd: "وزن اڃا ناهي", ur: "وزن ابھی نہیں ہوا" },
      headline: {
        sd: "ٻار جو وزن ڪري ايپ ۾ ٻڌايو.",
        ur: "بچے کا وزن کر کے ایپ میں بتائیں۔",
      },
      actions: [
        {
          text: {
            sd: "ترازوءَ تي ٻار جو وزن ڪلو ۾ ڪريو.",
            ur: "ترازو پر بچے کا وزن کلو میں کریں۔",
          },
          urgent: false,
        },
      ],
      evidence: [{ label: L_WEIGHT, value: "—", decisive: true }],
      rule,
      followUpDays: null,
    };
  }

  /* --- Very low weight: straight to secondary care --- */
  if (weight < NEWBORN_VERY_LOW_WEIGHT_KG) {
    return {
      severity: "emergency",
      title: { sd: "تمام گھٽ وزن", ur: "بہت کم وزن" },
      headline: {
        sd: "هاڻي ئي C-EmONC واري RHC يا اسپتال وٺي وڃو، رات هجي ته به.",
        ur: "ابھی C-EmONC والے RHC یا ہسپتال لے جائیں، رات ہو تو بھی۔",
      },
      actions: goNowActions(),
      evidence: [
        { label: L_WEIGHT, value: fmt(weight) },
        { label: L_VERY_LOW_LIMIT, value: fmt(NEWBORN_VERY_LOW_WEIGHT_KG) },
        {
          label: L_GAP,
          value: `${fmt(NEWBORN_VERY_LOW_WEIGHT_KG)} − ${fmt(weight)} = ${fmt(
            round2(NEWBORN_VERY_LOW_WEIGHT_KG - weight),
          )}`,
          decisive: true,
        },
        { label: L_COLD, value: NO_WORD },
        { label: L_NOT_FEEDING, value: NO_WORD },
      ],
      rule,
      followUpDays: null,
      referTo: REFER_RHC_CEMONC,
    };
  }

  /* --- Low birth weight: BHU today, Kangaroo Mother Care at home --- */
  if (weight < NEWBORN_LOW_WEIGHT_KG) {
    return {
      severity: "refer",
      title: { sd: "گھٽ وزن وارو نوزائيده", ur: "کم وزن نومولود" },
      headline: {
        sd: "اڄ ئي BHU وٺي وڃو ۽ ڪينگرو سنڀال شروع ڪريو.",
        ur: "آج ہی BHU لے جائیں اور کینگرو نگہداشت شروع کریں۔",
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
            sd: "ٻار کي ڏينهن رات ماءُ جي کَل سان لائي رکو.",
            ur: "بچے کو دن رات ماں کی جلد سے لگا کر رکھیں۔",
          },
          urgent: false,
        },
        {
          text: {
            sd: "هر ٻن ڪلاڪن ۾ ماءُ جو کير پياريو.",
            ur: "ہر دو گھنٹے بعد ماں کا دودھ پلائیں۔",
          },
          urgent: false,
        },
        {
          text: {
            sd: "ٻار جي ناف تي صرف ڪلورهيڪسيڊين لڳايو، ٻيو ڪجھ نه.",
            ur: "بچے کی ناف پر صرف کلورہیکسیڈین لگائیں، اور کچھ نہیں۔",
          },
          urgent: false,
        },
        {
          text: {
            sd: "ٻار ٿڌو لڳي يا کير ڇڏي ڏي ته هاڻي ئي اسپتال وٺي وڃو.",
            ur: "بچہ ٹھنڈا لگے یا دودھ چھوڑ دے تو ابھی ہسپتال لے جائیں۔",
          },
          urgent: true,
        },
      ],
      evidence: [
        { label: L_WEIGHT, value: fmt(weight) },
        { label: L_LOW_LIMIT, value: fmt(NEWBORN_LOW_WEIGHT_KG) },
        {
          label: L_GAP,
          value: `${fmt(NEWBORN_LOW_WEIGHT_KG)} − ${fmt(weight)} = ${fmt(
            round2(NEWBORN_LOW_WEIGHT_KG - weight),
          )}`,
          decisive: true,
        },
        { label: L_COLD, value: NO_WORD },
        { label: L_NOT_FEEDING, value: NO_WORD },
      ],
      rule,
      followUpDays: NEWBORN_LOW_WEIGHT_FOLLOW_UP_DAYS,
      referTo: REFER_BHU,
    };
  }

  /* --- Normal weight, no danger sign --- */
  return {
    severity: "routine",
    title: { sd: "وزن ٺيڪ آهي", ur: "وزن ٹھیک ہے" },
    headline: {
      sd: "گھر ۾ بنيادي نوزائيده سنڀال جي صلاح ڏيو.",
      ur: "گھر پر بنیادی نومولود نگہداشت کا مشورہ دیں۔",
    },
    actions: [
      {
        text: {
          sd: "ڇهن مهينن تائين صرف ماءُ جو کير پياريو.",
          ur: "چھ ماہ تک صرف ماں کا دودھ پلائیں۔",
        },
        urgent: false,
      },
      {
        text: {
          sd: "ٻار کي ٽوپي پارائي گرم رکو.",
          ur: "بچے کو ٹوپی پہنا کر گرم رکھیں۔",
        },
        urgent: false,
      },
      {
        text: {
          sd: "ٻار جي ناف تي صرف ڪلورهيڪسيڊين لڳايو، ٻيو ڪجھ نه.",
          ur: "بچے کی ناف پر صرف کلورہیکسیڈین لگائیں، اور کچھ نہیں۔",
        },
        urgent: false,
      },
      {
        text: {
          sd: "ٻار ٿڌو لڳي يا کير ڇڏي ڏي ته هاڻي ئي اسپتال وٺي وڃو.",
          ur: "بچہ ٹھنڈا لگے یا دودھ چھوڑ دے تو ابھی ہسپتال لے جائیں۔",
        },
        urgent: true,
      },
    ],
    evidence: [
      { label: L_WEIGHT, value: fmt(weight) },
      { label: L_LOW_LIMIT, value: fmt(NEWBORN_LOW_WEIGHT_KG) },
      {
        label: L_GAP,
        value: `${fmt(weight)} − ${fmt(NEWBORN_LOW_WEIGHT_KG)} = ${fmt(
          round2(weight - NEWBORN_LOW_WEIGHT_KG),
        )}`,
        decisive: true,
      },
      { label: L_COLD, value: NO_WORD },
      { label: L_NOT_FEEDING, value: NO_WORD },
    ],
    rule,
    followUpDays: NEWBORN_ROUTINE_FOLLOW_UP_DAYS,
  };
}

export const newbornFlow: ProtocolFlow = {
  kind: "newborn",
  intro: {
    sd: "ٻار جو وزن ٻڌايو ۽ هٿ لائي ڏسو ته ٿڌو ته ناهي.",
    ur: "بچے کا وزن بتائیں اور چھو کر دیکھیں کہ ٹھنڈا تو نہیں۔",
  },
  requires: [
    {
      key: WEIGHT_KEY,
      unit: "kg",
      prompt: {
        sd: "ترازوءَ تان ٻار جو وزن ڪلو ۾ ٻڌايو.",
        ur: "ترازو سے بچے کا وزن کلو میں بتائیں۔",
      },
    },
  ],
  nextQuestions,
  classify,
};
