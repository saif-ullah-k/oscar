"use client";

/**
 * Respiratory rate. THE PHONE IS THE INSTRUMENT.
 *
 * An LHW has no timer, no stethoscope and no pulse oximeter. What she has is
 * a phone and a child in front of her. So the app runs the minute itself and
 * she only has to tap on each breath — which replaces the one piece of
 * equipment that decides whether a cough is pneumonia.
 *
 * Design decisions that matter clinically:
 *
 *   - The minute is timed from `performance.now()`, not from counting ticks,
 *     so a janky cheap phone cannot shorten or lengthen it. A 55-second
 *     "minute" would inflate every rate by 9%.
 *   - The tap target is the ENTIRE screen below the header. She is watching
 *     the child's chest, not the phone, and must not have to aim.
 *   - The phone stays SILENT for the whole minute. A spoken cue at 30
 *     seconds would break her rhythm and corrupt the count.
 *   - It stops itself at exactly 60s. She never has to decide when to stop.
 *   - The result is spoken, then confirmed, because a stray tap is a
 *     clinical error.
 *   - No threshold is shown or hinted at here. Classification belongs to
 *     lib/protocol; this component only produces an honest count.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { fmtNum, s } from "@/lib/i18n";
import { numberPhrase, type VoiceController } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";

const DURATION_MS = 60_000;
const RING_R = 132;
const RING_C = 2 * Math.PI * RING_R;

export interface BreathCounterProps {
  voice: VoiceController;
  /** Called with breaths per minute once she accepts the count. */
  onDone: (perMinute: number) => void;
}

type Phase = "ready" | "countdown" | "counting" | "result";

export function BreathCounter({ voice, onDone }: BreathCounterProps) {
  const { lang } = useLang();
  const [phase, setPhase] = useState<Phase>("ready");
  const [count, setCount] = useState(0);
  const [remaining, setRemaining] = useState(DURATION_MS);
  const [countdown, setCountdown] = useState(3);
  const [flash, setFlash] = useState(false);

  const countRef = useRef(0);
  const startedAt = useRef(0);
  const rafId = useRef<number | null>(null);
  const hardStop = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (rafId.current !== null) cancelAnimationFrame(rafId.current);
      if (hardStop.current) clearTimeout(hardStop.current);
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  /* ------------------------------------------------------------------ */
  /* Finishing                                                           */
  /* ------------------------------------------------------------------ */

  const finish = useCallback(() => {
    if (rafId.current !== null) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
    if (hardStop.current) {
      clearTimeout(hardStop.current);
      hardStop.current = null;
    }
    const total = countRef.current;
    setRemaining(0);
    setCount(total);
    setPhase("result");

    // A long buzz is the "that is the minute" signal she can feel without
    // looking up from the child.
    try {
      navigator.vibrate?.([120, 60, 120]);
    } catch {
      /* no vibrator, no problem */
    }

    void voice.speak(`${s("breathDone", lang)}۔ ${numberPhrase(total, "per_min", lang)}`);
  }, [voice, lang]);

  /* ------------------------------------------------------------------ */
  /* The minute                                                          */
  /* ------------------------------------------------------------------ */

  const beginCounting = useCallback(() => {
    countRef.current = 0;
    setCount(0);
    setRemaining(DURATION_MS);
    setPhase("counting");
    startedAt.current = performance.now();

    // The ring is redrawn from the clock on every frame, never from a count
    // of frames, which would drift on a cheap phone.
    function frame() {
      if (!alive.current) return;
      const left = Math.max(0, DURATION_MS - (performance.now() - startedAt.current));
      setRemaining(left);
      if (left <= 0) {
        finish();
        return;
      }
      rafId.current = requestAnimationFrame(frame);
    }

    // rAF drives the ring; the timeout is the AUTHORITY on when to stop, so
    // a throttled frame loop can never lengthen the minute.
    hardStop.current = setTimeout(finish, DURATION_MS);
    rafId.current = requestAnimationFrame(frame);
  }, [finish]);

  /* ------------------------------------------------------------------ */
  /* Ready and countdown                                                 */
  /* ------------------------------------------------------------------ */

  const startCountdown = useCallback(() => {
    setPhase("countdown");
    setCountdown(3);
  }, []);

  /**
   * Read the instruction aloud, then listen for "yes" so the minute can be
   * started without looking at the screen. The only taps this component
   * really needs are the breaths themselves, and those ARE the measurement.
   */
  const spokenReady = useRef(false);
  useEffect(() => {
    if (phase !== "ready" || spokenReady.current) return;
    spokenReady.current = true;
    void (async () => {
      const ready = await voice.confirm(`${s("breathHelp", lang)} ${s("breathReady", lang)}`);
      if (alive.current && ready === true) startCountdown();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(() => {
    if (phase !== "countdown") return;
    void voice.speak(countdown > 0 ? String(countdown) : s("breathGo", lang));
    const timer = setTimeout(() => {
      if (!alive.current) return;
      // ...3, 2, 1, "شروع" — then the minute starts.
      if (countdown > 0) setCountdown((c) => c - 1);
      else beginCounting();
    }, 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, countdown]);

  /* ------------------------------------------------------------------ */
  /* Tapping                                                             */
  /* ------------------------------------------------------------------ */

  const onBreath = () => {
    if (phase !== "counting") return;
    countRef.current += 1;
    setCount(countRef.current);

    try {
      navigator.vibrate?.(18);
    } catch {
      /* ignore */
    }

    // An instant background change, not a transition — this still reads when
    // prefers-reduced-motion has switched every animation off.
    setFlash(true);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => alive.current && setFlash(false), 140);
  };

  /* ------------------------------------------------------------------ */
  /* Views                                                               */
  /* ------------------------------------------------------------------ */

  if (phase === "ready") {
    return (
      <section className="flex flex-col gap-6">
        <h2 className="font-bold" style={{ fontSize: "2rem" }}>
          {s("breathTitle", lang)}
        </h2>

        <div
          className="card flex flex-col items-center gap-3 text-center"
          style={{ background: "var(--color-brand-wash)", borderColor: "var(--color-brand)" }}
        >
          <span aria-hidden="true" style={{ fontSize: 72, lineHeight: 1 }}>
            🫁
          </span>
          <p className="font-bold" style={{ fontSize: "1.5rem" }}>
            {s("breathHelp", lang)}
          </p>
        </div>

        <button type="button" onClick={startCountdown} className="tap tap-primary font-bold" style={{ minHeight: 128 }}>
          <span aria-hidden="true" style={{ fontSize: 44 }}>
            ▶
          </span>
          {s("breathStart", lang)}
        </button>
      </section>
    );
  }

  if (phase === "countdown") {
    return (
      <section className="flex flex-col items-center justify-center gap-4" style={{ minHeight: "60vh" }}>
        <p className="font-bold" style={{ fontSize: "1.5rem", color: "var(--color-ink-soft)" }}>
          {s("breathReady", lang)}
        </p>
        <p
          className={countdown > 0 ? "num font-bold" : "font-bold"}
          style={{
            fontSize: countdown > 0 ? "10rem" : "4rem",
            lineHeight: 1,
            color: "var(--color-brand)",
          }}
        >
          {countdown > 0 ? countdown : s("breathGo", lang)}
        </p>
      </section>
    );
  }

  if (phase === "counting") {
    const secondsLeft = Math.ceil(remaining / 1000);
    const fraction = remaining / DURATION_MS;
    const ringColor =
      secondsLeft <= 5
        ? "var(--color-emergency)"
        : secondsLeft <= 15
          ? "var(--color-refer)"
          : "var(--color-brand)";

    return (
      <button
        type="button"
        onClick={onBreath}
        aria-label={s("breathTapHere", lang)}
        className="relative flex w-full flex-1 flex-col items-center justify-center gap-5"
        style={{
          minHeight: "68vh",
          borderRadius: 28,
          border: `4px solid ${ringColor}`,
          background: flash ? "var(--color-brand-wash)" : "var(--color-card)",
          touchAction: "manipulation",
          padding: "1.5rem 1rem",
        }}
      >
        {/* Ring: time remaining, plus the live count in the middle. */}
        <span className="relative flex items-center justify-center" style={{ width: 300, height: 300 }}>
          <svg
            width="300"
            height="300"
            viewBox="0 0 300 300"
            aria-hidden="true"
            style={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }}
          >
            <circle
              cx="150"
              cy="150"
              r={RING_R}
              fill="none"
              stroke="var(--color-sunk)"
              strokeWidth="20"
            />
            <circle
              cx="150"
              cy="150"
              r={RING_R}
              fill="none"
              stroke={ringColor}
              strokeWidth="20"
              strokeLinecap="round"
              strokeDasharray={RING_C}
              strokeDashoffset={RING_C * (1 - fraction)}
            />
          </svg>

          {flash ? (
            <span
              key={count}
              aria-hidden="true"
              className="anim-tap-flash absolute"
              style={{
                width: 180,
                height: 180,
                borderRadius: "50%",
                background: ringColor,
              }}
            />
          ) : null}

          <span className="relative flex flex-col items-center">
            <span
              className="num font-bold"
              style={{ fontSize: "7rem", lineHeight: 1, color: "var(--color-ink)" }}
            >
              {count}
            </span>
            <span className="font-bold" style={{ fontSize: "1.25rem", color: "var(--color-ink-soft)" }}>
              {s("breathCounted", lang)}
            </span>
          </span>
        </span>

        <span className="flex flex-col items-center gap-1">
          <span className="num font-bold" style={{ fontSize: "2.5rem", color: ringColor }}>
            {secondsLeft}
          </span>
          <span className="font-bold" style={{ fontSize: "1.25rem", color: "var(--color-ink-soft)" }}>
            {s("breathSecondsLeft", lang)}
          </span>
        </span>

        <span className="font-bold" style={{ fontSize: "1.5rem" }}>
          👆 {s("breathTapHere", lang)}
        </span>
      </button>
    );
  }

  /* result */
  const tooFew = count < 10;

  return (
    <section className="flex flex-col gap-5">
      <h2 className="font-bold" style={{ fontSize: "1.75rem" }}>
        {s("breathDone", lang)}
      </h2>

      <div
        className="card flex flex-col items-center gap-1"
        style={{
          background: tooFew ? "var(--color-offline-wash)" : "var(--color-brand-wash)",
          borderColor: tooFew ? "var(--color-offline)" : "var(--color-brand)",
        }}
      >
        <p className="num font-bold" style={{ fontSize: "5.5rem", lineHeight: 1.05 }}>
          {fmtNum(count)}
        </p>
        <p className="font-bold" style={{ fontSize: "1.5rem", color: "var(--color-ink-soft)" }}>
          {s("breathResult", lang)}
        </p>
        {tooFew ? (
          <p className="font-bold" style={{ fontSize: "1.125rem", color: "var(--color-offline)" }}>
            ⚠️ {s("breathTooFew", lang)}
          </p>
        ) : null}
      </div>

      {!tooFew ? (
        <button type="button" onClick={() => onDone(count)} className="tap tap-primary font-bold">
          <span aria-hidden="true" style={{ fontSize: 34 }}>
            ✓
          </span>
          {s("breathAccept", lang)}
        </button>
      ) : null}

      <button
        type="button"
        onClick={() => {
          spokenReady.current = false;
          setPhase("ready");
          setCount(0);
          countRef.current = 0;
          setRemaining(DURATION_MS);
        }}
        className={tooFew ? "tap tap-primary font-bold" : "tap tap-ghost font-bold"}
        style={{ minHeight: 84, fontSize: "1.5rem" }}
      >
        <span aria-hidden="true" style={{ fontSize: 30 }}>
          🔁
        </span>
        {s("breathAgain", lang)}
      </button>

      {tooFew ? (
        <button
          type="button"
          onClick={() => onDone(count)}
          className="tap tap-ghost"
          style={{ fontSize: "1.125rem" }}
        >
          <span aria-hidden="true" style={{ fontSize: 24 }}>
            ✓
          </span>
          {s("breathAccept", lang)}
        </button>
      ) : null}
    </section>
  );
}
