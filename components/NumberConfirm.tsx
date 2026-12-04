"use client";

/**
 * Speak a number back and have her confirm it.
 *
 * Every number in this app is clinical data: a MUAC of 11.5 refers a child
 * and 12.5 does not. A recogniser that hears "ٻارهن" for "يارهن" would change
 * the outcome, so NOTHING is accepted until the phone has said the number out
 * loud and she has agreed.
 *
 * Two phases:
 *   ask     — no number yet. Voice first, number pad beside it.
 *   confirm — a candidate exists (spoken, typed, OCR'd or counted). The phone
 *             reads it back and waits for yes / no.
 *
 * The candidate's ORIGIN is preserved, so a value the camera read stays
 * `source: "ocr"` with its confidence even after she confirms it.
 */

import { useEffect, useRef, useState } from "react";
import type { ReadingSource } from "@/lib/types";
import { fmtNum, s, unitLabel } from "@/lib/i18n";
import { numberPhrase, type VoiceController } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";
import { MicButton } from "./MicButton";
import { NumberPad } from "./NumberPad";

export interface NumberCandidate {
  value: number;
  source: ReadingSource;
  confidence?: number;
  photoId?: string;
}

export interface NumberConfirmProps {
  /** Spoken and shown question, e.g. "ٻار ڪيترن مهينن جو آهي؟". */
  prompt: string;
  /** A Reading.unit key: "cm" | "kg" | "per_min" | "months" | "weeks". */
  unit?: string;
  voice: VoiceController;
  /** Plausible range. Anything outside it is rejected, not clamped. */
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  /**
   * A value from elsewhere (camera, breath count) to confirm. Read once, at
   * mount; remount with a new React key to replace it.
   */
  candidate?: NumberCandidate | null;
  onConfirm: (c: NumberCandidate) => void;
  /** Offered when a candidate came from a device that may have misread. */
  onReject?: () => void;
  rejectLabel?: string;
  /** A candidate with confidence under this is shown as unsure. */
  lowConfidenceBelow?: number;
}

export function NumberConfirm({
  prompt,
  unit,
  voice,
  min,
  max,
  allowDecimal = true,
  candidate = null,
  onConfirm,
  onReject,
  rejectLabel,
  lowConfidenceBelow = 0.8,
}: NumberConfirmProps) {
  const { lang } = useLang();
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState<NumberCandidate | null>(candidate);
  const [problem, setProblem] = useState<"none" | "missed" | "range">("none");
  const alive = useRef(true);
  const askedOnce = useRef(false);
  const confirmedFor = useRef<number | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const inRange = (n: number) =>
    Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max);

  const propose = (n: number, source: ReadingSource) => {
    if (!inRange(n)) {
      setProblem("range");
      setTyped("");
      return;
    }
    setProblem("none");
    setPending({ value: n, source });
  };

  /* ---------------- phase: ask ---------------- */

  const askByVoice = async () => {
    setProblem("none");
    const n = await voice.askNumber(prompt);
    if (!alive.current) return;
    if (n === null) {
      setProblem("missed");
      return;
    }
    propose(n, "voice");
  };

  useEffect(() => {
    if (!pending && !askedOnce.current) {
      askedOnce.current = true;
      void askByVoice();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  /* ---------------- phase: confirm ---------------- */

  const readBack = async (c: NumberCandidate) => {
    const phrase = `${s("heardNumber", lang)} ${numberPhrase(c.value, unit, lang)}۔ ${s("isThisRight", lang)}`;
    const answer = await voice.confirm(phrase);
    if (!alive.current) return;
    if (answer === true) onConfirm(c);
    else if (answer === false) {
      // Clear the read-back guard too, or saying the same number again
      // would be accepted silently without a second confirmation.
      confirmedFor.current = null;
      setPending(null);
      setTyped("");
      askedOnce.current = false;
      onReject?.();
    }
    // null means she said nothing: the two buttons are already on screen.
  };

  useEffect(() => {
    if (pending && confirmedFor.current !== pending.value) {
      confirmedFor.current = pending.value;
      void readBack(pending);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  if (pending) {
    return (
      <section className="flex flex-col gap-5">
        <h2 className="font-bold" style={{ fontSize: "1.75rem" }}>
          {s("isThisRight", lang)}
        </h2>

        {/* The number, as large as the screen allows. */}
        <div
          className="card flex flex-col items-center gap-1"
          style={{ background: "var(--color-listen-wash)", borderColor: "var(--color-listen)" }}
        >
          <p className="num font-bold" style={{ fontSize: "4.5rem", lineHeight: 1.1 }}>
            {fmtNum(pending.value)}
          </p>
          {unit ? (
            <p className="font-bold" style={{ fontSize: "1.5rem", color: "var(--color-listen)" }}>
              {unitLabel(unit, lang)}
            </p>
          ) : null}
          {typeof pending.confidence === "number" && pending.confidence < lowConfidenceBelow ? (
            <p
              className="font-bold"
              style={{ fontSize: "1.0625rem", color: "var(--color-offline)" }}
            >
              ⚠️ {s("tapeLowConfidence", lang)}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => onConfirm(pending)}
          className="tap tap-primary font-bold"
        >
          <span aria-hidden="true" style={{ fontSize: 34 }}>
            ✓
          </span>
          {s("numberYes", lang)}
        </button>

        <button
          type="button"
          onClick={() => {
            setPending(null);
            setTyped("");
            askedOnce.current = false;
            confirmedFor.current = null;
            onReject?.();
          }}
          className="tap tap-ghost font-bold"
          style={{ minHeight: 84, fontSize: "1.5rem" }}
        >
          <span aria-hidden="true" style={{ fontSize: 30 }}>
            ✕
          </span>
          {rejectLabel ?? s("numberNo", lang)}
        </button>
      </section>
    );
  }

  const typedValue = typed === "" || typed.endsWith(".") ? null : Number(typed);

  return (
    <section className="flex flex-col gap-5">
      <h2 className="font-bold" style={{ fontSize: "1.875rem" }}>
        {prompt}
      </h2>

      <div className="flex justify-center">
        <MicButton
          state={voice.state}
          onPress={() => void askByVoice()}
          unavailable={!voice.ready}
          size={156}
          caption={
            !voice.ready
              ? undefined
              : problem === "missed"
                ? s("numberNone", lang)
                : problem === "range"
                  ? s("numberOutOfRange", lang)
                  : s("sayNumber", lang)
          }
        />
      </div>

      <div className="flex flex-col gap-3">
        <p
          className="text-center font-bold"
          style={{ fontSize: "1.125rem", color: "var(--color-ink-soft)" }}
        >
          {s("typeNumber", lang)}
        </p>

        <div
          className="card flex items-center justify-center"
          style={{ minHeight: 92, background: "var(--color-sunk)" }}
        >
          <span className="num font-bold" style={{ fontSize: "3rem", lineHeight: 1.2 }}>
            {typed || "—"}
          </span>
          {unit ? (
            <span className="ms-3 font-bold" style={{ fontSize: "1.25rem" }}>
              {unitLabel(unit, lang)}
            </span>
          ) : null}
        </div>

        <NumberPad value={typed} onChange={setTyped} allowDecimal={allowDecimal} />

        <button
          type="button"
          onClick={() => typedValue !== null && propose(typedValue, "manual")}
          disabled={typedValue === null}
          className="tap tap-primary font-bold"
          style={{ opacity: typedValue === null ? 0.4 : 1 }}
        >
          <span aria-hidden="true" style={{ fontSize: 32 }}>
            ✓
          </span>
          {s("next", lang)}
        </button>
      </div>
    </section>
  );
}
