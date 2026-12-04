"use client";

/**
 * The persistent header during a visit.
 *
 * It answers, at all times and without being asked: is the phone talking, is
 * it listening, or is it waiting for me — and it always offers "listen again",
 * because the spoken prompt is the primary interface and she may have missed
 * it over a crying baby.
 *
 * Back and "listen again" are both full 64px targets. The state strip is
 * information, not a target, so it is deliberately not tappable.
 */

import { s } from "@/lib/i18n";
import type { MicState } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";

export interface VoiceBarProps {
  state: MicState;
  onRepeat: () => void;
  onBack: () => void;
  /** Which case this is — short, e.g. "نمونيا". */
  title: string;
  progress?: { done: number; total: number };
  /** True when no speech engine answered; the strip then says so. */
  unavailable?: boolean;
}

const STRIP: Record<MicState, { bg: string; fg: string; icon: string }> = {
  idle: { bg: "var(--color-sunk)", fg: "var(--color-ink)", icon: "🎤" },
  listening: { bg: "var(--color-listen-wash)", fg: "var(--color-listen)", icon: "👂" },
  speaking: { bg: "var(--color-speak-wash)", fg: "var(--color-speak)", icon: "🔊" },
};

export function VoiceBar({ state, onRepeat, onBack, title, progress, unavailable }: VoiceBarProps) {
  const { lang } = useLang();
  const strip = STRIP[state];

  // Unavailable wins: a silent phone must not report that it is speaking.
  const word = unavailable
    ? s("voiceUnavailable", lang)
    : state === "listening"
      ? s("micListening", lang)
      : state === "speaking"
        ? s("micSpeaking", lang)
        : s("micIdle", lang);

  return (
    <header
      className="sticky top-0 z-30"
      style={{
        background: "var(--color-paper)",
        borderBottom: "3px solid var(--color-ink)",
        paddingTop: "env(safe-area-inset-top)",
      }}
    >
      <div className="flex items-stretch gap-2 px-3 pt-3">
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

        <h1
          className="flex min-w-0 flex-1 items-center justify-center truncate text-center font-bold"
          style={{ fontSize: "1.375rem" }}
        >
          {title}
        </h1>

        {/* "Listen again". Named in words as well as the icon, because this
            is the escape hatch when she missed the spoken prompt. */}
        <button
          type="button"
          onClick={onRepeat}
          className="tap justify-center font-bold"
          style={{
            width: "auto",
            minWidth: 0,
            paddingInline: 14,
            gap: 8,
            fontSize: "1.125rem",
            background: "var(--color-speak-wash)",
            borderColor: "var(--color-speak)",
            color: "var(--color-speak)",
          }}
        >
          <span aria-hidden="true" style={{ fontSize: 28 }}>
            🔁
          </span>
          {s("repeatPrompt", lang)}
        </button>
      </div>

      {/* Mic state. Always visible, never a surprise. */}
      <div
        role="status"
        aria-live="polite"
        className="mx-3 mt-2 flex items-center justify-center gap-2 font-bold"
        style={{
          background: unavailable ? "var(--color-offline-wash)" : strip.bg,
          color: unavailable ? "var(--color-offline)" : strip.fg,
          border: `2px solid ${unavailable ? "var(--color-offline)" : strip.fg}`,
          borderRadius: 999,
          minHeight: 44,
          fontSize: "1.0625rem",
        }}
      >
        <span aria-hidden="true" style={{ fontSize: 22 }}>
          {unavailable ? "🚫" : strip.icon}
        </span>
        {word}
      </div>

      {/* Where she is in the visit. Dots, not a percentage. */}
      {progress && progress.total > 0 ? (
        <div
          aria-hidden="true"
          className="flex justify-center gap-1.5 px-3 pb-2 pt-2"
          style={{ flexDirection: "row" }}
        >
          {Array.from({ length: progress.total }).map((_, i) => (
            <span
              key={i}
              style={{
                width: i < progress.done ? 26 : 12,
                height: 12,
                borderRadius: 999,
                background: i < progress.done ? "var(--color-brand)" : "var(--color-line)",
              }}
            />
          ))}
        </div>
      ) : (
        <div className="pb-2" />
      )}
    </header>
  );
}
