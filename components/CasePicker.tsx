"use client";

/**
 * Which of the five cases this is.
 *
 * One decision, on its own screen, spoken on arrival. Each card leads with a
 * large icon in its own colour and names the INSTRUMENT underneath — "count
 * the breaths for one minute", "measure the arm with the tape" — because that
 * is how a worker recognises the case she is standing in front of, rather
 * than by its clinical name.
 */

import { useEffect, useRef } from "react";
import type { CaseKind } from "@/lib/types";
import { CASE_COLOR, CASE_ICON, CASE_LABEL, CASE_ORDER, CASE_SUB, d, s } from "@/lib/i18n";
import type { VoiceController } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";

export interface CasePickerProps {
  onPick: (kind: CaseKind) => void;
  onBack: () => void;
  voice?: VoiceController;
}

export function CasePicker({ onPick, onBack, voice }: CasePickerProps) {
  const { lang } = useLang();
  const spoken = useRef(false);

  useEffect(() => {
    if (spoken.current || !voice) return;
    spoken.current = true;
    void voice.speak(s("pickCase", lang));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label={s("back", lang)}
          className="tap tap-ghost justify-center"
          style={{ width: 72, minWidth: 72, paddingInline: 0 }}
        >
          <span aria-hidden="true" style={{ fontSize: 30 }}>
            ▶
          </span>
        </button>
        <h2 className="flex-1 font-bold" style={{ fontSize: "1.875rem" }}>
          {s("pickCase", lang)}
        </h2>
      </div>

      <div className="flex flex-col gap-3">
        {CASE_ORDER.map((kind) => {
          const colour = CASE_COLOR[kind];
          return (
            <button
              key={kind}
              type="button"
              onClick={() => onPick(kind)}
              className="tap font-bold"
              style={{
                minHeight: 112,
                background: colour.bg,
                borderColor: colour.fg,
                color: colour.fg,
                borderWidth: 4,
              }}
            >
              <span
                aria-hidden="true"
                className="flex shrink-0 items-center justify-center"
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 20,
                  background: "#ffffff",
                  border: `3px solid ${colour.fg}`,
                  fontSize: 40,
                  lineHeight: 1,
                }}
              >
                {CASE_ICON[kind]}
              </span>
              <span className="flex min-w-0 flex-col items-start">
                <span style={{ fontSize: "1.75rem" }}>{d(CASE_LABEL[kind], lang)}</span>
                <span style={{ fontSize: "1.0625rem", fontWeight: 500 }}>
                  {d(CASE_SUB[kind], lang)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
