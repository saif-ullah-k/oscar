/**
 * Pregnancy — danger signs by voice only.
 *
 * Rule: MNCH Program Sindh, ANC danger-sign protocol.
 *
 * There is NO blood pressure cuff in the LHW kit, so this flow never
 * produces a blood pressure number and never names pre-eclampsia. It counts
 * signs:
 *   bleeding, convulsions or blurred vision -> emergency, C-EmONC
 *   two or more of the milder signs         -> go today, C-EmONC
 *   one milder sign                         -> advise, see her tomorrow
 *   none                                    -> routine ANC
 *
 * Every obstetric referral names an RHC with C-EmONC or the DHQ, never a
 * plain BHU, because bleeding and fits need a theatre, blood and a doctor.
 */

import type {
  Action,
  EvidenceLine,
  Guidance,
  Lang,
  ProtocolFlow,
  ProtocolInput,
  Question,
} from "../types";
import {
  DO_NOT_GO_TO_BHU,
  HEADLINE_GO_NOW_SECONDARY,
  PREGNANCY_EMERGENCY_SIGN_IDS,
  PREGNANCY_MILD_REFER_COUNT,
  PREGNANCY_MILD_SIGN_IDS,
  PREGNANCY_ROUTINE_FOLLOW_UP_DAYS,
  PREGNANCY_WATCH_FOLLOW_UP_DAYS,
  REFER_RHC_CEMONC,
  RULES,
  isAnswered,
  isYes,
  yesNoQuestion,
} from "./thresholds";

export const Q_BLEEDING = "preg_bleeding";
export const Q_FITS = "preg_fits";
export const Q_BLURRED_VISION = "preg_blurred_vision";
export const Q_HEADACHE = "preg_headache";
export const Q_SWELLING = "preg_swelling";
export const Q_REDUCED_MOVEMENT = "preg_reduced_movement";
export const Q_ABDOMINAL_PAIN = "preg_abdominal_pain";

/** Short name of each sign, for the evidence table. */
const SIGN_LABELS: Record<string, Record<Lang, string>> = {
  [Q_BLEEDING]: { sd: "رت وهڻ", ur: "خون آنا" },
  [Q_FITS]: { sd: "ڦِٽ يا جھٽڪا", ur: "دورے یا جھٹکے" },
  [Q_BLURRED_VISION]: { sd: "نظر ڌنڌي", ur: "نظر دھندلی" },
  [Q_HEADACHE]: { sd: "مٿي ۾ سخت سُور", ur: "سر میں شدید درد" },
  [Q_SWELLING]: { sd: "منهن يا هٿن تي سُڄ", ur: "منہ یا ہاتھوں پر سوجن" },
  [Q_REDUCED_MOVEMENT]: { sd: "ٻار جي چُرپُر گھٽ", ur: "بچے کی حرکت کم" },
  [Q_ABDOMINAL_PAIN]: { sd: "پيٽ ۾ سخت سُور", ur: "پیٹ میں شدید درد" },
};

/** Spoken question per sign. Danger signs are flagged for the UI. */
const QUESTIONS: Record<string, Question> = {
  [Q_BLEEDING]: yesNoQuestion(
    Q_BLEEDING,
    { sd: "ماءُ کي رت وهي رهيو آهي؟", ur: "ماں کو خون آ رہا ہے؟" },
    true,
  ),
  [Q_FITS]: yesNoQuestion(
    Q_FITS,
    { sd: "ماءُ کي ڦِٽ يا جھٽڪا آيا آهن؟", ur: "ماں کو دورے یا جھٹکے آئے ہیں؟" },
    true,
  ),
  [Q_BLURRED_VISION]: yesNoQuestion(
    Q_BLURRED_VISION,
    { sd: "ماءُ جي نظر ڌنڌي ٿي وئي آهي؟", ur: "ماں کی نظر دھندلی ہو گئی ہے؟" },
    true,
  ),
  [Q_HEADACHE]: yesNoQuestion(
    Q_HEADACHE,
    { sd: "ماءُ جي مٿي ۾ سخت سُور آهي؟", ur: "ماں کے سر میں شدید درد ہے؟" },
    true,
  ),
  [Q_SWELLING]: yesNoQuestion(
    Q_SWELLING,
    { sd: "ماءُ جي منهن يا هٿن تي سُڄ آهي؟", ur: "ماں کے منہ یا ہاتھوں پر سوجن ہے؟" },
    true,
  ),
  [Q_REDUCED_MOVEMENT]: yesNoQuestion(
    Q_REDUCED_MOVEMENT,
    {
      sd: "پيٽ ۾ ٻار جي چُرپُر گھٽ ٿي وئي آهي؟",
      ur: "پیٹ میں بچے کی حرکت کم ہو گئی ہے؟",
    },
    true,
  ),
  [Q_ABDOMINAL_PAIN]: yesNoQuestion(
    Q_ABDOMINAL_PAIN,
    { sd: "ماءُ جي پيٽ ۾ سخت سُور آهي؟", ur: "ماں کے پیٹ میں شدید درد ہے؟" },
    true,
  ),
};

/** Red signs first: the emergency should be found with the first question. */
const ASK_ORDER: readonly string[] = [
  ...PREGNANCY_EMERGENCY_SIGN_IDS,
  ...PREGNANCY_MILD_SIGN_IDS,
];

/* ---------- labels ---------- */

const L_RED_COUNT: Record<Lang, string> = {
  sd: "وڏيون نشانيون: مليون / حد",
  ur: "بڑی علامات: ملیں / حد",
};
const L_MILD_COUNT: Record<Lang, string> = {
  sd: "هلڪيون نشانيون: مليون / حد",
  ur: "ہلکی علامات: ملیں / حد",
};
const L_ASKED: Record<Lang, string> = {
  sd: "پڇيل نشانيون: جواب / ڪُل",
  ur: "پوچھی گئی علامات: جواب / کل",
};
const L_NO_BP: Record<Lang, string> = {
  sd: "بلڊ پريشر جو اوزار (ناهي)",
  ur: "بلڈ پریشر کا آلہ (نہیں ہے)",
};
const YES_WORD = "ها";

/* ---------- adaptive questioning ---------- */

function yesSigns(input: ProtocolInput, ids: readonly string[]): string[] {
  return ids.filter((id) => isYes(input, id));
}

/**
 * Stop asking the moment the answer cannot change:
 *   - one red sign  -> emergency, nothing else matters
 *   - two mild signs -> go today, nothing else matters
 * Otherwise ask whatever is still unanswered, red signs first.
 */
function nextQuestions(input: ProtocolInput): Question[] {
  if (yesSigns(input, PREGNANCY_EMERGENCY_SIGN_IDS).length > 0) return [];
  if (yesSigns(input, PREGNANCY_MILD_SIGN_IDS).length >= PREGNANCY_MILD_REFER_COUNT) return [];

  const out: Question[] = [];
  for (const id of ASK_ORDER) {
    if (!isAnswered(input, id)) out.push(QUESTIONS[id]);
  }
  return out;
}

/* ---------- classification ---------- */

function countLines(reds: string[], milds: string[]): EvidenceLine[] {
  return [
    { label: L_RED_COUNT, value: `${reds.length} / 1` },
    { label: L_MILD_COUNT, value: `${milds.length} / ${PREGNANCY_MILD_REFER_COUNT}` },
    { label: L_NO_BP, value: "—" },
  ];
}

function classify(input: ProtocolInput): Guidance {
  const rule = RULES.pregnancy;
  const reds = yesSigns(input, PREGNANCY_EMERGENCY_SIGN_IDS);
  const milds = yesSigns(input, PREGNANCY_MILD_SIGN_IDS);
  const answered = ASK_ORDER.filter((id) => isAnswered(input, id)).length;

  /* --- Any one red sign: emergency --- */
  if (reds.length > 0) {
    const evidence: EvidenceLine[] = reds.map((id, i) => ({
      label: SIGN_LABELS[id],
      value: YES_WORD,
      ...(i === 0 ? { decisive: true } : {}),
    }));
    evidence.push(...milds.map((id) => ({ label: SIGN_LABELS[id], value: YES_WORD })));
    evidence.push(...countLines(reds, milds));

    const actions: Action[] = [
      {
        text: {
          sd: "ماءُ کي هاڻي ئي C-EmONC واري RHC يا ڊي ايڇ ڪيو اسپتال وٺي وڃو.",
          ur: "ماں کو ابھی C-EmONC والے RHC یا ڈی ایچ کیو ہسپتال لے جائیں۔",
        },
        urgent: true,
      },
      { text: DO_NOT_GO_TO_BHU, urgent: true },
      {
        text: {
          sd: "گاڏيءَ جو بندوبست هاڻي ئي ڪريو.",
          ur: "گاڑی کا بندوبست ابھی کریں۔",
        },
        urgent: true,
      },
      {
        text: {
          sd: "رستي ۾ ماءُ کي کٻي پاسي ليٽايو.",
          ur: "راستے میں ماں کو بائیں پہلو پر لٹائیں۔",
        },
        urgent: false,
      },
    ];
    if (isYes(input, Q_FITS)) {
      actions.push({
        text: {
          sd: "ڦِٽ وقت ماءُ جي وات ۾ ڪجھ به نه وجھو.",
          ur: "دورے کے وقت ماں کے منہ میں کچھ نہ ڈالیں۔",
        },
        urgent: true,
      });
    }
    actions.push({
      text: { sd: "ANC ڪارڊ ساڻ کڻي وڃو.", ur: "ANC کارڈ ساتھ لے جائیں۔" },
      urgent: false,
    });

    return {
      severity: "emergency",
      title: { sd: "حمل ۾ خطري جي نشاني", ur: "حمل میں خطرے کی علامت" },
      headline: HEADLINE_GO_NOW_SECONDARY,
      actions,
      evidence,
      rule,
      followUpDays: null,
      referTo: REFER_RHC_CEMONC,
    };
  }

  /* --- Two or more milder signs: go today --- */
  if (milds.length >= PREGNANCY_MILD_REFER_COUNT) {
    const evidence: EvidenceLine[] = milds.map((id) => ({
      label: SIGN_LABELS[id],
      value: YES_WORD,
    }));
    evidence.push({
      label: L_MILD_COUNT,
      value: `${milds.length} / ${PREGNANCY_MILD_REFER_COUNT}`,
      decisive: true,
    });
    evidence.push({ label: L_RED_COUNT, value: `0 / 1` });
    evidence.push({ label: L_NO_BP, value: "—" });

    return {
      severity: "refer",
      title: { sd: "ٻه هلڪيون نشانيون", ur: "دو ہلکی علامات" },
      headline: {
        sd: "اڄ ئي C-EmONC واري RHC يا اسپتال وٺي وڃو.",
        ur: "آج ہی C-EmONC والے RHC یا ہسپتال لے جائیں۔",
      },
      actions: [
        {
          text: {
            sd: "ماءُ کي اڄ ئي C-EmONC واري RHC يا اسپتال وٺي وڃو.",
            ur: "ماں کو آج ہی C-EmONC والے RHC یا ہسپتال لے جائیں۔",
          },
          urgent: true,
        },
        { text: DO_NOT_GO_TO_BHU, urgent: false },
        {
          text: { sd: "ANC ڪارڊ ساڻ کڻي وڃو.", ur: "ANC کارڈ ساتھ لے جائیں۔" },
          urgent: false,
        },
        {
          text: {
            sd: "رت وهي، ڦِٽ اچن يا نظر ڌنڌي ٿئي ته هاڻي ئي اسپتال وڃو.",
            ur: "خون آئے، دورہ پڑے یا نظر دھندلی ہو تو ابھی ہسپتال جائیں۔",
          },
          urgent: true,
        },
      ],
      evidence,
      rule,
      followUpDays: null,
      referTo: REFER_RHC_CEMONC,
    };
  }

  /* --- Still questions left to ask --- */
  if (answered < ASK_ORDER.length) {
    return {
      severity: "routine",
      title: { sd: "نشانيون اڃا پڇڻيون آهن", ur: "علامات ابھی پوچھنی ہیں" },
      headline: {
        sd: "ماءُ کان باقي نشانيون پڇو.",
        ur: "ماں سے باقی علامات پوچھیں۔",
      },
      actions: [
        {
          text: {
            sd: "ايپ ۾ ٻڌايل هر سوال ماءُ کان پڇو.",
            ur: "ایپ میں بتائے گئے ہر سوال ماں سے پوچھیں۔",
          },
          urgent: false,
        },
      ],
      evidence: [
        { label: L_ASKED, value: `${answered} / ${ASK_ORDER.length}`, decisive: true },
        { label: L_NO_BP, value: "—" },
      ],
      rule,
      followUpDays: null,
    };
  }

  /* --- Exactly one milder sign: advise and see her tomorrow --- */
  if (milds.length === 1) {
    return {
      severity: "routine",
      title: { sd: "هڪ هلڪي نشاني", ur: "ایک ہلکی علامت" },
      headline: {
        sd: "ماءُ کي آرام ڪرايو ۽ سڀاڻي ٻيهر ڏسو.",
        ur: "ماں کو آرام کرائیں اور کل دوبارہ دیکھیں۔",
      },
      actions: [
        {
          text: { sd: "ماءُ کي آرام ڪرڻ لاءِ چئو.", ur: "ماں کو آرام کرنے کو کہیں۔" },
          urgent: false,
        },
        {
          text: { sd: "سڀاڻي ماءُ کي ٻيهر ڏسو.", ur: "کل ماں کو دوبارہ دیکھیں۔" },
          urgent: false,
        },
        {
          text: {
            sd: "ٻي نشاني پيدا ٿئي ته اڄ ئي اسپتال وٺي وڃو.",
            ur: "دوسری علامت پیدا ہو تو آج ہی ہسپتال لے جائیں۔",
          },
          urgent: true,
        },
        {
          text: {
            sd: "رت وهي، ڦِٽ اچن يا نظر ڌنڌي ٿئي ته هاڻي ئي اسپتال وٺي وڃو.",
            ur: "خون آئے، دورہ پڑے یا نظر دھندلی ہو تو ابھی ہسپتال لے جائیں۔",
          },
          urgent: true,
        },
      ],
      evidence: [
        { label: SIGN_LABELS[milds[0]], value: YES_WORD },
        {
          label: L_MILD_COUNT,
          value: `1 / ${PREGNANCY_MILD_REFER_COUNT}`,
          decisive: true,
        },
        { label: L_RED_COUNT, value: "0 / 1" },
        { label: L_NO_BP, value: "—" },
      ],
      rule,
      followUpDays: PREGNANCY_WATCH_FOLLOW_UP_DAYS,
    };
  }

  /* --- Nothing found --- */
  return {
    severity: "routine",
    title: { sd: "خطري جي ڪا نشاني ناهي", ur: "خطرے کی کوئی علامت نہیں" },
    headline: {
      sd: "مهيني ۾ هڪ ڀيرو ANC چڪاس لاءِ موڪليو.",
      ur: "مہینے میں ایک بار ANC چیک اپ کے لیے بھیجیں۔",
    },
    actions: [
      {
        text: {
          sd: "ماءُ کي مهيني ۾ هڪ ڀيرو ANC چڪاس لاءِ BHU موڪليو.",
          ur: "ماں کو مہینے میں ایک بار ANC چیک اپ کے لیے BHU بھیجیں۔",
        },
        urgent: false,
      },
      {
        text: {
          sd: "روز فولاد ۽ فوليڪ ايسڊ جي گوري کائڻ جي صلاح ڏيو.",
          ur: "روز آئرن اور فولک ایسڈ کی گولی لینے کا مشورہ دیں۔",
        },
        urgent: false,
      },
      {
        text: {
          sd: "رت وهي، ڦِٽ اچن يا نظر ڌنڌي ٿئي ته هاڻي ئي اسپتال وٺي وڃو.",
          ur: "خون آئے، دورہ پڑے یا نظر دھندلی ہو تو ابھی ہسپتال لے جائیں۔",
        },
        urgent: true,
      },
    ],
    evidence: [
      { label: L_ASKED, value: `${answered} / ${ASK_ORDER.length}`, decisive: true },
      { label: L_RED_COUNT, value: "0 / 1" },
      { label: L_MILD_COUNT, value: `0 / ${PREGNANCY_MILD_REFER_COUNT}` },
      { label: L_NO_BP, value: "—" },
    ],
    rule,
    followUpDays: PREGNANCY_ROUTINE_FOLLOW_UP_DAYS,
  };
}

export const pregnancyFlow: ProtocolFlow = {
  kind: "pregnancy",
  intro: {
    sd: "ماءُ کان خطري جون نشانيون پڇو. ڪو اوزار نه کپي.",
    ur: "ماں سے خطرے کی علامات پوچھیں۔ کوئی آلہ نہیں چاہیے۔",
  },
  // No device in the kit for pregnancy: nothing is measured, so nothing is
  // required. Classification is on spoken danger signs alone.
  requires: [],
  nextQuestions,
  classify,
};
