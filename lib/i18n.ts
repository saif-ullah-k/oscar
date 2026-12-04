/**
 * OSCAR — all UI copy.
 *
 * There is NO ENGLISH UI in this application. Not in labels, buttons,
 * headings, empty states or errors. The two languages are:
 *
 *   sd — Sindhi, PRIMARY. Sindh province deployment, so Sindhi is the
 *        default. Written in Sindhi Arabic orthography, which has letters
 *        Urdu does not: ٻ ٺ ٽ ٿ ڀ ڄ ڃ ڇ ڊ ڌ ڍ ڏ ڙ ڳ ڱ ڻ ڦ ڪ. Sindhi
 *        uses ڪ for /k/ (not ک), ۾ for "in", ۽ for "and", and آهي / ناهي
 *        for is / is-not. Set in Naskh, never Nastaliq.
 *   ur — Urdu, secondary. Nastaliq script.
 *
 * Every string is SHORT, because every string is read aloud by TTS.
 * Code comments are English; copy never is.
 *
 * The only Latin characters that appear on screen are numerals and the
 * facility acronyms BHU / RHC / DHQ / C-EmONC, which are the signage an
 * LHW actually reads on the building and says out loud.
 */

import type { CaseKind, Lang, Severity, ReadingSource } from "./types";

export type Dict = Record<Lang, string>;

/** Sindhi is primary. Anything that needs a starting language uses this. */
export const DEFAULT_LANG: Lang = "sd";

/** Toggle order — Sindhi first. */
export const LANG_ORDER: Lang[] = ["sd", "ur"];

/** BCP-47 tags for the speech engines. */
export const LANG_TAG: Record<Lang, string> = { sd: "sd-PK", ur: "ur-PK" };

/* ------------------------------------------------------------------ */
/* Strings                                                             */
/* ------------------------------------------------------------------ */

const strings = {
  /* --- identity / chrome ----------------------------------------- */
  // The product name is an acronym, so it stays in Latin script in both
  // languages — exactly as BHU, EPI, RHC and OTP already do throughout this
  // UI. The expansion is shown under it on the home screen.
  appName: { sd: "OSCAR", ur: "OSCAR" },
  appFullForm: {
    sd: "Offline Screening & Case Assessment Register",
    ur: "Offline Screening & Case Assessment Register",
  },
  appArea: { sd: "يو سي جھوڪ شريف، ضلعو ٺٽو", ur: "یو سی جھوک شریف، ضلع ٹھٹھہ" },
  appRegion: { sd: "آر او-1 حيدرآباد", ur: "آر او-1 حیدرآباد" },
  langLabel: { sd: "ٻولي", ur: "زبان" },
  langSindhi: { sd: "سنڌي", ur: "سندھی" },
  langUrdu: { sd: "اردو", ur: "اردو" },

  /* --- connectivity, in plain words ------------------------------- */
  offlineTitle: { sd: "سگنل ناهي — ڪم فون ۾ محفوظ آهي", ur: "سگنل نہیں — کام فون میں محفوظ ہے" },
  onlineTitle: { sd: "سگنل آهي — ڪم موڪليو پيو وڃي", ur: "سگنل ہے — کام بھیجا جا رہا ہے" },
  pendingNone: { sd: "سڀ ڪم موڪليو ويو", ur: "سارا کام بھیج دیا گیا" },
  pendingSome: { sd: "{n} دورا فون ۾ رکيا آهن", ur: "{n} دورے فون میں رکھے ہیں" },
  lastSentLabel: { sd: "آخري ڀيرو موڪليو", ur: "آخری بار بھیجا" },
  lastSentNever: { sd: "اڃا ڪجھ به نه موڪليو", ur: "ابھی کچھ نہیں بھیجا" },
  sendNow: { sd: "هاڻي موڪليو", ur: "ابھی بھیجیں" },
  sending: { sd: "موڪلي رهيو آهيان", ur: "بھیج رہا ہوں" },
  timeNow: { sd: "هاڻي", ur: "ابھی" },
  timeShortWhile: { sd: "ڪجھ دير اڳ", ur: "کچھ دیر پہلے" },
  timeToday: { sd: "اڄ", ur: "آج" },
  timeYesterday: { sd: "ڪالهه", ur: "کل" },
  timeDaysAgo: { sd: "{n} ڏينهن اڳ", ur: "{n} دن پہلے" },

  /* --- home ------------------------------------------------------- */
  todayVisits: { sd: "اڄ جا دورا", ur: "آج کے دورے" },
  noVisits: { sd: "اڄ ڪو دورو ناهي", ur: "آج کوئی دورہ نہیں" },
  newVisit: { sd: "نئون دورو", ur: "نیا دورہ" },
  pickCase: { sd: "ڪهڙو معاملو آهي؟", ur: "کون سا معاملہ ہے؟" },
  household: { sd: "گهر", ur: "گھر" },
  monthsOld: { sd: "{n} مهينا", ur: "{n} مہینے" },
  weeksPregnant: { sd: "حمل {n} هفتا", ur: "حمل {n} ہفتے" },

  /* --- status chips ----------------------------------------------- */
  statusDraft: { sd: "اڌورو", ur: "ادھورا" },
  statusComplete: { sd: "مڪمل", ur: "مکمل" },
  statusDeferred: { sd: "ماپ پوءِ", ur: "پیمائش بعد میں" },
  statusSynced: { sd: "موڪليو ويو", ur: "بھیج دیا" },

  /* --- cases ------------------------------------------------------ */
  caseMalnutrition: { sd: "غذائي کوٽ", ur: "غذائی کمی" },
  caseMalnutritionSub: { sd: "ٽيپ سان ٻانهن جي ماپ", ur: "ٹیپ سے بازو کی پیمائش" },
  casePneumonia: { sd: "نمونيا", ur: "نمونیا" },
  casePneumoniaSub: { sd: "هڪ منٽ ۾ ساهه ڳڻيو", ur: "ایک منٹ میں سانس گنیں" },
  casePregnancy: { sd: "حامله", ur: "حاملہ" },
  casePregnancySub: { sd: "خطري جون نشانيون", ur: "خطرے کی نشانیاں" },
  caseNewborn: { sd: "نئون ڄاول", ur: "نوزائیدہ" },
  caseNewbornSub: { sd: "وزن ۽ کارائڻ", ur: "وزن اور دودھ پینا" },
  caseImmunisation: { sd: "حفاظتي ٽِڪا", ur: "حفاظتی ٹیکے" },
  caseImmunisationSub: { sd: "ٽِڪن جو ڪارڊ", ur: "ٹیکوں کا کارڈ" },

  /* --- voice bar -------------------------------------------------- */
  micIdle: { sd: "ڳالهائڻ لاءِ دٻايو", ur: "بولنے کے لیے دبائیں" },
  micListening: { sd: "ٻڌي رهيو آهيان", ur: "سن رہا ہوں" },
  micSpeaking: { sd: "ڳالهائي رهيو آهيان", ur: "بول رہا ہوں" },
  micStop: { sd: "بس ڪريو", ur: "رک جائیں" },
  repeatPrompt: { sd: "ٻيهر ٻڌو", ur: "دوبارہ سنیں" },
  tapInstead: { sd: "دٻائي جواب ڏيو", ur: "دبا کر جواب دیں" },
  notUnderstood: { sd: "سمجھ ۾ نه آيو", ur: "سمجھ نہیں آیا" },
  saySomething: { sd: "ڪجھ به نه ٻڌو", ur: "کچھ بھی نہیں سنا" },
  voiceUnavailable: { sd: "آواز ڪم نٿو ڪري — دٻائي ڪريو", ur: "آواز کام نہیں کر رہی — دبا کر کریں" },

  /* --- generic controls ------------------------------------------- */
  back: { sd: "واپس", ur: "واپس" },
  next: { sd: "اڳتي", ur: "آگے" },
  yes: { sd: "ها", ur: "ہاں" },
  no: { sd: "نه", ur: "نہیں" },
  dontKnow: { sd: "خبر ناهي", ur: "معلوم نہیں" },
  skip: { sd: "ڇڏي ڏيو", ur: "چھوڑ دیں" },
  cancelVisit: { sd: "دورو رد ڪريو", ur: "دورہ منسوخ کریں" },
  goHome: { sd: "شروع تي وڃو", ur: "شروع پر جائیں" },
  loading: { sd: "ترسو…", ur: "انتظار…" },
  errorTitle: { sd: "خرابي", ur: "خرابی" },
  tryAgain: { sd: "ٻيهر ڪوشش ڪريو", ur: "دوبارہ کوشش کریں" },
  unknownCase: { sd: "هي معاملو موجود ناهي", ur: "یہ معاملہ موجود نہیں" },

  /* --- intake (she speaks freely) --------------------------------- */
  intakeTitle: { sd: "ڇا ٿيو آهي؟", ur: "کیا ہوا ہے؟" },
  intakePromptChild: { sd: "ٻار جي باري ۾ ٻڌايو", ur: "بچے کے بارے میں بتائیں" },
  intakePromptMother: { sd: "ماءُ جي باري ۾ ٻڌايو", ur: "ماں کے بارے میں بتائیں" },
  intakeHeard: { sd: "مون ٻڌو", ur: "میں نے سنا" },
  intakeKeep: { sd: "ٺيڪ آهي، اڳتي", ur: "ٹھیک ہے، آگے" },
  intakeNothing: { sd: "ڪجھ نه چوڻو، اڳتي", ur: "کچھ نہیں کہنا، آگے" },

  /* --- patient facts --------------------------------------------- */
  askAgeMonths: { sd: "ٻار ڪيترن مهينن جو آهي؟", ur: "بچہ کتنے مہینے کا ہے؟" },
  askGestationWeeks: { sd: "حمل ڪيترا هفتا آهي؟", ur: "حمل کتنے ہفتے کا ہے؟" },
  unitMonths: { sd: "مهينا", ur: "مہینے" },
  unitWeeks: { sd: "هفتا", ur: "ہفتے" },
  unitCm: { sd: "سينٽي ميٽر", ur: "سینٹی میٹر" },
  unitKg: { sd: "ڪلو", ur: "کلو" },
  unitPerMin: { sd: "في منٽ", ur: "فی منٹ" },

  /* --- questions -------------------------------------------------- */
  questionLabel: { sd: "سوال", ur: "سوال" },
  dangerSign: { sd: "خطري جي نشاني", ur: "خطرے کی نشانی" },

  /* --- numbers ---------------------------------------------------- */
  sayNumber: { sd: "عدد چئو", ur: "عدد بولیں" },
  typeNumber: { sd: "عدد دٻائي لکو", ur: "عدد دبا کر لکھیں" },
  heardNumber: { sd: "مون ٻڌو", ur: "میں نے سنا" },
  isThisRight: { sd: "ڇا هي صحيح آهي؟", ur: "کیا یہ درست ہے؟" },
  numberYes: { sd: "ها، صحيح آهي", ur: "ہاں، درست ہے" },
  numberNo: { sd: "نه، ٻيهر", ur: "نہیں، دوبارہ" },
  numberClear: { sd: "ميساريو", ur: "مٹائیں" },
  numberNone: { sd: "ڪو عدد نه ٻڌو", ur: "کوئی عدد نہیں سنا" },
  numberOutOfRange: { sd: "هي عدد ٺيڪ نه آهي", ur: "یہ عدد ٹھیک نہیں" },

  /* --- MUAC tape -------------------------------------------------- */
  tapeTitle: { sd: "ٻانهن جي ماپ", ur: "بازو کی پیمائش" },
  tapeHelp: { sd: "ٽيپ کي خاني ۾ رکو", ur: "ٹیپ کو خانے میں رکھیں" },
  tapeCapture: { sd: "تصوير ڪڍو", ur: "تصویر لیں" },
  tapeRetake: { sd: "ٻيهر ڪڍو", ur: "پھر سے" },
  tapeReading: { sd: "ماپ پڙهي رهيو آهيان", ur: "پیمائش پڑھ رہا ہوں" },
  tapeNotClear: { sd: "صاف نظر نٿو اچي", ur: "صاف نظر نہیں آتا" },
  tapeSayInstead: { sd: "عدد پاڻ چئو", ur: "عدد خود بولیں" },
  tapeSaved: { sd: "تصوير فون ۾ محفوظ ٿي", ur: "تصویر فون میں محفوظ ہوگئی" },
  tapeDeferredTitle: { sd: "ماپ پوءِ پڪي ٿيندي", ur: "پیمائش بعد میں پکی ہوگی" },
  tapeDeferredBody: {
    sd: "تصوير موڪلي ويندي. اندازو نه لڳايو ويو.",
    ur: "تصویر بھیجی جائے گی۔ اندازہ نہیں لگایا گیا۔",
  },
  cameraDenied: { sd: "ڪئميرا نه کلي", ur: "کیمرہ نہیں کھلا" },
  cameraFallback: { sd: "عدد ٻولي يا دٻائي ڏيو", ur: "عدد بول کر یا دبا کر دیں" },
  tapeLowConfidence: { sd: "پڪ ناهي — پاڻ ڏسو", ur: "یقین نہیں — خود دیکھیں" },

  /* --- breath counter (the phone is the instrument) --------------- */
  breathTitle: { sd: "ساهه ڳڻيو", ur: "سانس گنیں" },
  breathHelp: { sd: "ٻار جو سينو ڏسو. هر ساهه تي دٻايو.", ur: "بچے کا سینہ دیکھیں۔ ہر سانس پر دبائیں۔" },
  breathReady: { sd: "تيار آهيو؟", ur: "تیار ہیں؟" },
  breathStart: { sd: "شروع ڪريو", ur: "شروع کریں" },
  breathGo: { sd: "شروع", ur: "شروع" },
  breathTapHere: { sd: "هر ساهه تي هتي دٻايو", ur: "ہر سانس پر یہاں دبائیں" },
  breathSecondsLeft: { sd: "سيڪنڊ باقي", ur: "سیکنڈ باقی" },
  breathDone: { sd: "هڪ منٽ پورو ٿيو", ur: "ایک منٹ پورا ہوگیا" },
  breathResult: { sd: "ساهه في منٽ", ur: "سانس فی منٹ" },
  breathAgain: { sd: "ٻيهر ڳڻيو", ur: "دوبارہ گنیں" },
  breathAccept: { sd: "هي ئي ٺيڪ آهي", ur: "یہی ٹھیک ہے" },
  breathTooFew: { sd: "ڳڻپ تمام ٿوري — ٻيهر ڳڻيو", ur: "گنتی بہت کم — دوبارہ گنیں" },
  breathCounted: { sd: "ڳڻيا", ur: "گنے" },

  /* --- guidance --------------------------------------------------- */
  guidanceTitle: { sd: "فيصلو", ur: "فیصلہ" },
  actionsTitle: { sd: "هاڻي ڇا ڪجي", ur: "اب کیا کریں" },
  urgentTag: { sd: "تڪڙو", ur: "فوری" },
  speakAll: { sd: "سڀ ٻڌو", ur: "سب سنیں" },
  speakToMother: { sd: "ماءُ کي ٻڌايو", ur: "ماں کو سنائیں" },
  referToTitle: { sd: "ڪاڏي موڪليو", ur: "کہاں بھیجیں" },
  followUpTitle: { sd: "ٻيهر ڪڏهن ڏسو", ur: "دوبارہ کب دیکھیں" },
  followUpInDays: { sd: "{n} ڏينهن ۾ ٻيهر ڏسو", ur: "{n} دن میں دوبارہ دیکھیں" },
  noFollowUp: { sd: "ٻيهر ڏسڻ جي ضرورت ناهي", ur: "دوبارہ دیکھنے کی ضرورت نہیں" },
  finishVisit: { sd: "دورو مڪمل ڪريو", ur: "دورہ مکمل کریں" },
  savedOffline: { sd: "فون ۾ محفوظ ٿي ويو", ur: "فون میں محفوظ ہوگیا" },

  /* --- severity --------------------------------------------------- */
  sevEmergency: { sd: "تڪڙي ايمرجنسي", ur: "ہنگامی حالت" },
  sevRefer: { sd: "موڪلڻو پوندو", ur: "بھیجنا ہوگا" },
  sevTreat: { sd: "هتي ئي علاج", ur: "یہیں علاج" },
  sevRoutine: { sd: "ٺيڪ آهي", ur: "ٹھیک ہے" },

  /* --- facility tiers (Health Department, Government of Sindh) ---- */
  tierPrimary: { sd: "بنيادي صحت مرڪز", ur: "بنیادی مرکز صحت" },
  tierPrimaryWhere: { sd: "BHU، ڊسپينسري، ايم سي ايڇ مرڪز", ur: "BHU، ڈسپنسری، ایم سی ایچ مرکز" },
  tierPrimaryUse: { sd: "عام موڪلڻ ۽ غذا جو OTP داخلو", ur: "عام بھیجنا اور غذا کا OTP اندراج" },
  tierSecondary: { sd: "ٻئي درجي جي اسپتال", ur: "دوسرے درجے کا اسپتال" },
  tierSecondaryWhere: { sd: "C-EmONC وارو RHC يا DHQ اسپتال", ur: "C-EmONC والا RHC یا DHQ اسپتال" },
  tierSecondaryUse: { sd: "ماءُ ۽ نئين ڄاول جي ايمرجنسي", ur: "ماں اور نوزائیدہ کی ہنگامی حالت" },
  tierTertiary: { sd: "تعليمي اسپتال", ur: "تعلیمی اسپتال" },
  tierTertiaryWhere: { sd: "ٽئين درجي جي وڏي اسپتال", ur: "تیسرے درجے کا بڑا اسپتال" },
  tierTertiaryUse: { sd: "ان کان به وڌيڪ علاج", ur: "اس سے بھی زیادہ علاج" },
  tierEscalated: { sd: "ايمرجنسي بنيادي مرڪز تي نه موڪليو", ur: "ہنگامی حالت بنیادی مرکز پر نہ بھیجیں" },

  /* --- evidence: the Lady Health Supervisor record ---------------- */
  evidenceTitle: { sd: "ليڊي هيلٿ سپروائيزر لاءِ رڪارڊ", ur: "لیڈی ہیلتھ سپروائزر کے لیے ریکارڈ" },
  evidenceSub: { sd: "رجسٽر جي جاءِ تي — هر عدد، هر حد، هر جواب", ur: "رجسٹر کی جگہ — ہر عدد، ہر حد، ہر جواب" },
  evidenceOpen: { sd: "رڪارڊ کوليو", ur: "ریکارڈ کھولیں" },
  evidenceClose: { sd: "رڪارڊ بند ڪريو", ur: "ریکارڈ بند کریں" },
  evMeasured: { sd: "ورتل ماپون", ur: "لی گئی پیمائشیں" },
  evCompare: { sd: "ماپ ۽ حد جي ڀيٽ", ur: "پیمائش اور حد کا موازنہ" },
  evDecisive: { sd: "فيصلو هن تي ٿيو", ur: "فیصلہ اسی پر ہوا" },
  evAnswers: { sd: "ڏنل جواب", ur: "دیے گئے جواب" },
  evRule: { sd: "ڪهڙي اصول تي", ur: "کس اصول پر" },
  evPhotoTitle: { sd: "تصويري ثبوت", ur: "تصویری ثبوت" },
  evPhotoSaved: { sd: "تصوير فون ۾ محفوظ آهي", ur: "تصویر فون میں محفوظ ہے" },
  evPhotoNone: { sd: "هن دوري ۾ ڪا تصوير ناهي", ur: "اس دورے میں کوئی تصویر نہیں" },
  evVisitId: { sd: "دوري جو نمبر", ur: "دورے کا نمبر" },
  evLhw: { sd: "ليڊي هيلٿ ورڪر", ur: "لیڈی ہیلتھ ورکر" },
  evLhs: { sd: "ليڊي هيلٿ سپروائيزر", ur: "لیڈی ہیلتھ سپروائزر" },
  evStarted: { sd: "شروع ٿيو", ur: "شروع ہوا" },
  evCompleted: { sd: "پورو ٿيو", ur: "پورا ہوا" },
  evHow: { sd: "ڪيئن ورتو", ur: "کیسے لی" },
  evConfidence: { sd: "ڀروسو", ur: "بھروسہ" },
  evDeferred: { sd: "ماپ پوءِ پڪي ٿيندي", ur: "پیمائش بعد میں پکی ہوگی" },
  evVerifyNote: {
    sd: "سپروائيزر هي سڀ ڏسي فيصلو پاڻ پرکي سگهي ٿي",
    ur: "سپروائزر یہ سب دیکھ کر فیصلہ خود جانچ سکتی ہیں",
  },
  evTranscript: { sd: "جيڪو ٻڌو ويو", ur: "جو سنا گیا" },
  srcOcr: { sd: "ڪئميرا سان", ur: "کیمرہ سے" },
  srcCount: { sd: "فون جي ڳڻپ سان", ur: "فون کی گنتی سے" },
  srcVoice: { sd: "ٻولي ڏني", ur: "بول کر دی" },
  srcManual: { sd: "دٻائي ڏني", ur: "دبا کر دی" },
  viaVoice: { sd: "ٻولي", ur: "بول کر" },
  viaTap: { sd: "دٻائي", ur: "دبا کر" },
} satisfies Record<string, Dict>;

export type StringKey = keyof typeof strings;
export const t = strings;

/** Look a key up in the active language. */
export function s(key: StringKey, lang: Lang): string {
  return strings[key][lang];
}

/** Look a key up and substitute {n}. Numerals stay Latin — they are the
 *  most legible form on a cheap LCD and TTS reads them correctly. */
export function sn(key: StringKey, lang: Lang, n: number | string): string {
  return strings[key][lang].replace("{n}", String(n));
}

/** Read any Record<Lang,string> coming from lib/protocol. */
export function d(dict: Dict | undefined | null, lang: Lang): string {
  return dict ? dict[lang] : "";
}

/* ------------------------------------------------------------------ */
/* Case metadata                                                       */
/* ------------------------------------------------------------------ */

export const CASE_ORDER: CaseKind[] = [
  "malnutrition",
  "pneumonia",
  "pregnancy",
  "newborn",
  "immunisation",
];

export const CASE_LABEL: Record<CaseKind, Dict> = {
  malnutrition: strings.caseMalnutrition,
  pneumonia: strings.casePneumonia,
  pregnancy: strings.casePregnancy,
  newborn: strings.caseNewborn,
  immunisation: strings.caseImmunisation,
};

export const CASE_SUB: Record<CaseKind, Dict> = {
  malnutrition: strings.caseMalnutritionSub,
  pneumonia: strings.casePneumoniaSub,
  pregnancy: strings.casePregnancySub,
  newborn: strings.caseNewbornSub,
  immunisation: strings.caseImmunisationSub,
};

/** Icon and colour carry the meaning for a worker who cannot read the
 *  label. One glyph per case, deliberately unlike each other. */
export const CASE_ICON: Record<CaseKind, string> = {
  malnutrition: "📏",
  pneumonia: "🫁",
  pregnancy: "🤰",
  newborn: "👶",
  immunisation: "💉",
};

export const CASE_COLOR: Record<CaseKind, { bg: string; fg: string }> = {
  malnutrition: { bg: "#ffe6c9", fg: "#8f4300" },
  pneumonia: { bg: "#d7e3fb", fg: "#0a46a8" },
  pregnancy: { bg: "#e9ddfa", fg: "#5a1f96" },
  newborn: { bg: "#d8ece7", fg: "#0a5c4d" },
  immunisation: { bg: "#ffdedd", fg: "#a3000f" },
};

export function isCaseKind(v: string): v is CaseKind {
  return (CASE_ORDER as string[]).includes(v);
}

/** Pregnancy is about the mother; everything else is about the child. */
export function isChildCase(kind: CaseKind): boolean {
  return kind !== "pregnancy";
}

/* ------------------------------------------------------------------ */
/* Severity metadata                                                   */
/* ------------------------------------------------------------------ */

export const SEVERITY_LABEL: Record<Severity, Dict> = {
  emergency: strings.sevEmergency,
  refer: strings.sevRefer,
  treat: strings.sevTreat,
  routine: strings.sevRoutine,
};

export const SEVERITY_ICON: Record<Severity, string> = {
  emergency: "🚨",
  refer: "➡️",
  treat: "💊",
  routine: "✅",
};

export const SEVERITY_COLOR: Record<Severity, { bg: string; fg: string; wash: string }> = {
  emergency: { bg: "#a3000f", fg: "#ffffff", wash: "#ffdedd" },
  refer: { bg: "#8f4300", fg: "#ffffff", wash: "#ffe6c9" },
  treat: { bg: "#0a5c4d", fg: "#ffffff", wash: "#d8ece7" },
  routine: { bg: "#1a5a1d", fg: "#ffffff", wash: "#d9edd9" },
};

/* ------------------------------------------------------------------ */
/* Facility tiers — Health Department, Government of Sindh             */
/*                                                                     */
/* Sending an emergency to a facility that cannot treat it is the exact */
/* failure this app exists to prevent, so the tier is computed, shown   */
/* as its own banner, and escalated when the severity demands it.       */
/* ------------------------------------------------------------------ */

export type FacilityTier = "primary" | "secondary" | "tertiary";

export const TIER_RANK: Record<FacilityTier, number> = {
  primary: 1,
  secondary: 2,
  tertiary: 3,
};

export const TIER_META: Record<
  FacilityTier,
  { name: Dict; where: Dict; use: Dict; icon: string; bg: string; fg: string; wash: string }
> = {
  primary: {
    name: strings.tierPrimary,
    where: strings.tierPrimaryWhere,
    use: strings.tierPrimaryUse,
    icon: "🏠",
    bg: "#1a5a1d",
    fg: "#ffffff",
    wash: "#d9edd9",
  },
  secondary: {
    name: strings.tierSecondary,
    where: strings.tierSecondaryWhere,
    use: strings.tierSecondaryUse,
    icon: "🏥",
    bg: "#8f4300",
    fg: "#ffffff",
    wash: "#ffe6c9",
  },
  tertiary: {
    name: strings.tierTertiary,
    where: strings.tierTertiaryWhere,
    use: strings.tierTertiaryUse,
    icon: "🏨",
    bg: "#a3000f",
    fg: "#ffffff",
    wash: "#ffdedd",
  },
};

/** Acronyms and local names, matched against whatever lib/protocol put
 *  in Guidance.referTo. Order matters: most specific first. */
const TIER_PATTERNS: Array<{ tier: FacilityTier; re: RegExp }> = [
  { tier: "tertiary", re: /tertiary|teaching|تعليمي|تعلیمی|ٽئين درج|تیسرے درج/i },
  {
    tier: "secondary",
    re: /c-?emonc|emonc|\bRHC\b|\bDHQ\b|\bTHQ\b|ڳوٺاڻو صحت|دیہی مرکز|ڊي ايڇ|ڈی ایچ|ٻئي درج|دوسرے درج/i,
  },
  {
    tier: "primary",
    re: /\bBHU\b|\bOTP\b|\bMCH\b|dispensar|بنيادي صحت|بنیادی مرکز|ڊسپينسري|ڈسپنسری|ايم سي ايڇ|ایم سی ایچ/i,
  },
];

/** The lowest tier that may receive a case of this severity. An
 *  emergency is never shown as going to a plain BHU. */
const MIN_TIER_FOR: Record<Severity, FacilityTier> = {
  emergency: "secondary",
  refer: "primary",
  treat: "primary",
  routine: "primary",
};

export interface ResolvedDestination {
  tier: FacilityTier;
  /** True when severity forced the tier above what referTo named. */
  escalated: boolean;
  /** The protocol wording, kept verbatim for the supervisor record. */
  named: Dict | null;
}

export function resolveDestination(
  referTo: Dict | undefined | null,
  severity: Severity,
): ResolvedDestination {
  let found: FacilityTier | null = null;
  if (referTo) {
    const hay = `${referTo.sd} ${referTo.ur}`;
    for (const p of TIER_PATTERNS) {
      if (p.re.test(hay)) {
        found = p.tier;
        break;
      }
    }
  }
  const floor = MIN_TIER_FOR[severity];
  const base = found ?? floor;
  const tier = TIER_RANK[base] >= TIER_RANK[floor] ? base : floor;
  return { tier, escalated: tier !== base, named: referTo ?? null };
}

/* ------------------------------------------------------------------ */
/* Reading sources, for the supervisor record                          */
/* ------------------------------------------------------------------ */

export const SOURCE_LABEL: Record<ReadingSource, Dict> = {
  ocr: strings.srcOcr,
  count: strings.srcCount,
  voice: strings.srcVoice,
  manual: strings.srcManual,
};

export const SOURCE_ICON: Record<ReadingSource, string> = {
  ocr: "📷",
  count: "⏱",
  voice: "🗣",
  manual: "⌨",
};

/** Unit names, spoken aloud, keyed by the Reading.unit strings in
 *  lib/types.ts. Unknown units fall through to the raw string. */
export const UNIT_LABEL: Record<string, Dict> = {
  cm: strings.unitCm,
  kg: strings.unitKg,
  per_min: strings.unitPerMin,
  months: strings.unitMonths,
  weeks: strings.unitWeeks,
};

export function unitLabel(unit: string, lang: Lang): string {
  return UNIT_LABEL[unit] ? UNIT_LABEL[unit][lang] : unit;
}

/* ------------------------------------------------------------------ */
/* Plain-words time. No clock arithmetic on screen.                    */
/* ------------------------------------------------------------------ */

export function relativeWords(iso: string | null, lang: Lang, now = Date.now()): string {
  if (!iso) return s("lastSentNever", lang);
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return s("lastSentNever", lang);
  const mins = Math.floor((now - then) / 60000);
  if (mins < 2) return s("timeNow", lang);
  if (mins < 90) return s("timeShortWhile", lang);
  const days = Math.floor(mins / 1440);
  if (days <= 0) return s("timeToday", lang);
  if (days === 1) return s("timeYesterday", lang);
  return sn("timeDaysAgo", lang, days);
}

/** Clock time for the supervisor record only — the LHW never has to
 *  read it. Latin digits, 24-hour, no locale guessing. */
export function clockWords(iso: string | undefined): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(dt.getDate())}/${p(dt.getMonth() + 1)} ${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

/* ------------------------------------------------------------------ */
/* Number rendering                                                    */
/*                                                                     */
/* Parsing speech into numbers, matching options and rendering a number */
/* as words for TTS all live in lib/voice (match.ts / numbers.ts) and   */
/* are NOT duplicated here. This file only formats for the screen.      */
/* ------------------------------------------------------------------ */

/** Render a number for the screen: Latin digits, no trailing ".0". */
export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}
