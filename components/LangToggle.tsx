"use client";

/**
 * Sindhi / Urdu. There is no English option, and there never will be.
 *
 * Sindhi sits first because this is a Sindh province deployment. Each pill is
 * written in its OWN language, so the choice is legible without knowing the
 * other one.
 */

import type { Lang } from "@/lib/types";
import { LANG_ORDER, t } from "@/lib/i18n";
import { useLang } from "./LangProvider";

const OWN_NAME: Record<Lang, string> = {
  sd: t.langSindhi.sd,
  ur: t.langUrdu.ur,
};

export function LangToggle({ compact = false }: { compact?: boolean }) {
  const { lang, setLang } = useLang();

  return (
    <div
      role="radiogroup"
      aria-label={t.langLabel[lang]}
      className="flex gap-2"
      style={{ flexDirection: "row" }}
    >
      {LANG_ORDER.map((option) => {
        const active = option === lang;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setLang(option)}
            className="tap justify-center font-bold"
            style={{
              minHeight: 64,
              minWidth: compact ? 92 : 120,
              width: "auto",
              paddingInline: compact ? 14 : 22,
              fontSize: "1.375rem",
              background: active ? "var(--color-ink)" : "var(--color-card)",
              color: active ? "#ffffff" : "var(--color-ink)",
              borderColor: "var(--color-ink)",
            }}
          >
            {active ? (
              <span aria-hidden="true" style={{ fontSize: 22 }}>
                ✓
              </span>
            ) : null}
            {OWN_NAME[option]}
          </button>
        );
      })}
    </div>
  );
}
