/**
 * Boundary tests for the deterministic clinical core.
 *
 *   node --test lib/protocol/__tests__/protocol.test.ts
 *   npx tsc --noEmit
 *
 * Every threshold is tested on BOTH sides of its boundary, because the whole
 * credibility claim of this app is that the same numbers always produce the
 * same instruction.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import type { Answer, Guidance, Lang, ProtocolInput, Reading } from "../../types";

/*
 * Loading the engine under `node --test`.
 *
 * Node 23+ strips TypeScript types natively but deliberately does NOT rewrite
 * import specifiers, so an extensionless "./thresholds" is not resolved to
 * "./thresholds.ts". The project tsconfig.json (not ours to edit) leaves
 * `allowImportingTsExtensions` off, so the engine keeps extensionless imports
 * and this test file installs a resolve hook that retries with ".ts". The
 * narrow local type is because @types/node 20 predates module.registerHooks.
 */
type ResolveNext = (specifier: string, context: unknown) => unknown;
type NodeModuleApi = {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, next: ResolveNext) => unknown;
  }) => void;
};

const nodeModule = (await import("node:module")) as unknown as NodeModuleApi;
if (typeof nodeModule.registerHooks === "function") {
  nodeModule.registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context);
      } catch {
        return next(`${specifier}.ts`, context);
      }
    },
  });
}

const P = (await import("../index" + ".ts")) as typeof import("../index");

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const AT = "2026-12-03T09:00:00.000Z";

function reading(key: string, value: number, unit: string): Reading {
  return { key, value, unit, source: "manual", at: AT };
}

function yes(questionId: string): Answer {
  return { questionId, optionId: "yes", value: true, viaVoice: true, at: AT };
}

function no(questionId: string): Answer {
  return { questionId, optionId: "no", value: false, viaVoice: true, at: AT };
}

function unknown(questionId: string): Answer {
  return { questionId, optionId: "unknown", value: "unknown", viaVoice: true, at: AT };
}

function muacCase(muac: number, answers: Answer[] = []): ProtocolInput {
  return {
    kind: "malnutrition",
    ageMonths: 18,
    readings: [reading("muac_cm", muac, "cm")],
    answers: [no(P.Q_OEDEMA_ID), ...answers],
  };
}

function breathCase(rr: number, ageMonths: number, weightKg: number, answers: Answer[] = []): ProtocolInput {
  return {
    kind: "pneumonia",
    ageMonths,
    readings: [reading("resp_rate_per_min", rr, "per_min"), reading("weight_kg", weightKg, "kg")],
    answers,
  };
}

function newbornCase(weightKg: number, answers: Answer[] = []): ProtocolInput {
  return {
    kind: "newborn",
    ageMonths: 0,
    readings: [reading("weight_kg", weightKg, "kg")],
    answers,
  };
}

function pregnancyCase(answers: Answer[]): ProtocolInput {
  return { kind: "pregnancy", gestationWeeks: 30, readings: [], answers };
}

/** All EPI card answers for visits a child of this age has reached. */
function epiCase(ageDays: number, overrides: Record<string, Answer> = {}): ProtocolInput {
  const answers: Answer[] = [];
  for (const visit of P.EPI_SCHEDULE) {
    if (ageDays < visit.dueDays) continue;
    const id = P.givenQuestionId(visit);
    answers.push(overrides[visit.id] ?? yes(id));
  }
  return {
    kind: "immunisation",
    readings: [reading("age_days", ageDays, "days")],
    answers,
  };
}

function decisive(g: Guidance) {
  const lines = g.evidence.filter((e) => e.decisive === true);
  assert.equal(lines.length, 1, "exactly one evidence line must be decisive");
  return lines[0];
}

/* ------------------------------------------------------------------ */
/* 1. MUAC boundaries: 11.4 / 11.5 / 12.4 / 12.5                      */
/* ------------------------------------------------------------------ */

test("MUAC 11.4 cm is severe acute malnutrition", () => {
  const g = P.classify(muacCase(11.4, [no(P.Q_APPETITE_ID)]));
  assert.equal(g.severity, "refer");
  assert.equal(decisive(g).value, "11.5 − 11.4 = 0.1");
  assert.deepEqual(g.referTo, P.REFER_BHU_OTP);
  assert.equal(g.followUpDays, P.SAM_FOLLOW_UP_DAYS);
});

test("MUAC 11.5 cm is moderate, not severe", () => {
  const g = P.classify(muacCase(11.5, [no(P.Q_APPETITE_ID)]));
  assert.equal(g.severity, "refer");
  assert.equal(decisive(g).value, "12.5 − 11.5 = 1");
  assert.equal(g.followUpDays, P.MAM_FOLLOW_UP_DAYS);
  assert.deepEqual(g.referTo, P.REFER_BHU);
});

test("MUAC 12.4 cm is still moderate", () => {
  const g = P.classify(muacCase(12.4));
  assert.equal(g.severity, "refer");
  assert.equal(decisive(g).value, "12.5 − 12.4 = 0.1");
  assert.equal(g.followUpDays, P.MAM_FOLLOW_UP_DAYS);
});

test("MUAC 12.5 cm is normal", () => {
  const g = P.classify(muacCase(12.5));
  assert.equal(g.severity, "routine");
  assert.equal(decisive(g).value, "12.5 − 12.5 = 0");
  assert.equal(g.referTo, undefined);
  assert.equal(g.followUpDays, P.GROWTH_MONITORING_FOLLOW_UP_DAYS);
});

test("SAM that has stopped eating is an emergency to the stabilisation centre", () => {
  const g = P.classify(muacCase(11.0, [yes(P.Q_APPETITE_ID)]));
  assert.equal(g.severity, "emergency");
  assert.deepEqual(g.referTo, P.REFER_STABILISATION_CENTRE);
  assert.ok(g.actions.some((a) => a.urgent));
});

test("bilateral oedema is SAM even with a normal tape", () => {
  const input: ProtocolInput = {
    kind: "malnutrition",
    ageMonths: 24,
    readings: [reading("muac_cm", 13.2, "cm")],
    answers: [yes(P.Q_OEDEMA_ID)],
  };
  const g = P.classify(input);
  assert.equal(g.severity, "emergency");
  assert.equal(decisive(g).value, "ها");
});

test("malnutrition asks about appetite only once the child is SAM", () => {
  const samIds = P.nextQuestions(muacCase(11.4)).map((q) => q.id);
  assert.ok(samIds.includes(P.Q_APPETITE_ID));
  const normalIds = P.nextQuestions(muacCase(12.9)).map((q) => q.id);
  assert.deepEqual(normalIds, []);
});

test("diarrhoea adds ORS and zinc at the age-correct dose", () => {
  const older = P.classify(muacCase(12.0, [yes(P.Q_DIARRHOEA_ID)]));
  assert.ok(older.actions.some((a) => a.text.sd.includes(String(P.ZINC_MG_FROM_6_MONTHS))));
  const infant: ProtocolInput = {
    kind: "malnutrition",
    ageMonths: 4,
    readings: [reading("muac_cm", 12.0, "cm")],
    answers: [no(P.Q_OEDEMA_ID), yes(P.Q_DIARRHOEA_ID)],
  };
  const g = P.classify(infant);
  assert.ok(g.actions.some((a) => a.text.sd.includes(String(P.ZINC_MG_UNDER_6_MONTHS))));
});

/* ------------------------------------------------------------------ */
/* 2. Respiratory rate boundaries: 49/50 at 8mo, 39/40 at 18mo        */
/* ------------------------------------------------------------------ */

test("49 breaths at 8 months is not fast breathing", () => {
  const g = P.classify(breathCase(49, 8, 7, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]));
  assert.equal(g.severity, "routine");
  assert.equal(decisive(g).value, "50 − 49 = 1");
  assert.equal(g.followUpDays, P.COUGH_COLD_FOLLOW_UP_DAYS);
});

test("50 breaths at 8 months is pneumonia, treated at home", () => {
  const g = P.classify(breathCase(50, 8, 7, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]));
  assert.equal(g.severity, "treat");
  assert.equal(decisive(g).value, "50 − 50 = 0");
  assert.equal(g.followUpDays, P.PNEUMONIA_FOLLOW_UP_DAYS);
  assert.equal(g.referTo, undefined);
  // The dose came from the weight band table, not from arithmetic.
  assert.equal(P.amoxicillinBand(7)?.tablets, 1);
});

test("39 breaths at 18 months is not fast breathing", () => {
  const g = P.classify(breathCase(39, 18, 11, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]));
  assert.equal(g.severity, "routine");
  assert.equal(decisive(g).value, "40 − 39 = 1");
});

test("40 breaths at 18 months is pneumonia", () => {
  const g = P.classify(breathCase(40, 18, 11, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]));
  assert.equal(g.severity, "treat");
  assert.equal(decisive(g).value, "40 − 40 = 0");
  assert.equal(P.amoxicillinBand(11)?.tablets, 2);
});

test("chest indrawing is severe pneumonia, to secondary care", () => {
  const g = P.classify(breathCase(40, 18, 11, [yes(P.Q_INDRAWING_ID)]));
  assert.equal(g.severity, "emergency");
  assert.equal(decisive(g).value, "ها");
  assert.deepEqual(g.referTo, P.REFER_SECONDARY_CHILD);
  assert.ok(g.actions.some((a) => a.text.sd.includes("BHU") && a.urgent));
});

test("a child who has stopped drinking is severe even without fast breathing", () => {
  const g = P.classify(breathCase(30, 18, 11, [no(P.Q_INDRAWING_ID), yes(P.Q_NOT_DRINKING_ID)]));
  assert.equal(g.severity, "emergency");
});

test("pneumonia asks indrawing and drinking once there is a count, then stops", () => {
  assert.deepEqual(P.nextQuestions(breathCase(50, 8, 7)).map((q) => q.id), [
    P.Q_INDRAWING_ID,
    P.Q_NOT_DRINKING_ID,
  ]);
  const answered = breathCase(50, 8, 7, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]);
  assert.deepEqual(P.nextQuestions(answered), []);
  // Nothing is asked before the breaths are counted.
  const noCount: ProtocolInput = { kind: "pneumonia", ageMonths: 8, readings: [], answers: [] };
  assert.deepEqual(P.nextQuestions(noCount), []);
  assert.equal(P.classify(noCount).severity, "routine");
});

test("fast breathing without a weight refers instead of guessing a dose", () => {
  const input: ProtocolInput = {
    kind: "pneumonia",
    ageMonths: 8,
    readings: [reading("resp_rate_per_min", 55, "per_min")],
    answers: [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)],
  };
  const g = P.classify(input);
  assert.equal(g.severity, "refer");
  assert.deepEqual(g.referTo, P.REFER_BHU);
});

test("amoxicillin dosing is a table lookup at every band edge", () => {
  assert.equal(P.amoxicillinBand(1.9), null);
  assert.equal(P.amoxicillinBand(2)?.tablets, 0.5);
  assert.equal(P.amoxicillinBand(3.9)?.tablets, 0.5);
  assert.equal(P.amoxicillinBand(4)?.tablets, 1);
  assert.equal(P.amoxicillinBand(9.9)?.tablets, 1);
  assert.equal(P.amoxicillinBand(10)?.tablets, 2);
  assert.equal(P.amoxicillinBand(13.9)?.tablets, 2);
  assert.equal(P.amoxicillinBand(14)?.tablets, 3);
  assert.equal(P.amoxicillinBand(19.9)?.tablets, 3);
  assert.equal(P.amoxicillinBand(20), null);
  assert.equal(P.amoxicillinBand(null), null);
});

/* ------------------------------------------------------------------ */
/* 3. Newborn weight boundaries: 2.4 / 2.5 kg                          */
/* ------------------------------------------------------------------ */

test("2.4 kg is low birth weight: BHU today", () => {
  const g = P.classify(newbornCase(2.4, [no(P.Q_FEELS_COLD_ID), no(P.Q_NOT_FEEDING_ID)]));
  assert.equal(g.severity, "refer");
  assert.equal(decisive(g).value, "2.5 − 2.4 = 0.1");
  assert.deepEqual(g.referTo, P.REFER_BHU);
  assert.equal(g.followUpDays, P.NEWBORN_LOW_WEIGHT_FOLLOW_UP_DAYS);
});

test("2.5 kg is a normal birth weight", () => {
  const g = P.classify(newbornCase(2.5, [no(P.Q_FEELS_COLD_ID), no(P.Q_NOT_FEEDING_ID)]));
  assert.equal(g.severity, "routine");
  assert.equal(decisive(g).value, "2.5 − 2.5 = 0");
  assert.equal(g.referTo, undefined);
  assert.equal(g.followUpDays, P.NEWBORN_ROUTINE_FOLLOW_UP_DAYS);
});

test("under 2.0 kg goes to C-EmONC now", () => {
  const g = P.classify(newbornCase(1.9, [no(P.Q_FEELS_COLD_ID), no(P.Q_NOT_FEEDING_ID)]));
  assert.equal(g.severity, "emergency");
  assert.deepEqual(g.referTo, P.REFER_RHC_CEMONC);
  assert.equal(decisive(g).value, "2 − 1.9 = 0.1");
});

test("cold to touch is an emergency whatever the scale says", () => {
  const g = P.classify(newbornCase(3.4, [yes(P.Q_FEELS_COLD_ID)]));
  assert.equal(g.severity, "emergency");
  assert.deepEqual(g.referTo, P.REFER_RHC_CEMONC);
  assert.equal(decisive(g).value, "ها");
  // The emergency never names a plain BHU as the destination.
  assert.ok(!g.headline.sd.includes("BHU"));
  assert.deepEqual(P.nextQuestions(newbornCase(3.4, [yes(P.Q_FEELS_COLD_ID)])), []);
});

test("newborn with no weight asks for the weight and does not classify", () => {
  const input: ProtocolInput = {
    kind: "newborn",
    readings: [],
    answers: [no(P.Q_FEELS_COLD_ID), no(P.Q_NOT_FEEDING_ID)],
  };
  const g = P.classify(input);
  assert.equal(g.severity, "routine");
  assert.equal(decisive(g).value, "—");
  assert.equal(P.requiredReadings(input).length, 1);
  assert.equal(P.isComplete(input), false);
});

/* ------------------------------------------------------------------ */
/* 4. Immunisation: a child overdue for Measles-1                      */
/* ------------------------------------------------------------------ */

test("a 300-day-old child with no Measles-1 is overdue by 30 days", () => {
  const measles = P.EPI_SCHEDULE.find((v) => v.id === "epi_measles_1");
  assert.ok(measles);
  const g = P.classify(epiCase(300, { epi_measles_1: no(P.givenQuestionId(measles)) }));
  assert.equal(g.severity, "refer");
  assert.equal(decisive(g).value, "300 − 270 = 30");
  assert.deepEqual(g.referTo, P.REFER_BHU_EPI);
  // Measles is time-critical, so its instruction is marked urgent.
  assert.ok(g.actions.some((a) => a.urgent));
  assert.equal(g.followUpDays, P.EPI_CATCH_UP_FOLLOW_UP_DAYS);
});

test("a card the mother cannot vouch for counts as not given", () => {
  const measles = P.EPI_SCHEDULE.find((v) => v.id === "epi_measles_1");
  assert.ok(measles);
  const g = P.classify(epiCase(300, { epi_measles_1: unknown(P.givenQuestionId(measles)) }));
  assert.equal(g.severity, "refer");
});

test("a fully vaccinated 300-day-old is routine, with the next dose counted", () => {
  const g = P.classify(epiCase(300));
  assert.equal(g.severity, "routine");
  assert.equal(decisive(g).value, "450 − 300 = 150");
  assert.equal(g.followUpDays, 150);
  assert.equal(g.referTo, undefined);
});

test("immunisation only asks about visits the child has reached", () => {
  const ids = P.nextQuestions({
    kind: "immunisation",
    readings: [reading("age_days", 50, "days")],
    answers: [],
  }).map((q) => q.id);
  assert.deepEqual(ids, ["epi_birth_given", "epi_6w_given"]);
});

test("immunisation needs the date of birth before it asks anything", () => {
  const input: ProtocolInput = { kind: "immunisation", readings: [], answers: [] };
  assert.deepEqual(P.nextQuestions(input), []);
  assert.equal(decisive(P.classify(input)).value, "—");
});

test("due dates are real calendar dates computed from the date of birth", () => {
  const dates = P.epiDueDates("2026-01-01");
  const byId = Object.fromEntries(dates.map((d) => [d.id, d.dueOn]));
  assert.equal(byId.epi_birth, "2026-01-01");
  assert.equal(byId.epi_6w, "2026-02-12");
  assert.equal(byId.epi_10w, "2026-03-12");
  assert.equal(byId.epi_14w, "2026-04-09");
  assert.equal(byId.epi_measles_1, "2026-10-01");
  assert.equal(byId.epi_measles_2, "2027-04-01");
  assert.equal(P.ageDaysBetween("2026-01-01", "2026-10-01"), 273);
  // A card that could not be read must not throw on a phone in a village.
  assert.deepEqual(P.epiDueDates("not a date"), []);
  assert.ok(Number.isNaN(P.ageDaysBetween("not a date", "2026-10-01")));
});

/* ------------------------------------------------------------------ */
/* 5. Pregnancy: bleeding is an emergency, swelling alone is not       */
/* ------------------------------------------------------------------ */

const ALL_PREGNANCY_IDS = [
  P.Q_BLEEDING_ID,
  P.Q_FITS_ID,
  P.Q_BLURRED_VISION_ID,
  P.Q_HEADACHE_ID,
  P.Q_SWELLING_ID,
  P.Q_REDUCED_MOVEMENT_ID,
  P.Q_ABDOMINAL_PAIN_ID,
];

function pregnancyAnswers(positive: string[]): Answer[] {
  return ALL_PREGNANCY_IDS.map((id) => (positive.includes(id) ? yes(id) : no(id)));
}

test("vaginal bleeding is an emergency to C-EmONC", () => {
  const g = P.classify(pregnancyCase([yes(P.Q_BLEEDING_ID)]));
  assert.equal(g.severity, "emergency");
  assert.deepEqual(g.referTo, P.REFER_RHC_CEMONC);
  assert.equal(decisive(g).value, "ها");
  assert.ok(g.actions.filter((a) => a.urgent).length >= 2);
  // One red answer settles it: nothing else is asked.
  assert.deepEqual(P.nextQuestions(pregnancyCase([yes(P.Q_BLEEDING_ID)])), []);
});

test("fits and blurred vision are emergencies too", () => {
  assert.equal(P.classify(pregnancyCase([yes(P.Q_FITS_ID)])).severity, "emergency");
  assert.equal(P.classify(pregnancyCase([yes(P.Q_BLURRED_VISION_ID)])).severity, "emergency");
});

test("swelling alone is NOT an emergency", () => {
  const g = P.classify(pregnancyCase(pregnancyAnswers([P.Q_SWELLING_ID])));
  assert.notEqual(g.severity, "emergency");
  assert.equal(g.severity, "routine");
  assert.equal(g.referTo, undefined);
  assert.equal(g.followUpDays, P.PREGNANCY_WATCH_FOLLOW_UP_DAYS);
  assert.equal(decisive(g).value, "1 / 2");
});

test("two milder signs mean go today", () => {
  const g = P.classify(pregnancyCase(pregnancyAnswers([P.Q_SWELLING_ID, P.Q_HEADACHE_ID])));
  assert.equal(g.severity, "refer");
  assert.equal(decisive(g).value, "2 / 2");
  assert.deepEqual(g.referTo, P.REFER_RHC_CEMONC);
  assert.deepEqual(
    P.nextQuestions(pregnancyCase(pregnancyAnswers([P.Q_SWELLING_ID, P.Q_HEADACHE_ID]))),
    [],
  );
});

test("no danger sign at all is routine ANC", () => {
  const g = P.classify(pregnancyCase(pregnancyAnswers([])));
  assert.equal(g.severity, "routine");
  assert.equal(g.followUpDays, P.PREGNANCY_ROUTINE_FOLLOW_UP_DAYS);
  assert.equal(decisive(g).value, "7 / 7");
});

test("pregnancy asks the red signs first and reports an unfinished interview", () => {
  const ids = P.nextQuestions(pregnancyCase([])).map((q) => q.id);
  assert.deepEqual(ids, ALL_PREGNANCY_IDS);
  const partial = P.classify(pregnancyCase([no(P.Q_BLEEDING_ID)]));
  assert.equal(partial.severity, "routine");
  assert.equal(decisive(partial).value, "1 / 7");
  // Pregnancy needs no device, so there is never a reading to wait for.
  assert.deepEqual(P.requiredReadings(pregnancyCase([])), []);
});

test("pregnancy guidance never contains a blood pressure number", () => {
  const g = P.classify(pregnancyCase(pregnancyAnswers([P.Q_SWELLING_ID, P.Q_HEADACHE_ID])));
  const bp = g.evidence.find((e) => e.label.sd.includes("بلڊ پريشر"));
  assert.ok(bp, "the missing device is shown explicitly");
  assert.equal(bp.value, "—");
});

/* ------------------------------------------------------------------ */
/* 6. Determinism                                                      */
/* ------------------------------------------------------------------ */

const CORPUS: Array<{ name: string; input: ProtocolInput }> = [
  { name: "sam", input: muacCase(11.4, [no(P.Q_APPETITE_ID)]) },
  { name: "sam-inpatient", input: muacCase(10.8, [yes(P.Q_APPETITE_ID), yes(P.Q_DIARRHOEA_ID)]) },
  { name: "mam", input: muacCase(12.0) },
  { name: "muac-normal", input: muacCase(13.0) },
  { name: "muac-missing", input: { kind: "malnutrition", readings: [], answers: [] } },
  { name: "cough-cold", input: breathCase(30, 8, 7, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]) },
  { name: "pneumonia", input: breathCase(52, 8, 7, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]) },
  { name: "pneumonia-severe", input: breathCase(52, 8, 7, [yes(P.Q_INDRAWING_ID)]) },
  { name: "pneumonia-no-count", input: { kind: "pneumonia", ageMonths: 8, readings: [], answers: [] } },
  { name: "pneumonia-age-out", input: breathCase(30, 72, 20) },
  { name: "newborn-normal", input: newbornCase(3.1, [no(P.Q_FEELS_COLD_ID), no(P.Q_NOT_FEEDING_ID)]) },
  { name: "newborn-lbw", input: newbornCase(2.3, [no(P.Q_FEELS_COLD_ID), no(P.Q_NOT_FEEDING_ID)]) },
  { name: "newborn-psbi", input: newbornCase(3.1, [yes(P.Q_NOT_FEEDING_ID)]) },
  { name: "newborn-no-weight", input: { kind: "newborn", readings: [], answers: [] } },
  { name: "pregnancy-emergency", input: pregnancyCase([yes(P.Q_BLEEDING_ID)]) },
  { name: "pregnancy-fits", input: pregnancyCase([yes(P.Q_FITS_ID)]) },
  { name: "pregnancy-refer", input: pregnancyCase(pregnancyAnswers([P.Q_SWELLING_ID, P.Q_ABDOMINAL_PAIN_ID])) },
  { name: "pregnancy-watch", input: pregnancyCase(pregnancyAnswers([P.Q_REDUCED_MOVEMENT_ID])) },
  { name: "pregnancy-clear", input: pregnancyCase(pregnancyAnswers([])) },
  { name: "pregnancy-partial", input: pregnancyCase([no(P.Q_BLEEDING_ID)]) },
  { name: "epi-up-to-date", input: epiCase(300) },
  { name: "epi-complete", input: epiCase(500) },
  { name: "epi-overdue", input: epiCase(300, { epi_measles_1: no("epi_measles_1_given") }) },
  { name: "epi-partial", input: { kind: "immunisation", readings: [reading("age_days", 100, "days")], answers: [] } },
  { name: "epi-no-dob", input: { kind: "immunisation", readings: [], answers: [] } },
];

test("the same input always gives the same guidance", () => {
  for (const { name, input } of CORPUS) {
    const a = JSON.stringify(P.classify(input));
    const b = JSON.stringify(P.classify(input));
    const c = JSON.stringify(P.classify(structuredClone(input)));
    assert.equal(a, b, name);
    assert.equal(a, c, name);
  }
});

test("classify never mutates its input", () => {
  for (const { name, input } of CORPUS) {
    const before = JSON.stringify(input);
    P.classify(input);
    P.nextQuestions(input);
    assert.equal(JSON.stringify(input), before, name);
  }
});

test("reading order does not change the outcome", () => {
  const forwards = breathCase(52, 8, 7, [no(P.Q_INDRAWING_ID), no(P.Q_NOT_DRINKING_ID)]);
  const backwards: ProtocolInput = {
    ...forwards,
    readings: [...forwards.readings].reverse(),
    answers: [...forwards.answers].reverse(),
  };
  assert.equal(JSON.stringify(P.classify(forwards)), JSON.stringify(P.classify(backwards)));
});

test("every flow is registered under its own kind", () => {
  for (const kind of ["malnutrition", "pneumonia", "pregnancy", "newborn", "immunisation"] as const) {
    assert.equal(P.FLOWS[kind].kind, kind);
  }
});

/* ------------------------------------------------------------------ */
/* 7. Shape of every Guidance                                          */
/* ------------------------------------------------------------------ */

test("every guidance carries evidence, a rule and exactly one decisive line", () => {
  for (const { name, input } of CORPUS) {
    const g = P.classify(input);
    assert.ok(g.evidence.length > 0, `${name}: evidence`);
    assert.equal(g.evidence.filter((e) => e.decisive === true).length, 1, `${name}: decisive`);
    assert.ok(g.actions.length > 0, `${name}: actions`);
    assert.ok(g.rule.sd.length > 0 && g.rule.ur.length > 0, `${name}: rule`);
  }
});

test("emergency and refer always name where to go; treat and routine do not", () => {
  for (const { name, input } of CORPUS) {
    const g = P.classify(input);
    if (g.severity === "emergency" || g.severity === "refer") {
      assert.ok(g.referTo, `${name}: referTo required`);
    } else {
      assert.equal(g.referTo, undefined, `${name}: referTo must be absent`);
    }
  }
});

test("an emergency always carries at least one urgent instruction", () => {
  for (const { name, input } of CORPUS) {
    const g = P.classify(input);
    if (g.severity !== "emergency") continue;
    assert.ok(g.actions.some((a) => a.urgent), `${name}: urgent action`);
    assert.equal(g.followUpDays, null, `${name}: no follow-up for an emergency`);
  }
});

test("an obstetric or newborn emergency is never sent to a plain BHU", () => {
  const obstetric = P.classify(pregnancyCase([yes(P.Q_BLEEDING_ID)]));
  const newborn = P.classify(newbornCase(1.6, [no(P.Q_FEELS_COLD_ID), no(P.Q_NOT_FEEDING_ID)]));
  for (const g of [obstetric, newborn]) {
    for (const lang of ["sd", "ur"] as Lang[]) {
      assert.ok(g.referTo, "referTo");
      assert.ok(g.referTo[lang].includes("RHC"), "an emergency names the RHC tier");
      assert.ok(g.actions.some((a) => a.text[lang].includes("BHU")), "and warns off the BHU");
    }
  }
});

/* ------------------------------------------------------------------ */
/* 8. Language: Sindhi and Urdu only, never English                    */
/* ------------------------------------------------------------------ */

/** Acronyms a Sindh health worker reads in Latin script on her own forms. */
const ALLOWED_TOKENS = [
  "C-EmONC",
  "IMNCI",
  "IMAM",
  "PSBI",
  "MNCH",
  "NMIS",
  "MUAC",
  "RUTF",
  "BHU",
  "RHC",
  "DHQ",
  "EPI",
  "OTP",
  "ORS",
  "ANC",
  "PCV",
  "BCG",
  "OPV",
  "SAM",
  "MAM",
];

function withoutAcronyms(s: string): string {
  let out = s;
  for (const token of ALLOWED_TOKENS) out = out.split(token).join("");
  return out;
}

function checkBilingual(label: string, value: Record<Lang, string>, mustDiffer: boolean) {
  for (const lang of ["sd", "ur"] as Lang[]) {
    const text = value[lang];
    assert.ok(typeof text === "string" && text.trim().length > 0, `${label}.${lang} is empty`);
    assert.match(text, /[؀-ۿ]/, `${label}.${lang} has no Arabic-script text`);
    assert.doesNotMatch(
      withoutAcronyms(text),
      /[A-Za-z]/,
      `${label}.${lang} contains Latin text: ${text}`,
    );
  }
  if (mustDiffer) {
    assert.notEqual(value.sd, value.ur, `${label} is the same in both languages`);
  }
}

test("every spoken string is real Sindhi and real Urdu, with no English", () => {
  for (const kind of Object.keys(P.FLOWS) as Array<keyof typeof P.FLOWS>) {
    const flow = P.FLOWS[kind];
    checkBilingual(`${kind}.intro`, flow.intro, true);
    for (const r of flow.requires) checkBilingual(`${kind}.requires.${r.key}`, r.prompt, true);
  }

  for (const { name, input } of CORPUS) {
    const g = P.classify(input);
    checkBilingual(`${name}.title`, g.title, true);
    checkBilingual(`${name}.headline`, g.headline, true);
    checkBilingual(`${name}.rule`, g.rule, true);
    if (g.referTo) checkBilingual(`${name}.referTo`, g.referTo, true);
    g.actions.forEach((a, i) => checkBilingual(`${name}.actions[${i}]`, a.text, true));
    g.evidence.forEach((e, i) => checkBilingual(`${name}.evidence[${i}].label`, e.label, false));
  }
});

test("every question and option is bilingual", () => {
  for (const { input } of CORPUS) {
    for (const q of P.nextQuestions(input)) {
      checkBilingual(`${q.id}.prompt`, q.prompt, true);
      assert.ok(q.options.length >= 2, `${q.id} needs at least two options`);
      for (const o of q.options) {
        checkBilingual(`${q.id}.${o.id}`, o.label, true);
        assert.ok(o.accept.length > 0, `${q.id}.${o.id} needs spoken forms`);
      }
    }
  }
});

test("evidence values hold only digits, arithmetic or a bare yes or no", () => {
  for (const { name, input } of CORPUS) {
    for (const line of P.classify(input).evidence) {
      assert.match(
        line.value,
        /^(—|ها|نه|[\d\s./()=→−–-]+)$/u,
        `${name}: evidence value "${line.value}" must be arithmetic, not prose`,
      );
    }
  }
});

/* ------------------------------------------------------------------ */
/* 9. Threshold constants are the ones the guideline says              */
/* ------------------------------------------------------------------ */

test("the published constants match the guidelines", () => {
  assert.equal(P.MUAC_SAM_CM, 11.5);
  assert.equal(P.MUAC_MAM_CM, 12.5);
  assert.equal(P.RR_FAST_UNDER_12_MONTHS, 50);
  assert.equal(P.RR_FAST_12_TO_59_MONTHS, 40);
  assert.equal(P.RR_AGE_BAND_CUTOFF_MONTHS, 12);
  assert.equal(P.NEWBORN_LOW_WEIGHT_KG, 2.5);
  assert.equal(P.NEWBORN_VERY_LOW_WEIGHT_KG, 2);
  assert.equal(P.AMOXICILLIN_TABLET_MG, 250);
  assert.equal(P.AMOXICILLIN_DOSES_PER_DAY, 2);
  assert.equal(P.AMOXICILLIN_DAYS, 5);
  assert.equal(P.PREGNANCY_MILD_REFER_COUNT, 2);
  assert.equal(P.EPI_OVERDUE_GRACE_DAYS, 0);
  assert.deepEqual(
    P.EPI_SCHEDULE.map((v) => v.dueDays),
    [0, 42, 70, 98, 270, 450],
  );
  assert.equal(P.fastBreathingThreshold(0), 50);
  assert.equal(P.fastBreathingThreshold(11), 50);
  assert.equal(P.fastBreathingThreshold(12), 40);
  assert.equal(P.fastBreathingThreshold(59), 40);
  assert.equal(P.fastBreathingThreshold(60), null);
  assert.equal(P.fastBreathingThreshold(undefined), null);
});
