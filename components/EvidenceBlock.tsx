"use client";

/**
 * The Lady Health Supervisor's record.
 *
 * In the LHW Program the LHS does supervisory visits and checks her workers'
 * paper registers by hand. This block is what REPLACES that register page, so
 * it is written for her, not for an administrator and not for a server log:
 *
 *   - every number, with how it was captured and how sure the device was
 *   - the threshold each number was compared against, and which comparison
 *     the decision actually turned on
 *   - every question and the answer given, and whether it was spoken or tapped
 *   - the named rule the decision came from
 *   - confirmation that the evidence photo is saved on the phone
 *
 * The test it has to pass: the LHS can decide whether the referral was
 * correct without having been in the room.
 */

import { useState } from "react";
import type { Guidance, Lang, Question, Visit } from "@/lib/types";
import {
  clockWords,
  d,
  fmtNum,
  s,
  SOURCE_ICON,
  SOURCE_LABEL,
  unitLabel,
  type Dict,
} from "@/lib/i18n";
import { useLang } from "./LangProvider";

/** Structurally the FieldProfile fields this block names. */
export interface EvidenceProfile {
  lhw: { name: Dict; code: string };
  lhs: { name: Dict; code: string };
  unionCouncil?: Dict;
  district?: Dict;
  programme?: Dict;
}

export interface EvidenceBlockProps {
  visit: Visit;
  guidance: Guidance | null;
  /** The questions actually asked, so answers read as sentences. */
  questions?: Question[];
  profile?: EvidenceProfile | null;
  defaultOpen?: boolean;
}

function Row({
  label,
  children,
  decisive,
}: {
  label: string;
  children: React.ReactNode;
  decisive?: boolean;
}) {
  return (
    <div
      className="flex items-start justify-between gap-3"
      style={{
        padding: "0.7rem 0.85rem",
        borderRadius: 14,
        background: decisive ? "var(--color-emergency-wash)" : "var(--color-sunk)",
        border: decisive ? "3px solid var(--color-emergency)" : "2px solid var(--color-line)",
      }}
    >
      <span style={{ fontSize: "1.0625rem", color: "var(--color-ink-soft)" }}>{label}</span>
      <span
        className="font-bold"
        style={{
          fontSize: "1.25rem",
          color: decisive ? "var(--color-emergency)" : "var(--color-ink)",
          textAlign: "end",
        }}
      >
        {children}
      </span>
    </div>
  );
}

function SectionTitle({ icon, text }: { icon: string; text: string }) {
  return (
    <h4
      className="flex items-center gap-2 font-bold"
      style={{ fontSize: "1.25rem", marginTop: "0.4rem" }}
    >
      <span aria-hidden="true">{icon}</span>
      {text}
    </h4>
  );
}

function answerWords(
  visitAnswerValue: boolean | string | number,
  optionId: string,
  question: Question | undefined,
  lang: Lang,
): string {
  const option = question?.options.find((o) => o.id === optionId);
  if (option) return d(option.label, lang);
  if (visitAnswerValue === true) return s("yes", lang);
  if (visitAnswerValue === false) return s("no", lang);
  return String(visitAnswerValue);
}

export function EvidenceBlock({
  visit,
  guidance,
  questions = [],
  profile,
  defaultOpen = false,
}: EvidenceBlockProps) {
  const { lang } = useLang();
  const [open, setOpen] = useState(defaultOpen);

  const byId = new Map(questions.map((q) => [q.id, q]));
  const photoIds = Array.from(
    new Set(
      [...visit.readings.map((r) => r.photoId), visit.deferred?.photoId].filter(
        (x): x is string => !!x,
      ),
    ),
  );

  return (
    <section
      className="card"
      style={{ background: "var(--color-card)", borderColor: "var(--color-ink)" }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="tap"
        style={{
          border: "none",
          background: "transparent",
          padding: 0,
          minHeight: 64,
          alignItems: "flex-start",
        }}
      >
        <span aria-hidden="true" className="shrink-0" style={{ fontSize: 34 }}>
          📋
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start">
          <span className="font-bold" style={{ fontSize: "1.3125rem", textAlign: "start" }}>
            {s("evidenceTitle", lang)}
          </span>
          <span style={{ fontSize: "1rem", color: "var(--color-ink-soft)", textAlign: "start" }}>
            {s("evidenceSub", lang)}
          </span>
        </span>
        <span aria-hidden="true" className="shrink-0 font-bold" style={{ fontSize: 26 }}>
          {open ? "▲" : "▼"}
        </span>
      </button>

      {!open ? null : (
        <div className="mt-4 flex flex-col gap-2.5">
          {/* 1. The arithmetic the decision rested on. */}
          {guidance && guidance.evidence.length > 0 ? (
            <>
              <SectionTitle icon="🧮" text={s("evCompare", lang)} />
              {guidance.evidence.map((line, i) => (
                <div key={i} className="flex flex-col gap-1">
                  <Row label={d(line.label, lang)} decisive={line.decisive}>
                    <span className="num">{line.value}</span>
                  </Row>
                  {line.decisive ? (
                    <p
                      className="font-bold"
                      style={{ fontSize: "1rem", color: "var(--color-emergency)" }}
                    >
                      ← {s("evDecisive", lang)}
                    </p>
                  ) : null}
                </div>
              ))}
            </>
          ) : null}

          {/* 2. Every number, and how it got there. */}
          {visit.readings.length > 0 ? (
            <>
              <SectionTitle icon="📐" text={s("evMeasured", lang)} />
              {visit.readings.map((r) => (
                <div
                  key={r.key}
                  style={{
                    padding: "0.7rem 0.85rem",
                    borderRadius: 14,
                    background: "var(--color-sunk)",
                    border: "2px solid var(--color-line)",
                  }}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="num" style={{ fontSize: "0.95rem", color: "var(--color-ink-soft)" }}>
                      {r.key}
                    </span>
                    <span className="font-bold" style={{ fontSize: "1.5rem" }}>
                      <span className="num">{fmtNum(r.value)}</span> {unitLabel(r.unit, lang)}
                    </span>
                  </div>
                  <div
                    className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1"
                    style={{ fontSize: "1rem", color: "var(--color-ink-soft)" }}
                  >
                    <span>
                      <span aria-hidden="true">{SOURCE_ICON[r.source]}</span>{" "}
                      {s("evHow", lang)}: {d(SOURCE_LABEL[r.source], lang)}
                    </span>
                    {typeof r.confidence === "number" ? (
                      <span>
                        {s("evConfidence", lang)}:{" "}
                        <span className="num">{Math.round(r.confidence * 100)}%</span>
                      </span>
                    ) : null}
                    {r.photoId ? <span>📷 {s("evPhotoSaved", lang)}</span> : null}
                    <span className="num">{clockWords(r.at)}</span>
                  </div>
                </div>
              ))}
            </>
          ) : null}

          {/* 3. Every answer, and whether it was spoken or tapped. */}
          {visit.answers.length > 0 ? (
            <>
              <SectionTitle icon="💬" text={s("evAnswers", lang)} />
              {visit.answers.map((a) => {
                const q = byId.get(a.questionId);
                return (
                  <div
                    key={a.questionId}
                    style={{
                      padding: "0.7rem 0.85rem",
                      borderRadius: 14,
                      background: "var(--color-sunk)",
                      border: "2px solid var(--color-line)",
                    }}
                  >
                    <p style={{ fontSize: "1.0625rem", color: "var(--color-ink-soft)" }}>
                      {q ? d(q.prompt, lang) : <span className="num">{a.questionId}</span>}
                    </p>
                    <p className="font-bold" style={{ fontSize: "1.25rem" }}>
                      {q?.dangerSign && a.value === true ? (
                        <span aria-hidden="true">⚠️ </span>
                      ) : null}
                      {answerWords(a.value, a.optionId, q, lang)}{" "}
                      <span style={{ fontSize: "1rem", color: "var(--color-ink-soft)" }}>
                        ({a.viaVoice ? s("viaVoice", lang) : s("viaTap", lang)})
                      </span>
                    </p>
                  </div>
                );
              })}
            </>
          ) : null}

          {/* 4. The named rule. */}
          {guidance ? (
            <>
              <SectionTitle icon="📖" text={s("evRule", lang)} />
              <p
                className="font-bold"
                style={{
                  fontSize: "1.1875rem",
                  padding: "0.7rem 0.85rem",
                  borderRadius: 14,
                  background: "var(--color-brand-wash)",
                  border: "2px solid var(--color-brand)",
                  color: "var(--color-brand-deep)",
                }}
              >
                {d(guidance.rule, lang)}
              </p>
            </>
          ) : null}

          {/* 5. The photo, and any deferral. */}
          <SectionTitle icon="📷" text={s("evPhotoTitle", lang)} />
          <p
            className="font-bold"
            style={{
              fontSize: "1.1875rem",
              padding: "0.7rem 0.85rem",
              borderRadius: 14,
              background: photoIds.length > 0 ? "var(--color-treat-wash)" : "var(--color-sunk)",
              border: `2px solid ${
                photoIds.length > 0 ? "var(--color-treat)" : "var(--color-line)"
              }`,
              color: photoIds.length > 0 ? "var(--color-treat)" : "var(--color-ink-soft)",
            }}
          >
            {photoIds.length > 0 ? (
              <>
                ✓ <span className="num">{photoIds.length}</span> {s("evPhotoSaved", lang)}
              </>
            ) : (
              s("evPhotoNone", lang)
            )}
          </p>
          {visit.deferred ? (
            <div
              style={{
                padding: "0.7rem 0.85rem",
                borderRadius: 14,
                background: "var(--color-offline-wash)",
                border: "3px solid var(--color-offline)",
              }}
            >
              <p className="font-bold" style={{ fontSize: "1.1875rem", color: "var(--color-offline)" }}>
                ⏳ {s("evDeferred", lang)}
              </p>
              <p style={{ fontSize: "1rem" }}>{visit.deferred.reason}</p>
            </div>
          ) : null}

          {/* 6. What she heard, verbatim. */}
          {visit.transcript ? (
            <>
              <SectionTitle icon="🗣" text={s("evTranscript", lang)} />
              <p
                style={{
                  fontSize: "1.0625rem",
                  padding: "0.7rem 0.85rem",
                  borderRadius: 14,
                  background: "var(--color-sunk)",
                  border: "2px solid var(--color-line)",
                }}
              >
                {visit.transcript}
              </p>
            </>
          ) : null}

          {/* 7. Who, where, when. */}
          <SectionTitle icon="🧾" text={s("evVisitId", lang)} />
          <Row label={s("evVisitId", lang)}>
            <span className="num" style={{ fontSize: "0.95rem" }}>
              {visit.id}
            </span>
          </Row>
          <Row label={s("evLhw", lang)}>
            {profile ? d(profile.lhw.name, lang) : ""}{" "}
            <span className="num" style={{ fontSize: "0.95rem" }}>
              {profile?.lhw.code ?? visit.lhwId}
            </span>
          </Row>
          {profile ? (
            <Row label={s("evLhs", lang)}>
              {d(profile.lhs.name, lang)}{" "}
              <span className="num" style={{ fontSize: "0.95rem" }}>
                {profile.lhs.code}
              </span>
            </Row>
          ) : null}
          <Row label={s("evStarted", lang)}>
            <span className="num">{clockWords(visit.startedAt)}</span>
          </Row>
          <Row label={s("evCompleted", lang)}>
            <span className="num">{clockWords(visit.completedAt)}</span>
          </Row>

          <p
            className="font-bold"
            style={{
              marginTop: "0.5rem",
              fontSize: "1.0625rem",
              color: "var(--color-brand-deep)",
            }}
          >
            {s("evVerifyNote", lang)}
          </p>
        </div>
      )}
    </section>
  );
}
