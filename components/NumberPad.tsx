"use client";

/**
 * The tap path for a number.
 *
 * Latin digits, because that is what is printed on a MUAC tape, a weighing
 * scale and an EPI card, and what she already reads on those. Keys are 76px
 * and spaced, so a thumb on a cheap 5-inch screen does not fat-finger a 7
 * into a 4 — this is clinical data.
 */

import { s } from "@/lib/i18n";
import { useLang } from "./LangProvider";

export interface NumberPadProps {
  value: string;
  onChange: (next: string) => void;
  allowDecimal?: boolean;
  disabled?: boolean;
}

export function NumberPad({ value, onChange, allowDecimal = true, disabled }: NumberPadProps) {
  const { lang } = useLang();

  const push = (ch: string) => {
    if (disabled) return;
    if (ch === "." ) {
      if (!allowDecimal || value.includes(".")) return;
      onChange((value || "0") + ".");
      return;
    }
    // Four characters is more than any reading in the LHW kit needs.
    if (value.replace(".", "").length >= 4) return;
    onChange(value === "0" ? ch : value + ch);
  };

  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

  return (
    <div className="flex flex-col gap-2.5" dir="ltr">
      <div className="grid grid-cols-3 gap-2.5">
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => push(k)}
            disabled={disabled}
            className="num tap justify-center font-bold"
            style={{ minHeight: 76, fontSize: "2rem", paddingInline: 0 }}
          >
            {k}
          </button>
        ))}

        <button
          type="button"
          onClick={() => push(".")}
          disabled={disabled || !allowDecimal}
          aria-label="."
          className="num tap justify-center font-bold"
          style={{
            minHeight: 76,
            fontSize: "2rem",
            paddingInline: 0,
            opacity: allowDecimal ? 1 : 0.3,
          }}
        >
          .
        </button>

        <button
          type="button"
          onClick={() => push("0")}
          disabled={disabled}
          className="num tap justify-center font-bold"
          style={{ minHeight: 76, fontSize: "2rem", paddingInline: 0 }}
        >
          0
        </button>

        <button
          type="button"
          onClick={() => !disabled && onChange(value.slice(0, -1))}
          disabled={disabled}
          aria-label={s("numberClear", lang)}
          className="tap justify-center font-bold"
          style={{
            minHeight: 76,
            fontSize: "1.75rem",
            paddingInline: 0,
            background: "var(--color-sunk)",
            borderColor: "var(--color-ink)",
          }}
        >
          <span aria-hidden="true">⌫</span>
        </button>
      </div>
    </div>
  );
}
