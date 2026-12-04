/**
 * Bina Net — seed data.
 *
 * The app must never open as an empty shell: a Lady Health Worker who taps the
 * icon should see her own round, and a judge who opens it cold should see a
 * realistic register with two visits still waiting to upload.
 *
 * Geography is real PPHI Sindh structure, not invented:
 *   Union Council  Jhok Sharif  (جھوڪ شريف)
 *   District       Thatta       (ٺٽو)
 *   Regional Office RO-I Hyderabad — which covers Hyderabad, Jamshoro, Dadu,
 *                  Thatta, Matiari, Tando Muhammad Khan and Tando Allahyar.
 *
 * Facility tiers are the Health Department's own:
 *   BHU  — Basic Health Unit, the local 24/7 maternity centre, routine referral
 *   RHC  — Rural Health Centre with C-EmONC, obstetric / newborn emergencies
 *   DHQ  — District Headquarters hospital, secondary care
 *
 * In the real LHW Program each worker is supervised by a Lady Health
 * Supervisor (LHS) who visits and checks her registers by hand. The LHS is the
 * actual audience for the evidence record this app produces, so she is named
 * in the seeded profile rather than left as an anonymous "officer".
 *
 * `Visit` in lib/types.ts has no field for the supervisor, the union council
 * or the facilities, and that file is a shared contract we must not change.
 * They live in the store's own `meta` object store instead, as a JSON-encoded
 * `FieldProfile`, reached through `getFieldProfile()` / `setFieldProfile()`.
 *
 * LANGUAGE: Sindh-only deployment, so Sindhi is primary and Urdu secondary.
 * Every user-facing string here is real Sindhi or Urdu. No English UI exists.
 *
 * Every seeded record carries `intake._seed === true` (and a visible Sindhi
 * label) so it is obviously an example and can be told apart from real work.
 */

import type { Guidance, Lang, Reading, Visit } from "@/lib/types";
import { AppendOnlyError, getStore, META_SEEDED, SEED_KEY, type BinaNetStore } from "./index";

/* ------------------------------------------------------------------ */
/* Identity — the LHW Program record this device belongs to            */
/* ------------------------------------------------------------------ */

export const SEED_LHW_ID = "LHW/THA/JS/0142";
const META_PROFILE = "fieldProfile";

export interface FacilityRef {
  /** "BHU" | "RHC" | "DHQ" — the department's tiers. */
  tier: "BHU" | "RHC" | "DHQ";
  name: Record<Lang, string>;
  /** Set on the RHC that has Comprehensive Emergency Obstetric and Newborn Care. */
  cemonc?: boolean;
  /** Rough travel time by road, as the worker would say it. */
  travel?: Record<Lang, string>;
}

export interface FieldProfile {
  lhw: { name: Record<Lang, string>; code: string };
  /** The Lady Health Supervisor who checks these registers. */
  lhs: { name: Record<Lang, string>; code: string };
  unionCouncil: Record<Lang, string>;
  district: Record<Lang, string>;
  province: Record<Lang, string>;
  regionalOffice: Record<Lang, string>;
  programme: Record<Lang, string>;
  /** Routine referral first, then the emergency tiers. */
  facilities: FacilityRef[];
  /** True for the profile shipped as demo data. */
  seeded?: boolean;
}

export const SEED_PROFILE: FieldProfile = {
  lhw: {
    name: { sd: "سڪينه جوکيو", ur: "سکینہ جوکھیو" },
    code: SEED_LHW_ID,
  },
  lhs: {
    name: { sd: "ڀاڳان ٺهيم", ur: "بھاگاں ٹھہیم" },
    code: "LHS/THA/JS/07",
  },
  unionCouncil: { sd: "يونين ڪائونسل جھوڪ شريف", ur: "یونین کونسل جھوک شریف" },
  district: { sd: "ضلعو ٺٽو", ur: "ضلع ٹھٹہ" },
  province: { sd: "سنڌ", ur: "سندھ" },
  regionalOffice: { sd: "ريجنل آفيس I ـ حيدرآباد", ur: "ریجنل آفس I ـ حیدرآباد" },
  programme: {
    sd: "ليڊي هيلٿ ورڪر پروگرام، صحت کاتو، حڪومت سنڌ",
    ur: "لیڈی ہیلتھ ورکر پروگرام، محکمہ صحت، حکومت سندھ",
  },
  facilities: [
    {
      tier: "BHU",
      name: { sd: "بي ايڇ يو جھوڪ شريف", ur: "بی ایچ یو جھوک شریف" },
      travel: { sd: "پنڌرهن منٽ پنڌ", ur: "پندرہ منٹ پیدل" },
    },
    {
      tier: "RHC",
      name: { sd: "آر ايڇ سي ميرپور ساڪرو (C-EmONC)", ur: "آر ایچ سی میرپور ساکرو (C-EmONC)" },
      cemonc: true,
      travel: { sd: "چاليهه منٽ گاڏيءَ تي", ur: "چالیس منٹ گاڑی پر" },
    },
    {
      tier: "DHQ",
      name: { sd: "ڊي ايڇ ڪيو اسپتال ٺٽو", ur: "ڈی ایچ کیو ہسپتال ٹھٹہ" },
      travel: { sd: "هڪ ڪلاڪ گاڏيءَ تي", ur: "ایک گھنٹہ گاڑی پر" },
    },
  ],
  seeded: true,
};

/** The worker's profile: identity, supervisor, union council, facilities. */
export async function getFieldProfile(store?: BinaNetStore): Promise<FieldProfile | null> {
  const s = store ?? getStore();
  try {
    await s.init();
    const raw = await s.getMeta(META_PROFILE);
    if (typeof raw !== "string" || !raw) return null;
    return JSON.parse(raw) as FieldProfile;
  } catch {
    return null;
  }
}

export async function setFieldProfile(profile: FieldProfile, store?: BinaNetStore): Promise<void> {
  const s = store ?? getStore();
  try {
    await s.init();
    await s.setMeta(META_PROFILE, JSON.stringify(profile));
  } catch {
    // Profile is metadata — losing it must never block a visit.
  }
}

/** The facility to name when referring, by tier. */
export function facilityByTier(profile: FieldProfile, tier: FacilityRef["tier"]): FacilityRef | null {
  return profile.facilities.find((f) => f.tier === tier) ?? null;
}

/* ------------------------------------------------------------------ */
/* Seed labelling                                                      */
/* ------------------------------------------------------------------ */

/** Shown on seeded rows so nobody mistakes demo data for a real register. */
export const SEED_LABEL: Record<Lang, string> = {
  sd: "مثال طور رکيل ڄاڻ",
  ur: "مثال کے طور پر رکھا گیا ریکارڈ",
};

const SEED_INTAKE = {
  [SEED_KEY]: true as const,
  seedLabel: SEED_LABEL.sd,
  uc: SEED_PROFILE.unionCouncil.sd,
  district: SEED_PROFILE.district.sd,
};

/* ------------------------------------------------------------------ */
/* Time helpers — deterministic within a day, so re-seeding is a no-op */
/* ------------------------------------------------------------------ */

function at(daysAgo: number, hour: number, minute: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function plusMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

/* ------------------------------------------------------------------ */
/* Seeded visits                                                       */
/* ------------------------------------------------------------------ */

function reading(
  key: string,
  value: number,
  unit: string,
  source: Reading["source"],
  atIso: string,
  extra: Partial<Reading> = {},
): Reading {
  return { key, value, unit, source, at: atIso, ...extra };
}

function buildVisits(): Visit[] {
  /* ---- 1. Severe acute malnutrition, uploaded two days ago ------- */
  const t1 = at(2, 9, 20);
  const v1: Visit = {
    id: "seed-visit-0417-muac",
    kind: "malnutrition",
    household: "HH 0417",
    patientName: "روشني ملاح",
    ageMonths: 14,
    transcript:
      "ٻارڙي روشني، ڏيڍ سال جي، ماءُ چوي ٿي کائڻ ۾ دل نه ٿي لڳي. ٽيپ ڳاڙهي تي آئي.",
    intake: { ...SEED_INTAKE, caretaker: "ماءُ", mother: "حسن بانو ملاح" },
    readings: [
      reading("muac_cm", 10.8, "cm", "ocr", plusMinutes(t1, 4), {
        confidence: 0.94,
        photoId: "seed-photo-0417-muac",
      }),
    ],
    answers: [],
    guidance: guidanceSamSevere(),
    status: "complete",
    lhwId: SEED_LHW_ID,
    startedAt: t1,
    completedAt: plusMinutes(t1, 7),
    syncedAt: plusMinutes(t1, 240),
  };

  /* ---- 2. Fast breathing pneumonia, uploaded yesterday ----------- */
  const t2 = at(1, 10, 5);
  const v2: Visit = {
    id: "seed-visit-0423-rr",
    kind: "pneumonia",
    household: "HH 0423",
    patientName: "ڌڻي بخش سمون",
    ageMonths: 7,
    transcript:
      "ست مهينن جو ٻار، ٽي ڏينهن کان کنگهه، رات جو ساهه جلدي کڻي ٿو. ٻڌڻ ۾ سيٽي نه آئي.",
    intake: { ...SEED_INTAKE, coughDays: 3, caretaker: "ماءُ" },
    readings: [
      reading("resp_rate", 54, "per_min", "count", plusMinutes(t2, 2)),
    ],
    answers: [],
    guidance: guidancePneumonia(),
    status: "complete",
    lhwId: SEED_LHW_ID,
    startedAt: t2,
    completedAt: plusMinutes(t2, 5),
    syncedAt: plusMinutes(t2, 190),
  };

  /* ---- 3. Low birth weight newborn, uploaded yesterday ----------- */
  const t3 = at(1, 12, 40);
  const v3: Visit = {
    id: "seed-visit-0431-newborn",
    kind: "newborn",
    household: "HH 0431",
    patientName: "اللهڏنو جوکيو",
    ageMonths: 0,
    transcript:
      "ٻار پرهاڙي ڄائو، ٻه ڏينهن اڳ. ڇهڻ ۾ ٿڌو لڳي ٿو، کير چوسڻ ۾ سست آهي.",
    intake: { ...SEED_INTAKE, birthPlace: "گهر ۾ ڄائو", ageDays: 2 },
    readings: [reading("weight_kg", 2.2, "kg", "voice", plusMinutes(t3, 3))],
    answers: [],
    guidance: guidanceNewbornLbw(),
    status: "complete",
    lhwId: SEED_LHW_ID,
    startedAt: t3,
    completedAt: plusMinutes(t3, 9),
    syncedAt: plusMinutes(t3, 130),
  };

  /* ---- 4. Immunisation on schedule, uploaded this morning -------- */
  const t4 = at(0, 8, 55);
  const v4: Visit = {
    id: "seed-visit-0408-epi",
    kind: "immunisation",
    household: "HH 0408",
    patientName: "ڀوري ڏاهري",
    ageMonths: 9,
    transcript: "ڪارڊ ڏٺو، پينٽا ٽي لڳل آهي. هاڻي خسري جو ٽيڪو رهيل آهي.",
    intake: { ...SEED_INTAKE, cardSeen: true, lastDose: "Penta-3" },
    readings: [
      reading("epi_doses_done", 3, "count", "ocr", plusMinutes(t4, 3), {
        confidence: 0.88,
        photoId: "seed-photo-0408-epi",
      }),
    ],
    answers: [],
    guidance: guidanceEpiDue(),
    status: "complete",
    lhwId: SEED_LHW_ID,
    startedAt: t4,
    completedAt: plusMinutes(t4, 6),
    syncedAt: plusMinutes(t4, 45),
  };

  /* ---- 5. ANC danger signs — STILL IN THE OUTBOX ----------------- */
  const t5 = at(0, 11, 30);
  const v5: Visit = {
    id: "seed-visit-0419-anc",
    kind: "pregnancy",
    household: "HH 0419",
    patientName: "گلاب خاتون ڪٽيار",
    gestationWeeks: 34,
    transcript:
      "اٺون مهينو. ٻن ڏينهن کان مٿي ۾ سخت سُور، پيرن ۾ سُوڄ، اکين اڳيان ڌنڌ. رت نه وهيو.",
    intake: { ...SEED_INTAKE, gravida: 4, para: 3, ancVisits: 2 },
    readings: [],
    answers: [
      { questionId: "anc_headache", optionId: "yes", value: true, viaVoice: true, at: plusMinutes(t5, 2) },
      { questionId: "anc_swelling", optionId: "yes", value: true, viaVoice: true, at: plusMinutes(t5, 3) },
      { questionId: "anc_blurred_vision", optionId: "yes", value: true, viaVoice: true, at: plusMinutes(t5, 4) },
      { questionId: "anc_bleeding", optionId: "no", value: false, viaVoice: true, at: plusMinutes(t5, 5) },
    ],
    guidance: guidanceAncDanger(),
    status: "complete",
    lhwId: SEED_LHW_ID,
    startedAt: t5,
    completedAt: plusMinutes(t5, 8),
    // No syncedAt: this is the pending state the worker should see at once.
  };

  /* ---- 6. MUAC photo the on-device reader deferred — IN THE OUTBOX */
  const t6 = at(0, 12, 15);
  const v6: Visit = {
    id: "seed-visit-0426-muac-deferred",
    kind: "malnutrition",
    household: "HH 0426",
    patientName: "سانول ٺهيم",
    ageMonths: 23,
    transcript:
      "ٻه سالن جو ٻار. ٽيپ جو نشان صاف نه پيو پڙهجي، اُس تيز هئي. تصوير رکي ڇڏي.",
    intake: { ...SEED_INTAKE, caretaker: "ڏاڏي" },
    readings: [],
    answers: [],
    guidance: null,
    status: "complete",
    deferred: {
      reason: "ٽيپ جو نشان صاف نه پڙهجي سگهيو — ڪلائوڊ تي ٻيهر پڙهبو",
      photoId: "seed-photo-0426-muac",
    },
    lhwId: SEED_LHW_ID,
    startedAt: t6,
    completedAt: plusMinutes(t6, 4),
    // No syncedAt: when this uploads, the cloud re-reads the photo and sends
    // back a `resolved` reading, which sync.ts applies as a correction event.
  };

  return [v1, v2, v3, v4, v5, v6];
}

/* ------------------------------------------------------------------ */
/* Seeded guidance                                                     */
/* ------------------------------------------------------------------ */

function guidanceSamSevere(): Guidance {
  return {
    severity: "emergency",
    title: { sd: "تمام سخت غذائي کوٽ", ur: "شدید غذائی کمی" },
    headline: { sd: "اڄ ئي RHC ميرپور ساڪرو موڪليو", ur: "آج ہی آر ایچ سی میرپور ساکرو بھیجیں" },
    actions: [
      { text: { sd: "ماءُ سان گڏ اڄ ئي روانو ڪريو، سڀاڻي جو انتظار نه ڪريو", ur: "ماں کے ساتھ آج ہی روانہ کریں، کل کا انتظار نہ کریں" }, urgent: true },
      { text: { sd: "رستي ۾ کير پيئارڻ جاري رکو", ur: "راستے میں دودھ پلانا جاری رکھیں" }, urgent: false },
      { text: { sd: "ٻار کي ڍڪي رکو، ٿڌ کان بچايو", ur: "بچے کو ڈھانپ کر رکھیں، سردی سے بچائیں" }, urgent: false },
    ],
    evidence: [
      { label: { sd: "ٻانهن جي ماپ (MUAC)", ur: "بازو کی پیمائش (MUAC)" }, value: "10.8 سم", decisive: true },
      { label: { sd: "حد", ur: "حد" }, value: "11.5 سم" },
      { label: { sd: "فرق", ur: "فرق" }, value: "0.7 سم گهٽ" },
    ],
    rule: { sd: "قومي IMAM هدايتنامو", ur: "قومی IMAM ہدایت نامہ" },
    followUpDays: 7,
    referTo: { sd: "آر ايڇ سي ميرپور ساڪرو (C-EmONC)", ur: "آر ایچ سی میرپور ساکرو (C-EmONC)" },
  };
}

function guidancePneumonia(): Guidance {
  return {
    severity: "treat",
    title: { sd: "نمونيا ـ ساهه جلدي کڻڻ", ur: "نمونیا ـ تیز سانس" },
    headline: { sd: "ايموڪسيلين DT ڏيو ۽ ٽي ڏينهن ۾ وري ڏسو", ur: "اموکسیلین DT دیں اور تین دن میں دوبارہ دیکھیں" },
    actions: [
      { text: { sd: "ايموڪسيلين DT پنج ڏينهن، ڏينهن ۾ ٻه ڀيرا", ur: "اموکسیلین DT پانچ دن، دن میں دو بار" }, urgent: false },
      { text: { sd: "کير ۽ پاڻي جاري رکو", ur: "دودھ اور پانی جاری رکھیں" }, urgent: false },
      { text: { sd: "ساهه ۾ وڌيڪ تڪليف ٿئي ته هڪدم BHU وڃو", ur: "سانس میں مزید تکلیف ہو تو فوراً بی ایچ یو جائیں" }, urgent: true },
    ],
    evidence: [
      { label: { sd: "ساهن جو شمار", ur: "سانسوں کی گنتی" }, value: "54 في منٽ", decisive: true },
      { label: { sd: "حد (2 کان 11 مهينا)", ur: "حد (2 تا 11 ماہ)" }, value: "50 في منٽ" },
      { label: { sd: "عمر", ur: "عمر" }, value: "7 مهينا" },
    ],
    rule: { sd: "IMCI ساهه جي شمار جو قاعدو", ur: "IMCI سانس گنتی کا قاعدہ" },
    followUpDays: 3,
  };
}

function guidanceNewbornLbw(): Guidance {
  return {
    severity: "refer",
    title: { sd: "ڄمڻ وقت گهٽ وزن", ur: "پیدائش کے وقت کم وزن" },
    headline: { sd: "اڄ ئي RHC ميرپور ساڪرو ۾ ڏيکاريو", ur: "آج ہی آر ایچ سی میرپور ساکرو میں دکھائیں" },
    actions: [
      { text: { sd: "ٻار کي ماءُ جي سيني سان لائي ڍڪي رکو (ڪينگرو)", ur: "بچے کو ماں کے سینے سے لگا کر ڈھانپ کر رکھیں (کینگرو)" }, urgent: true },
      { text: { sd: "هر ٻن ڪلاڪن ۾ ماءُ جو کير پيئاريو", ur: "ہر دو گھنٹے میں ماں کا دودھ پلائیں" }, urgent: true },
      { text: { sd: "ٿڌ کان بچايو، نهائڻ نه ڏيو", ur: "سردی سے بچائیں، نہلائیں نہیں" }, urgent: false },
    ],
    evidence: [
      { label: { sd: "وزن", ur: "وزن" }, value: "2.2 ڪلو", decisive: true },
      { label: { sd: "حد", ur: "حد" }, value: "2.5 ڪلو" },
      { label: { sd: "IMCI نشاني", ur: "IMCI نشانی" }, value: "ڇهڻ ۾ ٿڌو" },
    ],
    rule: { sd: "IMCI نوزائيده سنڀال", ur: "IMCI نوزائیدہ نگہداشت" },
    followUpDays: 2,
    referTo: { sd: "آر ايڇ سي ميرپور ساڪرو (C-EmONC)", ur: "آر ایچ سی میرپور ساکرو (C-EmONC)" },
  };
}

function guidanceEpiDue(): Guidance {
  return {
    severity: "routine",
    title: { sd: "ٽيڪن جو وقت آيو", ur: "ٹیکوں کا وقت آ گیا" },
    headline: { sd: "خسري جو پهريون ٽيڪو BHU جھوڪ شريف ۾ لڳرايو", ur: "خسرہ کا پہلا ٹیکہ بی ایچ یو جھوک شریف میں لگوائیں" },
    actions: [
      { text: { sd: "ايندڙ ٽيڪي واري ڏينهن ڪارڊ ساڻ کڻي اچو", ur: "اگلے ٹیکے والے دن کارڈ ساتھ لے کر آئیں" }, urgent: false },
      { text: { sd: "ڪارڊ سانڀي رکو، ضائع نه ڪريو", ur: "کارڈ سنبھال کر رکھیں، ضائع نہ کریں" }, urgent: false },
    ],
    evidence: [
      { label: { sd: "ڪارڊ تي لڳل ٽيڪا", ur: "کارڈ پر لگے ٹیکے" }, value: "پينٽا 3" },
      { label: { sd: "عمر", ur: "عمر" }, value: "9 مهينا" },
      { label: { sd: "رهيل ٽيڪو", ur: "باقی ٹیکہ" }, value: "خسرو 1", decisive: true },
    ],
    rule: { sd: "EPI قومي ٽيڪن جو شيڊول", ur: "EPI قومی ٹیکوں کا شیڈول" },
    followUpDays: 14,
  };
}

function guidanceAncDanger(): Guidance {
  return {
    severity: "emergency",
    title: { sd: "ويم جي خطري جون نشانيون", ur: "حمل کی خطرے کی نشانیاں" },
    headline: { sd: "هڪدم RHC ميرپور ساڪرو موڪليو", ur: "فوراً آر ایچ سی میرپور ساکرو بھیجیں" },
    actions: [
      { text: { sd: "گاڏي جو بندوبست ڪري هاڻي ئي روانو ڪريو", ur: "گاڑی کا بندوبست کر کے ابھی روانہ کریں" }, urgent: true },
      { text: { sd: "گهر ۾ انتظار نه ڪريو، رات جو به نه", ur: "گھر میں انتظار نہ کریں، رات کو بھی نہیں" }, urgent: true },
      { text: { sd: "ساڻ ڪو ڀاتي ضرور وڃي", ur: "ساتھ کوئی گھر والا ضرور جائے" }, urgent: false },
    ],
    evidence: [
      { label: { sd: "مٿي ۾ سخت سُور", ur: "شدید سر درد" }, value: "ها", decisive: true },
      { label: { sd: "پيرن ۾ سُوڄ", ur: "پیروں میں سوجن" }, value: "ها", decisive: true },
      { label: { sd: "اکين اڳيان ڌنڌ", ur: "آنکھوں کے سامنے دھندلا پن" }, value: "ها", decisive: true },
      { label: { sd: "رت وهڻ", ur: "خون بہنا" }, value: "نه" },
    ],
    rule: { sd: "ويم جي سنڀال ـ خطري جون نشانيون", ur: "حمل کی نگہداشت ـ خطرے کی نشانیاں" },
    followUpDays: 1,
    referTo: { sd: "آر ايڇ سي ميرپور ساڪرو (C-EmONC)", ur: "آر ایچ سی میرپور ساکرو (C-EmONC)" },
  };
}

/* ------------------------------------------------------------------ */
/* Seed placeholder photos                                             */
/* ------------------------------------------------------------------ */

/**
 * The seeded visits reference evidence photos. Rather than ship binary assets,
 * draw a plain placeholder card so `getPhotoUrl()` resolves to something
 * visible. Entirely best-effort: no canvas, no photo, no problem.
 */
async function placeholderPhoto(tint: string): Promise<Blob | null> {
  try {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 360;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    for (let x = 24; x < canvas.width; x += 48) ctx.fillRect(x, 150, 6, 60);
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(0, canvas.height - 56, canvas.width, 56);
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.7);
    });
  } catch {
    return null;
  }
}

const SEED_PHOTOS: Array<{ id: string; visitId: string; tint: string }> = [
  { id: "seed-photo-0417-muac", visitId: "seed-visit-0417-muac", tint: "#8a2f2a" },
  { id: "seed-photo-0408-epi", visitId: "seed-visit-0408-epi", tint: "#2f4f6a" },
  { id: "seed-photo-0426-muac", visitId: "seed-visit-0426-muac-deferred", tint: "#6a5a2f" },
];

/* ------------------------------------------------------------------ */
/* Seeding                                                             */
/* ------------------------------------------------------------------ */

export interface SeedResult {
  seeded: boolean;
  visits: number;
  pending: number;
  reason?: "already-seeded" | "store-not-empty" | "failed";
}

/**
 * Put the demo register in place, once.
 *
 * Skipped when the store has already been seeded or already holds real work —
 * we must never write over a worker's day. Completely non-fatal: if anything
 * throws, the app simply opens with whatever is there.
 */
export async function seedIfEmpty(store?: BinaNetStore): Promise<SeedResult> {
  const s = store ?? getStore();

  try {
    await s.init();
  } catch {
    return { seeded: false, visits: 0, pending: 0, reason: "failed" };
  }

  try {
    if ((await s.getMeta(META_SEEDED)) === true) {
      const state = await s.syncState();
      return { seeded: false, visits: 0, pending: state.pending, reason: "already-seeded" };
    }

    const existing = await s.listVisits(1);
    if (existing.length > 0) {
      await s.setMeta(META_SEEDED, true);
      const state = await s.syncState();
      return { seeded: false, visits: 0, pending: state.pending, reason: "store-not-empty" };
    }
  } catch {
    // Could not read: fall through and try to seed. Writes are idempotent.
  }

  await setFieldProfile(SEED_PROFILE, s);

  let written = 0;
  for (const visit of buildVisits()) {
    try {
      await s.putVisit(visit);
      written++;
    } catch (err) {
      // A seed record that already exists in a different shape (e.g. a seed
      // from a previous day) is not worth a crash — skip it.
      if (!(err instanceof AppendOnlyError) && typeof console !== "undefined") {
        console.warn("[binanet/seed] could not write seed visit", visit.id, err);
      }
    }
  }

  for (const spec of SEED_PHOTOS) {
    try {
      const blob = await placeholderPhoto(spec.tint);
      if (!blob) continue;
      await s.putPhoto({ id: spec.id, blob, visitId: spec.visitId, at: new Date().toISOString() });
    } catch {
      // Photos are illustrative; the numbers are what matter.
    }
  }

  await s.setMeta(META_SEEDED, true);

  let pending = 0;
  try {
    pending = (await s.syncState()).pending;
  } catch {
    pending = 0;
  }

  return { seeded: written > 0, visits: written, pending };
}

/**
 * One call for app start-up: open the store, make sure the demo register and
 * the worker profile exist, and report the state the UI should paint.
 */
export async function prepareStore(): Promise<{
  store: BinaNetStore;
  profile: FieldProfile | null;
  seed: SeedResult;
}> {
  const store = getStore();
  await store.init();
  const seed = await seedIfEmpty(store);
  let profile = await getFieldProfile(store);
  if (!profile) {
    await setFieldProfile(SEED_PROFILE, store);
    profile = SEED_PROFILE;
  }
  return { store, profile, seed };
}
