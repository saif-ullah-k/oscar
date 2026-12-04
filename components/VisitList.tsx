"use client";

/**
 * Today's register.
 *
 * Each row says who, which household, how old, and where the visit stands —
 * the four things she needs to know which house to walk to next. The case
 * icon and its colour do the identifying, so the row is scannable without
 * reading the name.
 */

import type { Lang, Visit } from "@/lib/types";
import { CASE_COLOR, CASE_ICON, CASE_LABEL, d, s, sn } from "@/lib/i18n";
import { useLang } from "./LangProvider";
import { StatusChip } from "./StatusChip";

export interface VisitListProps {
  visits: Visit[];
  loading?: boolean;
}

function ageWords(visit: Visit, lang: Lang): string | null {
  if (typeof visit.gestationWeeks === "number") {
    return sn("weeksPregnant", lang, visit.gestationWeeks);
  }
  if (typeof visit.ageMonths === "number") {
    return sn("monthsOld", lang, visit.ageMonths);
  }
  return null;
}

export function VisitList({ visits, loading }: VisitListProps) {
  const { lang } = useLang();

  if (loading) {
    return (
      <p className="font-bold" style={{ fontSize: "1.25rem", color: "var(--color-ink-soft)" }}>
        {s("loading", lang)}
      </p>
    );
  }

  if (visits.length === 0) {
    return (
      <div
        className="card flex flex-col items-center gap-2 text-center"
        style={{ background: "var(--color-sunk)", borderColor: "var(--color-line)" }}
      >
        <span aria-hidden="true" style={{ fontSize: 48 }}>
          🏘
        </span>
        <p className="font-bold" style={{ fontSize: "1.375rem" }}>
          {s("noVisits", lang)}
        </p>
      </div>
    );
  }

  return (
    <ul className="flex list-none flex-col gap-3" style={{ padding: 0, margin: 0 }}>
      {visits.map((visit) => {
        const colour = CASE_COLOR[visit.kind];
        const age = ageWords(visit, lang);
        return (
          <li
            key={visit.id}
            className="card flex items-start gap-3"
            style={{ padding: "0.9rem 1rem", borderColor: "var(--color-ink)" }}
          >
            <span
              aria-hidden="true"
              className="flex shrink-0 items-center justify-center"
              style={{
                width: 60,
                height: 60,
                borderRadius: 18,
                background: colour.bg,
                border: `3px solid ${colour.fg}`,
                fontSize: 32,
                lineHeight: 1,
              }}
            >
              {CASE_ICON[visit.kind]}
            </span>

            {/* The name gets the whole remaining width. The status chip sits
                BELOW it rather than beside it, because at 360px a chip in the
                same row squeezes a two-word Sindhi name onto three lines. */}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="font-bold" style={{ fontSize: "1.375rem", lineHeight: 1.5 }}>
                {visit.patientName || d(CASE_LABEL[visit.kind], lang)}
              </p>
              <p
                className="flex flex-wrap items-center gap-x-3"
                style={{ fontSize: "1.0625rem", color: "var(--color-ink-soft)", lineHeight: 1.6 }}
              >
                {visit.household ? (
                  <span className="whitespace-nowrap">
                    {s("household", lang)} <span className="num">{visit.household}</span>
                  </span>
                ) : null}
                {age ? <span className="whitespace-nowrap">{age}</span> : null}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="font-bold"
                  style={{ color: colour.fg, fontSize: "1.0625rem", lineHeight: 1.6 }}
                >
                  {d(CASE_LABEL[visit.kind], lang)}
                </span>
                <StatusChip visit={visit} />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
