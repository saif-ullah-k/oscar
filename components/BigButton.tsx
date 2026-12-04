"use client";

/**
 * The only button shape in the app.
 *
 * Every variant is at least 64px tall (the `.tap` class in globals.css sets
 * that floor) and every one carries an icon as well as words, because the
 * words may not be read.
 */

import type { ReactNode } from "react";

export type ButtonTone = "primary" | "ghost" | "danger" | "plain";

export interface BigButtonProps {
  label: string;
  /** Second line, smaller but still never thin grey. */
  sub?: string;
  /** An emoji or glyph. Meaning must survive without the label. */
  icon?: ReactNode;
  tone?: ButtonTone;
  onClick?: () => void;
  disabled?: boolean;
  /** Taller still — use for the single most important action on a screen. */
  huge?: boolean;
  className?: string;
  /** Spoken label for assistive tech when the visible label is an icon. */
  ariaLabel?: string;
}

const TONE_CLASS: Record<ButtonTone, string> = {
  primary: "tap tap-primary",
  ghost: "tap tap-ghost",
  danger: "tap tap-danger",
  plain: "tap",
};

export function BigButton({
  label,
  sub,
  icon,
  tone = "plain",
  onClick,
  disabled,
  huge,
  className = "",
  ariaLabel,
}: BigButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel ?? label}
      className={`${TONE_CLASS[tone]} ${className}`}
      style={{
        minHeight: huge ? 128 : undefined,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {icon ? (
        <span aria-hidden="true" className="shrink-0 leading-none" style={{ fontSize: huge ? 44 : 32 }}>
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-col items-start">
        <span className="font-bold">{label}</span>
        {sub ? <span style={{ fontSize: "1rem", opacity: 0.9 }}>{sub}</span> : null}
      </span>
    </button>
  );
}
