"use client";

/**
 * The mic. The primary control in the whole app.
 *
 * It is enormous, centred, and reachable with a thumb while the other arm is
 * holding a baby. Three states, each carried by FOUR redundant signals —
 * colour, icon, words and motion — so that losing any one of them (sunlight
 * washing out colour, reduced-motion switching off animation, illiteracy
 * removing the words) still leaves the state unmistakable.
 */

import { s } from "@/lib/i18n";
import type { MicState } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";

export interface MicButtonProps {
  state: MicState;
  onPress: () => void;
  /** True when no speech engine answered — the mic is then clearly dead. */
  unavailable?: boolean;
  /** Diameter in px. Defaults to the full-screen size. */
  size?: number;
  /** Overrides the state word, e.g. the current question. */
  caption?: string;
}

const VISUALS: Record<MicState, { bg: string; ring: string; icon: string }> = {
  idle: { bg: "var(--color-brand)", ring: "var(--color-brand-deep)", icon: "🎤" },
  listening: { bg: "var(--color-listen)", ring: "#06306f", icon: "👂" },
  speaking: { bg: "var(--color-speak)", ring: "#431a6b", icon: "🔊" },
};

export function MicButton({ state, onPress, unavailable, size = 196, caption }: MicButtonProps) {
  const { lang } = useLang();
  const v = VISUALS[state];
  const dead = !!unavailable;

  // `dead` is checked FIRST. With no engine installed, speak() and listen()
  // still resolve (lib/voice falls back to a null engine), so the state can
  // read "speaking" while the phone is silent — which would be a lie.
  const word = dead
    ? s("voiceUnavailable", lang)
    : state === "listening"
      ? s("micListening", lang)
      : state === "speaking"
        ? s("micSpeaking", lang)
        : s("micIdle", lang);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        {/* Expanding ring, listening only. Hidden under prefers-reduced-motion. */}
        {state === "listening" && !dead ? (
          <span
            aria-hidden="true"
            className="anim-pulse-ring absolute inset-0 rounded-full"
            style={{ border: `8px solid ${v.bg}` }}
          />
        ) : null}

        <button
          type="button"
          onClick={onPress}
          aria-label={word}
          aria-pressed={state === "listening"}
          className={state === "speaking" && !dead ? "anim-breathe" : undefined}
          style={{
            width: size,
            height: size,
            borderRadius: "50%",
            background: dead ? "var(--color-sunk)" : v.bg,
            color: dead ? "var(--color-ink)" : "#ffffff",
            border: `8px solid ${dead ? "var(--color-ink-soft)" : v.ring}`,
            boxShadow: dead ? "none" : `0 8px 0 0 ${v.ring}`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            touchAction: "manipulation",
          }}
        >
          <span aria-hidden="true" style={{ fontSize: Math.round(size * 0.34), lineHeight: 1 }}>
            {dead ? "🚫" : v.icon}
          </span>

          {/* An equaliser, so "listening" reads even at a glance in glare. */}
          {state === "listening" && !dead ? (
            <span aria-hidden="true" className="flex items-end gap-1" style={{ height: 22 }}>
              {[0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className="anim-bars"
                  style={{
                    width: 7,
                    height: 22,
                    background: "#ffffff",
                    borderRadius: 3,
                    transformOrigin: "bottom",
                    animationDelay: `${i * 110}ms`,
                  }}
                />
              ))}
            </span>
          ) : null}
        </button>
      </div>

      <p
        className="text-center font-bold"
        style={{
          fontSize: "1.5rem",
          color: dead ? "var(--color-offline)" : "var(--color-ink)",
          maxWidth: 420,
        }}
      >
        {caption ?? word}
      </p>
    </div>
  );
}
