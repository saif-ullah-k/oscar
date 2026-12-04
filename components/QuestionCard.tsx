"use client";

/**
 * One protocol question.
 *
 * The spoken path and the tap path are the SAME component, not two screens.
 * On mount it reads the question and its options aloud and starts listening;
 * the option buttons are on screen the whole time, so a noisy room or a
 * failed recogniser costs nothing but a tap.
 *
 * When the recogniser returns something it cannot match, this component says
 * so and re-prompts. It never picks an option on a weak match — lib/voice
 * applies its own accept threshold and we treat anything below it as silence.
 */

import { useEffect, useRef, useState } from "react";
import type { Question } from "@/lib/types";
import { d, s } from "@/lib/i18n";
import type { VoiceController } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";
import { MicButton } from "./MicButton";

export interface QuestionCardProps {
  question: Question;
  index: number;
  total: number;
  voice: VoiceController;
  /** Matching lives in lib/voice; this component only reports the result. */
  match: (q: Question, transcript: string) => Question["options"][number] | null;
  onAnswer: (optionId: string, viaVoice: boolean) => void;
}

function optionGlyph(value: boolean | string | number, i: number): string {
  if (value === true) return "✓";
  if (value === false) return "✕";
  return String(i + 1);
}

export function QuestionCard({ question, index, total, voice, match, onAnswer }: QuestionCardProps) {
  const { lang } = useLang();
  const [missed, setMissed] = useState(false);
  const askedFor = useRef<string | null>(null);
  const alive = useRef(true);

  const prompt = d(question.prompt, lang);

  // Everything the phone says for this question, in one utterance so the
  // options follow the question without a gap she might talk into.
  const spoken = [prompt, question.options.map((o) => d(o.label, lang)).join("، ")]
    .filter(Boolean)
    .join("۔ ");

  const runVoice = async () => {
    setMissed(false);
    const transcript = await voice.ask(spoken);
    if (!alive.current) return;
    if (!transcript) {
      setMissed(true);
      return;
    }
    const hit = match(question, transcript);
    if (hit) onAnswer(hit.id, true);
    else setMissed(true);
  };

  // One automatic attempt per question. Re-asking is hers to trigger.
  useEffect(() => {
    alive.current = true;
    if (askedFor.current !== question.id) {
      askedFor.current = question.id;
      void runVoice();
    }
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question.id]);

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <p
          className="font-bold"
          style={{ fontSize: "1.0625rem", color: "var(--color-ink-soft)" }}
        >
          {s("questionLabel", lang)} <span className="num">{index}</span>/
          <span className="num">{total}</span>
        </p>

        {question.dangerSign ? (
          <p
            className="inline-flex items-center gap-2 self-start font-bold"
            style={{
              background: "var(--color-emergency-wash)",
              color: "var(--color-emergency)",
              border: "2px solid var(--color-emergency)",
              borderRadius: 999,
              padding: "0.3rem 0.85rem",
              fontSize: "1.0625rem",
            }}
          >
            <span aria-hidden="true">⚠️</span>
            {s("dangerSign", lang)}
          </p>
        ) : null}

        <h2 className="font-bold" style={{ fontSize: "2rem" }}>
          {prompt}
        </h2>
      </div>

      <div className="flex justify-center">
        <MicButton
          state={voice.state}
          onPress={() => void runVoice()}
          unavailable={!voice.ready}
          size={164}
          caption={missed && voice.ready ? s("notUnderstood", lang) : undefined}
        />
      </div>

      {/* The tap path. Always present, never a fallback she has to find. */}
      <div className="flex flex-col gap-3">
        <p
          className="text-center font-bold"
          style={{ fontSize: "1.125rem", color: "var(--color-ink-soft)" }}
        >
          {s("tapInstead", lang)}
        </p>

        {question.options.map((option, i) => {
          const dangerous = question.dangerSign && option.value === true;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onAnswer(option.id, false)}
              className="tap font-bold"
              style={{
                minHeight: 84,
                fontSize: "1.5rem",
                background: dangerous ? "var(--color-emergency-wash)" : "var(--color-card)",
                borderColor: dangerous ? "var(--color-emergency)" : "var(--color-ink)",
                color: dangerous ? "var(--color-emergency)" : "var(--color-ink)",
              }}
            >
              <span
                aria-hidden="true"
                className="num flex shrink-0 items-center justify-center font-bold"
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  fontSize: 26,
                  background: dangerous ? "var(--color-emergency)" : "var(--color-ink)",
                  color: "#ffffff",
                }}
              >
                {optionGlyph(option.value, i)}
              </span>
              {d(option.label, lang)}
            </button>
          );
        })}
      </div>
    </section>
  );
}
