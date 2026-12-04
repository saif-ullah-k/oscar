/**
 * Bina Net — clinical constants. Sindh province.
 *
 * EVERY number the protocol engine decides on lives in this file, with the
 * guideline it comes from quoted next to it. Nothing downstream may invent,
 * interpolate or compute a threshold of its own: a flow that needs a number
 * imports it from here. That is what makes a Guidance auditable — you can
 * read one file and see the whole clinical rule set.
 *
 * Institutional chain, which is why the `rule` and `referTo` wording is what
 * it is:
 *   - The worker belongs to the LHW Program of the HEALTH DEPARTMENT,
 *     GOVERNMENT OF SINDH, and is supervised by a Lady Health Supervisor.
 *   - She REFERS INTO facilities managed by PPHI (Public Private Partnership
 *     Initiative): BHUs, and RHCs with C-EmONC.
 *   These are two different things and the text never conflates them.
 *
 * Facility tiers, in the department's own three-tier language:
 *   Primary   — BHU, dispensary, MCH centre. Routine. OTP nutrition
 *               enrolment. 300+ PPHI BHUs now run 24/7 maternity services.
 *   Secondary — RHC with C-EmONC (Comprehensive Emergency Obstetric and
 *               Newborn Care, at SELECT RHCs only), DHQ / General Hospital.
 *   Tertiary  — Teaching hospital.
 * An emergency is NEVER sent to a plain BHU: a BHU cannot do a caesarean or
 * run a newborn unit. Naming the right tier is the point of this module.
 *
 * Language: Sindhi (`sd`) is the primary language of the UI and of the
 * spoken output; Urdu (`ur`) is secondary. Both are always populated.
 *
 * No clock, no randomness, no I/O. Pure functions only.
 */

import type { Answer, CaseKind, Lang, ProtocolInput, Question, Reading } from "../types";

/* ------------------------------------------------------------------ */
/* 1. MUAC — acute malnutrition                                        */
/* ------------------------------------------------------------------ */

/**
 * Mid-Upper Arm Circumference, children 6–59 months.
 *
 * Rule: WHO 2013 / Pakistan National Guidelines for the Integrated
 * Management of Acute Malnutrition (IMAM), community case definitions:
 *   MUAC < 11.5 cm                  -> severe acute malnutrition (SAM)
 *   MUAC >= 11.5 and < 12.5 cm      -> moderate acute malnutrition (MAM)
 *   MUAC >= 12.5 cm                 -> no acute malnutrition
 * The comparison is strictly less-than, so exactly 11.5 is MAM and exactly
 * 12.5 is normal. The boundary tests pin this.
 *
 * SAM children are enrolled in the OTP (Outpatient Therapeutic Programme)
 * at the BHU and reported into NMIS (Nutrition Management Information
 * System). SAM with no appetite or with a danger sign goes to the
 * stabilisation centre at the secondary hospital instead.
 */
export const MUAC_SAM_CM = 11.5;
export const MUAC_MAM_CM = 12.5;

/** IMAM: MUAC is only valid as a case definition from 6 to 59 months. */
export const MUAC_VALID_FROM_MONTHS = 6;
export const MUAC_VALID_TO_MONTHS = 59;

/**
 * IMAM: bilateral pitting oedema of both feet is severe acute malnutrition
 * on its own, whatever the MUAC reads. It never downgrades a SAM MUAC.
 */
export const OEDEMA_IS_SAM = true;

/** IMAM follow-up intervals for community management. */
export const SAM_FOLLOW_UP_DAYS = 7;
export const MAM_FOLLOW_UP_DAYS = 14;
export const GROWTH_MONITORING_FOLLOW_UP_DAYS = 30;

/* ------------------------------------------------------------------ */
/* 2. Respiratory rate — pneumonia                                     */
/* ------------------------------------------------------------------ */

/**
 * Fast breathing, IMNCI (Integrated Management of Newborn and Childhood
 * Illness) "cough or difficult breathing" chart, MNCH Program Sindh.
 *   age <  12 months  -> fast breathing at >= 50 breaths/min
 *   age 12–59 months  -> fast breathing at >= 40 breaths/min
 * The comparison is >=, so 50/min at 8 months IS fast breathing and 49 is
 * not; 40/min at 18 months IS fast breathing and 39 is not.
 *
 * Note on young infants: IMNCI uses 60/min for infants under 2 months and
 * treats any fast breathing there as PSBI. Bina Net routes the under-2-month
 * child to the "newborn" flow instead of this one, so that band
 * deliberately does not appear here.
 */
export const RR_AGE_BAND_CUTOFF_MONTHS = 12;
export const RR_FAST_UNDER_12_MONTHS = 50;
export const RR_FAST_12_TO_59_MONTHS = 40;

/** IMNCI pneumonia follow-up: see the child again after 3 days. */
export const PNEUMONIA_FOLLOW_UP_DAYS = 3;
/** IMNCI cough or cold: return if not improving after 5 days. */
export const COUGH_COLD_FOLLOW_UP_DAYS = 5;

/**
 * Fast-breathing cut-off for an age in months.
 * Returns null when the child is outside the IMNCI 0–59 month range, which
 * the flow reports instead of guessing.
 */
export function fastBreathingThreshold(ageMonths: number | undefined): number | null {
  if (ageMonths === undefined || !Number.isFinite(ageMonths) || ageMonths < 0) return null;
  if (ageMonths > MUAC_VALID_TO_MONTHS) return null; // 60 months and over: not IMNCI
  return ageMonths < RR_AGE_BAND_CUTOFF_MONTHS
    ? RR_FAST_UNDER_12_MONTHS
    : RR_FAST_12_TO_59_MONTHS;
}

/* ------------------------------------------------------------------ */
/* 3. Newborn weight                                                   */
/* ------------------------------------------------------------------ */

/**
 * Rule: PSBI (Possible Serious Bacterial Infection) protocol and Essential
 * Newborn Care, MNCH Program Sindh.
 *
 * The LHW kit has a scale but NO thermometer, so temperature is never a
 * number here — it is the observational sign "feels cold to touch", which
 * the young-infant chart accepts at community level.
 *
 *   weight <  2.0 kg -> very low weight, refer now (secondary care)
 *   weight <  2.5 kg -> low birth weight, refer today + Kangaroo Mother Care
 *   weight >= 2.5 kg -> normal birth weight
 * Strict less-than, so exactly 2.5 kg is normal and 2.4 kg is low.
 *
 * A sick newborn goes to an RHC with C-EmONC or above, because C-EmONC
 * includes newborn care. A plain BHU cannot keep a sick newborn.
 */
export const NEWBORN_LOW_WEIGHT_KG = 2.5;
export const NEWBORN_VERY_LOW_WEIGHT_KG = 2.0;

/** LHW Program newborn visit schedule. */
export const NEWBORN_LOW_WEIGHT_FOLLOW_UP_DAYS = 2;
export const NEWBORN_ROUTINE_FOLLOW_UP_DAYS = 7;

/* ------------------------------------------------------------------ */
/* 4. Amoxicillin dispersible tablets — weight band table              */
/* ------------------------------------------------------------------ */

/**
 * Rule: IMNCI chart booklet, "give oral amoxicillin for pneumonia",
 * dispersible tablet 250 mg, TWO times a day for FIVE days.
 *
 * Dosing is a TABLE LOOKUP, never arithmetic on the weight. The bands are
 * half-open: minKg <= weight < maxKg.
 */
export interface AmoxicillinBand {
  minKg: number;
  /** Exclusive upper bound. */
  maxKg: number;
  /** Dispersible tablets per dose. 0.5 means half a tablet. */
  tablets: number;
  /** Milligrams per dose, for the audit trail. */
  mgPerDose: number;
}

export const AMOXICILLIN_TABLET_MG = 250;
export const AMOXICILLIN_DOSES_PER_DAY = 2;
export const AMOXICILLIN_DAYS = 5;

export const AMOXICILLIN_BANDS: readonly AmoxicillinBand[] = [
  { minKg: 2, maxKg: 4, tablets: 0.5, mgPerDose: 125 },
  { minKg: 4, maxKg: 10, tablets: 1, mgPerDose: 250 },
  { minKg: 10, maxKg: 14, tablets: 2, mgPerDose: 500 },
  { minKg: 14, maxKg: 20, tablets: 3, mgPerDose: 750 },
];

/** Table lookup. Returns null when the weight falls outside every band. */
export function amoxicillinBand(weightKg: number | null): AmoxicillinBand | null {
  if (weightKg === null || !Number.isFinite(weightKg)) return null;
  for (const band of AMOXICILLIN_BANDS) {
    if (weightKg >= band.minKg && weightKg < band.maxKg) return band;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 5. ORS and zinc — diarrhoea, LHW scope                              */
/* ------------------------------------------------------------------ */

/**
 * Rule: IMNCI Plan A (treat diarrhoea at home): low-osmolarity ORS after
 * every loose stool, plus zinc daily for 10 days.
 *   under 6 months      -> 10 mg zinc daily
 *   6 months and over   -> 20 mg zinc daily
 */
export const ZINC_MG_UNDER_6_MONTHS = 10;
export const ZINC_MG_FROM_6_MONTHS = 20;
export const ZINC_DAYS = 10;
export const ZINC_AGE_CUTOFF_MONTHS = 6;

export function zincMgPerDay(ageMonths: number | undefined): number {
  if (ageMonths !== undefined && ageMonths < ZINC_AGE_CUTOFF_MONTHS) {
    return ZINC_MG_UNDER_6_MONTHS;
  }
  return ZINC_MG_FROM_6_MONTHS;
}

/* ------------------------------------------------------------------ */
/* 6. EPI immunisation schedule, Sindh                                 */
/* ------------------------------------------------------------------ */

/**
 * Rule: EPI (Expanded Programme on Immunisation), Sindh — routine schedule.
 *   at birth  -> BCG, OPV-0
 *   6 weeks   -> Penta-1, OPV-1, PCV-1
 *   10 weeks  -> Penta-2, OPV-2, PCV-2
 *   14 weeks  -> Penta-3, OPV-3, PCV-3
 *   9 months  -> Measles-1
 *   15 months -> Measles-2
 *
 * Doses are grouped into the six CARD VISITS, because that is how an EPI
 * card is filled in and how an LHW reads it back. Overdue is flagged per
 * visit and reported per antigen.
 *
 * `dueDays` is written out as a literal so the engine never depends on
 * calendar arithmetic: EPI registers count completed weeks and months, and
 * this file fixes the conversion at 7 days per week and 30 days per month.
 * For the printed due DATE (shown on the card) use epiDueDates(dob) in
 * ./immunisation, which does real calendar arithmetic from a given date.
 */
export const EPI_DAYS_PER_WEEK = 7;
export const EPI_DAYS_PER_MONTH = 30;

/**
 * A dose counts as overdue only once the due age has PASSED. On the due day
 * itself it is due, not overdue. Grace is zero: EPI has no grace period,
 * a late dose is given at the next session.
 */
export const EPI_OVERDUE_GRACE_DAYS = 0;

/** Overdue by this much or more is called out as time-critical. */
export const EPI_URGENT_OVERDUE_DAYS = 30;

export interface EpiVisit {
  id: string;
  /** Antigen codes exactly as printed on the EPI card. */
  antigens: readonly string[];
  /** Due age in weeks, when the card expresses it in weeks. */
  dueWeeks?: number;
  /** Due age in months, when the card expresses it in months. */
  dueMonths?: number;
  /** Due age in days. Literal, derived from the two fields above. */
  dueDays: number;
  /** Spoken name of the visit. */
  label: Record<Lang, string>;
  /** Spoken "has this been given?" question. */
  ask: Record<Lang, string>;
  /** Spoken due age, for the evidence line. */
  dueLabel: Record<Lang, string>;
  /** Measles doses are chased hardest: outbreak risk. */
  timeCritical?: boolean;
}

export const EPI_SCHEDULE: readonly EpiVisit[] = [
  {
    id: "epi_birth",
    antigens: ["BCG", "OPV-0"],
    dueWeeks: 0,
    dueDays: 0,
    label: {
      sd: "ڄمڻ وقت جا ٽِڪا: BCG ۽ پوليو جا قطرا",
      ur: "پیدائش کے ٹیکے: BCG اور پولیو کے قطرے",
    },
    ask: {
      sd: "ڄمڻ وقت وارا ٽِڪا لڳي چڪا آهن؟",
      ur: "پیدائش والے ٹیکے لگ چکے ہیں؟",
    },
    dueLabel: { sd: "ڄمڻ وقت", ur: "پیدائش پر" },
  },
  {
    id: "epi_6w",
    antigens: ["Penta-1", "OPV-1", "PCV-1"],
    dueWeeks: 6,
    dueDays: 42,
    label: {
      sd: "ڇهن هفتن جا ٽِڪا: پينٽا، پوليو ۽ PCV پهرين خوراڪ",
      ur: "چھ ہفتے کے ٹیکے: پینٹا، پولیو اور PCV پہلی خوراک",
    },
    ask: {
      sd: "ڇهن هفتن وارا ٽِڪا لڳي چڪا آهن؟",
      ur: "چھ ہفتے والے ٹیکے لگ چکے ہیں؟",
    },
    dueLabel: { sd: "ڇهه هفتا", ur: "چھ ہفتے" },
  },
  {
    id: "epi_10w",
    antigens: ["Penta-2", "OPV-2", "PCV-2"],
    dueWeeks: 10,
    dueDays: 70,
    label: {
      sd: "ڏهن هفتن جا ٽِڪا: پينٽا، پوليو ۽ PCV ٻي خوراڪ",
      ur: "دس ہفتے کے ٹیکے: پینٹا، پولیو اور PCV دوسری خوراک",
    },
    ask: {
      sd: "ڏهن هفتن وارا ٽِڪا لڳي چڪا آهن؟",
      ur: "دس ہفتے والے ٹیکے لگ چکے ہیں؟",
    },
    dueLabel: { sd: "ڏهه هفتا", ur: "دس ہفتے" },
  },
  {
    id: "epi_14w",
    antigens: ["Penta-3", "OPV-3", "PCV-3"],
    dueWeeks: 14,
    dueDays: 98,
    label: {
      sd: "چوڏهن هفتن جا ٽِڪا: پينٽا، پوليو ۽ PCV ٽين خوراڪ",
      ur: "چودہ ہفتے کے ٹیکے: پینٹا، پولیو اور PCV تیسری خوراک",
    },
    ask: {
      sd: "چوڏهن هفتن وارا ٽِڪا لڳي چڪا آهن؟",
      ur: "چودہ ہفتے والے ٹیکے لگ چکے ہیں؟",
    },
    dueLabel: { sd: "چوڏهن هفتا", ur: "چودہ ہفتے" },
  },
  {
    id: "epi_measles_1",
    antigens: ["Measles-1"],
    dueMonths: 9,
    dueDays: 270,
    label: { sd: "خسره جي پهرين خوراڪ", ur: "خسرہ کی پہلی خوراک" },
    ask: {
      sd: "خسره جو پهريون ٽِڪو لڳي چڪو آهي؟",
      ur: "خسرہ کا پہلا ٹیکہ لگ چکا ہے؟",
    },
    dueLabel: { sd: "نَوَ مهينا", ur: "نو ماہ" },
    timeCritical: true,
  },
  {
    id: "epi_measles_2",
    antigens: ["Measles-2"],
    dueMonths: 15,
    dueDays: 450,
    label: { sd: "خسره جي ٻي خوراڪ", ur: "خسرہ کی دوسری خوراک" },
    ask: {
      sd: "خسره جو ٻيو ٽِڪو لڳي چڪو آهي؟",
      ur: "خسرہ کا دوسرا ٹیکہ لگ چکا ہے؟",
    },
    dueLabel: { sd: "پندرهن مهينا", ur: "پندرہ ماہ" },
    timeCritical: true,
  },
];

/** EPI card follow-up: look at the card again a week after a catch-up. */
export const EPI_CATCH_UP_FOLLOW_UP_DAYS = 7;

/* ------------------------------------------------------------------ */
/* 7. Pregnancy danger signs — no blood pressure machine               */
/* ------------------------------------------------------------------ */

/**
 * Rule: MNCH Program Sindh, ANC danger-sign protocol, asked by voice.
 *
 * An LHW has NO blood pressure cuff and no urine dipstick, so pre-eclampsia
 * is never "diagnosed" here. Classification is on signs alone:
 *   any one of  vaginal bleeding / convulsions / blurred vision -> emergency
 *   two or more of the milder signs                             -> refer today
 *   one milder sign                                             -> advise, see tomorrow
 *   none                                                        -> routine ANC
 *
 * Every obstetric danger sign goes to an RHC with C-EmONC or above, never
 * to a plain BHU: bleeding and fits need a theatre, blood and a doctor.
 */
export const PREGNANCY_EMERGENCY_SIGN_IDS: readonly string[] = [
  "preg_bleeding",
  "preg_fits",
  "preg_blurred_vision",
];

export const PREGNANCY_MILD_SIGN_IDS: readonly string[] = [
  "preg_headache",
  "preg_swelling",
  "preg_reduced_movement",
  "preg_abdominal_pain",
];

/** How many milder signs together mean "go today". */
export const PREGNANCY_MILD_REFER_COUNT = 2;

export const PREGNANCY_WATCH_FOLLOW_UP_DAYS = 1;
export const PREGNANCY_ROUTINE_FOLLOW_UP_DAYS = 30;

/* ------------------------------------------------------------------ */
/* 8. Where to refer — the three tiers, named explicitly               */
/* ------------------------------------------------------------------ */

/** Primary tier. Routine, same-day, LHW's own catchment facility. */
export const REFER_BHU: Record<Lang, string> = {
  sd: "ويجھو بنيادي صحت مرڪز (BHU) — پرائمري درجو",
  ur: "قریبی بنیادی مرکز صحت (BHU) — پرائمری درجہ",
};

/** Primary tier, nutrition: OTP enrolment, reported into NMIS. */
export const REFER_BHU_OTP: Record<Lang, string> = {
  sd: "بنيادي صحت مرڪز (BHU)، OTP ۾ داخلا لاءِ",
  ur: "بنیادی مرکز صحت (BHU)، OTP میں اندراج کے لیے",
};

/** Primary tier, EPI session. */
export const REFER_BHU_EPI: Record<Lang, string> = {
  sd: "بنيادي صحت مرڪز (BHU) جو EPI مرڪز",
  ur: "بنیادی مرکز صحت (BHU) کا EPI مرکز",
};

/**
 * Secondary tier for obstetric and newborn emergencies: an RHC that has
 * C-EmONC, or the DHQ. Select RHCs only — the text says so out loud.
 */
export const REFER_RHC_CEMONC: Record<Lang, string> = {
  sd: "C-EmONC وارو ڳوٺاڻو صحت مرڪز (RHC) يا ڊي ايڇ ڪيو اسپتال — سيڪنڊري درجو",
  ur: "C-EmONC والا رورل ہیلتھ سینٹر (RHC) یا ڈی ایچ کیو ہسپتال — سیکنڈری درجہ",
};

/** Secondary tier for severe child illness. */
export const REFER_SECONDARY_CHILD: Record<Lang, string> = {
  sd: "ڳوٺاڻو صحت مرڪز (RHC) يا ڊي ايڇ ڪيو اسپتال — سيڪنڊري درجو",
  ur: "رورل ہیلتھ سینٹر (RHC) یا ڈی ایچ کیو ہسپتال — سیکنڈری درجہ",
};

/** Secondary tier, nutrition: inpatient stabilisation centre. */
export const REFER_STABILISATION_CENTRE: Record<Lang, string> = {
  sd: "ڊي ايڇ ڪيو اسپتال جو اسٽيبلائيزيشن سينٽر — سيڪنڊري درجو",
  ur: "ڈی ایچ کیو ہسپتال کا سٹیبلائزیشن سنٹر — سیکنڈری درجہ",
};

/** Beyond C-EmONC. */
export const REFER_TERTIARY: Record<Lang, string> = {
  sd: "ٽيچنگ اسپتال — ٽرشري درجو",
  ur: "ٹیچنگ ہسپتال — ٹرشری درجہ",
};

/**
 * Said out loud whenever the destination is secondary: the single most
 * dangerous mistake is carrying an emergency to a facility that cannot
 * treat it.
 */
export const DO_NOT_GO_TO_BHU: Record<Lang, string> = {
  sd: "عام BHU تي نه وڃو، اُتي هي علاج ناهي.",
  ur: "عام BHU نہ لے جائیں، وہاں یہ علاج نہیں ہوتا۔",
};

/* ------------------------------------------------------------------ */
/* 9. Rule attribution — owning programme plus protocol                */
/* ------------------------------------------------------------------ */

/**
 * The `rule` field of every Guidance comes from here, so the named
 * guideline can never drift from the case it decided.
 */
export const RULES: Record<CaseKind, Record<Lang, string>> = {
  malnutrition: {
    sd: "قومي IMAM هدايت نامو — SAM جي داخلا BHU جي OTP ۾، رپورٽ NMIS ۾",
    ur: "قومی IMAM ہدایت نامہ — SAM کا اندراج BHU کے OTP میں، رپورٹ NMIS میں",
  },
  pneumonia: {
    sd: "IMNCI — MNCH پروگرام، سنڌ",
    ur: "IMNCI — ایم این سی ایچ پروگرام، سندھ",
  },
  pregnancy: {
    sd: "MNCH پروگرام، سنڌ — ANC خطري جي نشانين جو ضابطو",
    ur: "ایم این سی ایچ پروگرام، سندھ — ANC خطرے کی علامات کا ضابطہ",
  },
  newborn: {
    sd: "PSBI ۽ بنيادي نوزائيده سنڀال — MNCH پروگرام، سنڌ",
    ur: "PSBI اور بنیادی نومولود نگہداشت — ایم این سی ایچ پروگرام، سندھ",
  },
  immunisation: {
    sd: "EPI شيڊول — سنڌ",
    ur: "EPI شیڈول — سندھ",
  },
};

/* ------------------------------------------------------------------ */
/* 10. Shared spoken vocabulary                                        */
/* ------------------------------------------------------------------ */

/** Headlines reused across flows, so the worker hears the same sentence. */
export const HEADLINE_GO_NOW_SECONDARY: Record<Lang, string> = {
  sd: "هاڻي ئي C-EmONC واري RHC يا اسپتال وٺي وڃو، رات هجي ته به.",
  ur: "ابھی C-EmONC والے RHC یا ہسپتال لے جائیں، رات ہو تو بھی۔",
};

export const HEADLINE_GO_TODAY_BHU: Record<Lang, string> = {
  sd: "اڄ ئي BHU وٺي وڃو.",
  ur: "آج ہی BHU لے جائیں۔",
};

export const EV_THRESHOLD: Record<Lang, string> = { sd: "حد", ur: "حد" };
export const EV_GAP: Record<Lang, string> = { sd: "فرق", ur: "فرق" };
export const EV_AGE: Record<Lang, string> = { sd: "عمر", ur: "عمر" };
export const EV_PRESENT: Record<Lang, string> = { sd: "موجود", ur: "موجود" };
export const EV_ABSENT: Record<Lang, string> = { sd: "ناهي", ur: "نہیں" };
export const EV_TIER: Record<Lang, string> = { sd: "ڪهڙو درجو", ur: "کون سا درجہ" };

/* ------------------------------------------------------------------ */
/* 11. Pure helpers shared by the flows                                */
/* ------------------------------------------------------------------ */

/** Latest reading for a key, by timestamp then by position. */
export function getReading(input: ProtocolInput, key: string): Reading | undefined {
  let found: Reading | undefined;
  for (const r of input.readings) {
    if (r.key !== key) continue;
    if (found === undefined || r.at >= found.at) found = r;
  }
  return found;
}

/** Numeric value of a reading, or null when it was never taken. */
export function getNumber(input: ProtocolInput, key: string): number | null {
  const r = getReading(input, key);
  if (r === undefined || !Number.isFinite(r.value)) return null;
  return r.value;
}

/** Latest answer for a question id. */
export function answerOf(input: ProtocolInput, questionId: string): Answer | undefined {
  let found: Answer | undefined;
  for (const a of input.answers) {
    if (a.questionId !== questionId) continue;
    if (found === undefined || a.at >= found.at) found = a;
  }
  return found;
}

export function isAnswered(input: ProtocolInput, questionId: string): boolean {
  return answerOf(input, questionId) !== undefined;
}

export const OPTION_YES = "yes";
export const OPTION_NO = "no";
export const OPTION_UNKNOWN = "unknown";

/** True only for an explicit yes. An unanswered question is never a yes. */
export function isYes(input: ProtocolInput, questionId: string): boolean {
  const a = answerOf(input, questionId);
  if (a === undefined) return false;
  return a.value === true || a.optionId === OPTION_YES;
}

export function isNo(input: ProtocolInput, questionId: string): boolean {
  const a = answerOf(input, questionId);
  if (a === undefined) return false;
  return a.value === false || a.optionId === OPTION_NO;
}

/** "The mother does not know" — for EPI this counts as not given. */
export function isUnknown(input: ProtocolInput, questionId: string): boolean {
  const a = answerOf(input, questionId);
  if (a === undefined) return false;
  return a.optionId === OPTION_UNKNOWN || a.value === OPTION_UNKNOWN;
}

/** Yes / no options, with the spoken forms the recogniser may return. */
const YES_OPTION = {
  id: OPTION_YES,
  label: { sd: "ها", ur: "ہاں" } as Record<Lang, string>,
  accept: ["ها", "هائو", "آهي", "ها ها", "ہاں", "جی", "جی ہاں", "ہے"],
  value: true as boolean,
};

const NO_OPTION = {
  id: OPTION_NO,
  label: { sd: "نه", ur: "نہیں" } as Record<Lang, string>,
  accept: ["نه", "ناهي", "نه آهي", "ڪونهي", "نہیں", "نہ", "کوئی نہیں"],
  value: false as boolean,
};

const UNKNOWN_OPTION = {
  id: OPTION_UNKNOWN,
  label: { sd: "خبر ناهي", ur: "معلوم نہیں" } as Record<Lang, string>,
  accept: ["خبر ناهي", "ياد ناهي", "پتو ناهي", "معلوم نہیں", "پتہ نہیں", "یاد نہیں"],
  value: OPTION_UNKNOWN as string,
};

/** Build a two-option spoken question. */
export function yesNoQuestion(
  id: string,
  prompt: Record<Lang, string>,
  dangerSign = false,
): Question {
  return {
    id,
    prompt,
    options: [{ ...YES_OPTION }, { ...NO_OPTION }],
    ...(dangerSign ? { dangerSign: true } : {}),
  };
}

/** Build a three-option question, for card reading where "don't know" is real. */
export function yesNoUnknownQuestion(id: string, prompt: Record<Lang, string>): Question {
  return {
    id,
    prompt,
    options: [{ ...YES_OPTION }, { ...NO_OPTION }, { ...UNKNOWN_OPTION }],
  };
}

/* ---------- number formatting for evidence lines ---------- */

/** Round for display only. Comparisons always use the raw value. */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** "11.4", "50", "0.5" — no trailing zeros, Western digits for TTS. */
export function fmt(n: number): string {
  return String(round2(n));
}
