/**
 * Bina Net — the deterministic clinical core.
 *
 * This is the one part of the app that NEVER calls a language model. Given
 * the same readings and the same answers it returns byte-identical Guidance,
 * every time, offline, on a five-year-old Android phone. A model may turn
 * speech into fields upstream; it never decides an outcome here.
 *
 * Public surface:
 *   FLOWS                      one ProtocolFlow per CaseKind
 *   classify(input)            the Guidance for a case
 *   nextQuestions(input)       the questions still worth asking
 *   requiredReadings(input)    what still has to be measured
 *   isComplete(input)          true when nothing more is needed
 *   plus every constant in ./thresholds, re-exported for the UI and audit
 *   screens so they show the same numbers the engine decided on.
 *
 * Severity contract, used identically by all five flows:
 *   "emergency" — go now, including at night. Secondary care.
 *   "refer"     — go today.
 *   "treat"     — treat at home, inside LHW scope.
 *   "routine"   — advice and follow-up only.
 */

import type { CaseKind, Guidance, ProtocolFlow, ProtocolInput, Question } from "../types";
import { immunisationFlow } from "./immunisation";
import { malnutritionFlow } from "./malnutrition";
import { newbornFlow } from "./newborn";
import { pneumoniaFlow } from "./pneumonia";
import { pregnancyFlow } from "./pregnancy";
import { getReading } from "./thresholds";

export const FLOWS: Record<CaseKind, ProtocolFlow> = {
  malnutrition: malnutritionFlow,
  pneumonia: pneumoniaFlow,
  pregnancy: pregnancyFlow,
  newborn: newbornFlow,
  immunisation: immunisationFlow,
};

/** The classification for a case. Pure; same input, same output. */
export function classify(input: ProtocolInput): Guidance {
  return FLOWS[input.kind].classify(input);
}

/** Only the questions still needed. Empty when enough is known. */
export function nextQuestions(input: ProtocolInput): Question[] {
  return FLOWS[input.kind].nextQuestions(input);
}

/** Readings this case still needs, in the order they should be taken. */
export function requiredReadings(
  input: ProtocolInput,
): ProtocolFlow["requires"] {
  return FLOWS[input.kind].requires.filter(
    (r) => getReading(input, r.key) === undefined,
  );
}

/**
 * True when nothing further is needed: nothing left to measure and nothing
 * left to ask. Note that an emergency can be complete with readings still
 * missing, because a danger sign decides on its own — in that case
 * nextQuestions() is already empty and the flow's own guidance says so.
 */
export function isComplete(input: ProtocolInput): boolean {
  return requiredReadings(input).length === 0 && nextQuestions(input).length === 0;
}

export { immunisationFlow, malnutritionFlow, newbornFlow, pneumoniaFlow, pregnancyFlow };

export * from "./thresholds";

/**
 * Reading keys and question ids, re-exported under unambiguous names so the
 * UI and the voice layer can record an answer without importing a flow
 * module directly. The `_ID` suffix keeps them apart from the Question
 * objects themselves.
 */
export {
  MUAC_KEY,
  Q_APPETITE as Q_APPETITE_ID,
  Q_DIARRHOEA as Q_DIARRHOEA_ID,
  Q_OEDEMA as Q_OEDEMA_ID,
} from "./malnutrition";
export {
  RR_KEY,
  Q_INDRAWING as Q_INDRAWING_ID,
  Q_NOT_DRINKING as Q_NOT_DRINKING_ID,
} from "./pneumonia";
export {
  // Same key as the pneumonia flow's weight reading, by design: one scale,
  // one reading key.
  WEIGHT_KEY,
  Q_FEELS_COLD as Q_FEELS_COLD_ID,
  Q_NOT_FEEDING as Q_NOT_FEEDING_ID,
} from "./newborn";
export {
  Q_ABDOMINAL_PAIN as Q_ABDOMINAL_PAIN_ID,
  Q_BLEEDING as Q_BLEEDING_ID,
  Q_BLURRED_VISION as Q_BLURRED_VISION_ID,
  Q_FITS as Q_FITS_ID,
  Q_HEADACHE as Q_HEADACHE_ID,
  Q_REDUCED_MOVEMENT as Q_REDUCED_MOVEMENT_ID,
  Q_SWELLING as Q_SWELLING_ID,
} from "./pregnancy";
export {
  AGE_DAYS_KEY,
  ageDaysBetween,
  ageDaysOf,
  epiDueDates,
  givenQuestionId,
} from "./immunisation";
