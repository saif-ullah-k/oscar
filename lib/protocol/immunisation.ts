/**
 * Immunisation — the EPI card, read by camera or by voice, checked against
 * the Sindh EPI schedule.
 *
 * Rule: EPI (Expanded Programme on Immunisation), Sindh.
 *
 * Determinism note: classify() never reads a clock. The child's age arrives
 * as a reading ("age_days", computed by the UI from the date of birth on the
 * card), so the same card plus the same age always gives the same guidance.
 * The calendar helpers below take the date of birth — and, where needed, the
 * date to compare against — as ARGUMENTS, so they are pure too.
 */

import type { Action, EvidenceLine, Guidance, Lang, ProtocolFlow, ProtocolInput, Question } from "../types";
import {
  EPI_CATCH_UP_FOLLOW_UP_DAYS,
  EPI_DAYS_PER_MONTH,
  EPI_DAYS_PER_WEEK,
  EPI_OVERDUE_GRACE_DAYS,
  EPI_SCHEDULE,
  EPI_URGENT_OVERDUE_DAYS,
  REFER_BHU_EPI,
  RULES,
  fmt,
  getNumber,
  isAnswered,
  isNo,
  isUnknown,
  yesNoUnknownQuestion,
} from "./thresholds";
import type { EpiVisit } from "./thresholds";

export const AGE_DAYS_KEY = "age_days";

/** Question id for "has this visit's set of vaccines been given?". */
export function givenQuestionId(visit: EpiVisit): string {
  return `${visit.id}_given`;
}

const QUESTIONS: Record<string, Question> = Object.fromEntries(
  EPI_SCHEDULE.map((v) => [givenQuestionId(v), yesNoUnknownQuestion(givenQuestionId(v), v.ask)]),
);

/* ---------- labels ---------- */

const L_AGE_DAYS: Record<Lang, string> = {
  sd: "ٻار جي عمر (ڏينهن)",
  ur: "بچے کی عمر (دن)",
};
const L_DELAY: Record<Lang, string> = {
  sd: "دير (ڏينهن)",
  ur: "تاخیر (دن)",
};
const L_DAYS_LEFT: Record<Lang, string> = {
  sd: "باقي ڏينهن",
  ur: "باقی دن",
};
const L_CARD: Record<Lang, string> = {
  sd: "ڪارڊ تي لڳل / مقرر ٿيل",
  ur: "کارڈ پر لگے / مقرر شدہ",
};

function dueLabel(visit: EpiVisit): Record<Lang, string> {
  return {
    sd: `${visit.label.sd} — مقرر عمر (ڏينهن)`,
    ur: `${visit.label.ur} — مقررہ عمر (دن)`,
  };
}

/* ---------- pure calendar helpers, for the printed card ---------- */

function toUtcDate(iso: string): Date | null {
  // Accepts "YYYY-MM-DD" and full ISO timestamps. Always read in UTC so the
  // result never depends on the device time zone. An unparseable date gives
  // null rather than an exception: this runs on a phone with no network and
  // must never crash a visit in progress.
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Due DATE of every scheduled visit, computed from a date of birth with real
 * calendar arithmetic. Pure: the only input is the date of birth. An
 * unreadable date of birth gives an empty list.
 */
export function epiDueDates(
  dobIso: string,
): Array<{ id: string; antigens: readonly string[]; dueOn: string }> {
  const dob = toUtcDate(dobIso);
  if (dob === null) return [];
  return EPI_SCHEDULE.map((v) => {
    const due = new Date(dob.getTime());
    if (v.dueWeeks !== undefined) {
      due.setUTCDate(due.getUTCDate() + v.dueWeeks * EPI_DAYS_PER_WEEK);
    } else if (v.dueMonths !== undefined) {
      due.setUTCMonth(due.getUTCMonth() + v.dueMonths);
    }
    return { id: v.id, antigens: v.antigens, dueOn: isoDate(due) };
  });
}

/**
 * Whole days between two dates. Pure: both dates are arguments, so there is
 * no hidden clock. NaN when either date cannot be read.
 */
export function ageDaysBetween(dobIso: string, onIso: string): number {
  const dob = toUtcDate(dobIso);
  const on = toUtcDate(onIso);
  if (dob === null || on === null) return Number.NaN;
  return Math.floor((on.getTime() - dob.getTime()) / 86400000);
}

/* ---------- age in days, as the engine sees it ---------- */

/**
 * Prefers the "age_days" reading. Falls back to ageMonths at the EPI
 * register's fixed 30 days per month, which is the same convention the
 * schedule's dueDays literals use.
 */
export function ageDaysOf(input: ProtocolInput): number | null {
  const reading = getNumber(input, AGE_DAYS_KEY);
  if (reading !== null) return Math.floor(reading);
  if (input.ageMonths !== undefined && Number.isFinite(input.ageMonths)) {
    return Math.floor(input.ageMonths * EPI_DAYS_PER_MONTH);
  }
  return null;
}

function dueVisits(ageDays: number): EpiVisit[] {
  return EPI_SCHEDULE.filter((v) => ageDays >= v.dueDays);
}

/** "No" and "don't know" both count as not given: the card is the proof. */
function notGiven(input: ProtocolInput, visit: EpiVisit): boolean {
  const id = givenQuestionId(visit);
  return isNo(input, id) || isUnknown(input, id);
}

/* ---------- adaptive questioning ---------- */

/**
 * Only ask about visits the child has already reached. A six-week-old is
 * never asked about measles, and a visit already recorded is never asked
 * about twice.
 */
function nextQuestions(input: ProtocolInput): Question[] {
  const ageDays = ageDaysOf(input);
  if (ageDays === null) return []; // the date of birth comes first
  return dueVisits(ageDays)
    .filter((v) => !isAnswered(input, givenQuestionId(v)))
    .map((v) => QUESTIONS[givenQuestionId(v)]);
}

/* ---------- classification ---------- */

function classify(input: ProtocolInput): Guidance {
  const rule = RULES.immunisation;
  const ageDays = ageDaysOf(input);

  /* --- No date of birth: nothing can be checked --- */
  if (ageDays === null) {
    return {
      severity: "routine",
      title: { sd: "عمر اڃا ناهي", ur: "عمر ابھی نہیں ہے" },
      headline: {
        sd: "EPI ڪارڊ تان ڄمڻ جي تاريخ ايپ ۾ لکو.",
        ur: "EPI کارڈ سے تاریخ پیدائش ایپ میں لکھیں۔",
      },
      actions: [
        {
          text: {
            sd: "EPI ڪارڊ جي پهرين سِٽ تان ڄمڻ جي تاريخ لکو.",
            ur: "EPI کارڈ کی پہلی سطر سے تاریخ پیدائش لکھیں۔",
          },
          urgent: false,
        },
      ],
      evidence: [{ label: L_AGE_DAYS, value: "—", decisive: true }],
      rule,
      followUpDays: null,
    };
  }

  const due = dueVisits(ageDays);
  const missing = due.filter((v) => notGiven(input, v));
  const unanswered = due.filter((v) => !isAnswered(input, givenQuestionId(v)));
  const givenCount = due.length - missing.length - unanswered.length;

  /* --- Something on the card is missing --- */
  if (missing.length > 0) {
    // Order by the longest delay, so the worst is the decisive line and the
    // first instruction.
    const ranked = [...missing].sort((a, b) => a.dueDays - b.dueDays);
    const worst = ranked[0];
    const worstDelay = ageDays - worst.dueDays;
    const overdue = ranked.filter((v) => ageDays - v.dueDays > EPI_OVERDUE_GRACE_DAYS);

    const actions: Action[] = ranked.map((v) => {
      const delay = ageDays - v.dueDays;
      return {
        text: {
          sd: `${v.label.sd} اڄ ئي BHU تي لڳرايو.`,
          ur: `${v.label.ur} آج ہی BHU پر لگوائیں۔`,
        },
        urgent: v.timeCritical === true || delay >= EPI_URGENT_OVERDUE_DAYS,
      };
    });
    actions.push({
      text: {
        sd: "EPI ڪارڊ تي نئين تاريخ لکرايو.",
        ur: "EPI کارڈ پر نئی تاریخ لکھوائیں۔",
      },
      urgent: false,
    });

    const evidence: EvidenceLine[] = [
      { label: L_AGE_DAYS, value: fmt(ageDays) },
      { label: dueLabel(worst), value: fmt(worst.dueDays) },
      {
        label: L_DELAY,
        value: `${fmt(ageDays)} − ${fmt(worst.dueDays)} = ${fmt(worstDelay)}`,
        decisive: true,
      },
      { label: L_CARD, value: `${givenCount} / ${due.length}` },
    ];

    return {
      severity: "refer",
      title:
        overdue.length > 0
          ? { sd: "ٽِڪا رهجي ويا آهن", ur: "ٹیکے رہ گئے ہیں" }
          : { sd: "اڄ ٽِڪو لڳڻو آهي", ur: "آج ٹیکہ لگنا ہے" },
      headline: {
        sd: "اڄ ئي BHU جي EPI مرڪز وٺي وڃي ٽِڪا لڳرايو.",
        ur: "آج ہی BHU کے EPI مرکز لے جا کر ٹیکے لگوائیں۔",
      },
      actions,
      evidence,
      rule,
      followUpDays: EPI_CATCH_UP_FOLLOW_UP_DAYS,
      referTo: REFER_BHU_EPI,
    };
  }

  /* --- Card not fully read yet --- */
  if (unanswered.length > 0) {
    return {
      severity: "routine",
      title: { sd: "ڪارڊ اڃا پورو پڙهيو ناهي", ur: "کارڈ ابھی پورا پڑھا نہیں" },
      headline: {
        sd: "ڪارڊ تي هر ٽِڪي بابت پڇو.",
        ur: "کارڈ پر ہر ٹیکے کے بارے میں پوچھیں۔",
      },
      actions: [
        {
          text: {
            sd: "ايپ ۾ پڇيل هر ٽِڪي جو جواب ڪارڊ تان ڏسي ڏيو.",
            ur: "ایپ میں پوچھے گئے ہر ٹیکے کا جواب کارڈ سے دیکھ کر دیں۔",
          },
          urgent: false,
        },
      ],
      evidence: [
        { label: L_AGE_DAYS, value: fmt(ageDays) },
        {
          label: L_CARD,
          value: `${givenCount} / ${due.length}`,
          decisive: true,
        },
      ],
      rule,
      followUpDays: null,
    };
  }

  /* --- Everything due has been given --- */
  const next = EPI_SCHEDULE.find((v) => v.dueDays > ageDays);
  if (next === undefined) {
    return {
      severity: "routine",
      title: { sd: "سڀ ٽِڪا مڪمل", ur: "تمام ٹیکے مکمل" },
      headline: {
        sd: "سڀ ٽِڪا مڪمل آهن، ڪارڊ سانڀي رکو.",
        ur: "تمام ٹیکے مکمل ہیں، کارڈ سنبھال کر رکھیں۔",
      },
      actions: [
        {
          text: {
            sd: "EPI ڪارڊ گھر ۾ سانڀي رکڻ لاءِ ماءُ کي چئو.",
            ur: "EPI کارڈ گھر میں سنبھال کر رکھنے کو ماں سے کہیں۔",
          },
          urgent: false,
        },
      ],
      evidence: [
        { label: L_AGE_DAYS, value: fmt(ageDays) },
        { label: L_CARD, value: `${givenCount} / ${due.length}`, decisive: true },
      ],
      rule,
      followUpDays: null,
    };
  }

  const daysLeft = next.dueDays - ageDays;
  return {
    severity: "routine",
    title: { sd: "ٽِڪا وقت تي آهن", ur: "ٹیکے وقت پر ہیں" },
    headline: {
      sd: `اڳيون ٽِڪو ${daysLeft} ڏينهن ۾ لڳندو.`,
      ur: `اگلا ٹیکہ ${daysLeft} دن میں لگے گا۔`,
    },
    actions: [
      {
        text: {
          sd: `ماءُ کي ٻڌايو ته ${next.label.sd} ${daysLeft} ڏينهن ۾ لڳرائڻو آهي.`,
          ur: `ماں کو بتائیں کہ ${next.label.ur} ${daysLeft} دن میں لگوانی ہے۔`,
        },
        urgent: false,
      },
      {
        text: {
          sd: "EPI ڪارڊ گھر ۾ سانڀي رکڻ لاءِ ماءُ کي چئو.",
          ur: "EPI کارڈ گھر میں سنبھال کر رکھنے کو ماں سے کہیں۔",
        },
        urgent: false,
      },
    ],
    evidence: [
      { label: L_AGE_DAYS, value: fmt(ageDays) },
      { label: L_CARD, value: `${givenCount} / ${due.length}` },
      { label: dueLabel(next), value: fmt(next.dueDays) },
      {
        label: L_DAYS_LEFT,
        value: `${fmt(next.dueDays)} − ${fmt(ageDays)} = ${fmt(daysLeft)}`,
        decisive: true,
      },
    ],
    rule,
    followUpDays: daysLeft,
  };
}

export const immunisationFlow: ProtocolFlow = {
  kind: "immunisation",
  intro: {
    sd: "EPI ڪارڊ ڏيکاريو، ڄمڻ جي تاريخ ايپ ۾ لکو.",
    ur: "EPI کارڈ دکھائیں، تاریخ پیدائش ایپ میں لکھیں۔",
  },
  requires: [
    {
      key: AGE_DAYS_KEY,
      unit: "days",
      prompt: {
        sd: "EPI ڪارڊ تان ڄمڻ جي تاريخ ايپ ۾ لکو.",
        ur: "EPI کارڈ سے تاریخ پیدائش ایپ میں لکھیں۔",
      },
    },
  ],
  nextQuestions,
  classify,
};
