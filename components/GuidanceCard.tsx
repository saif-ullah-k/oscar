"use client";

/**
 * The decision, and what to do about it.
 *
 * Two things dominate this screen, in this order:
 *
 *   1. The single instruction (`headline`).
 *   2. WHERE TO SEND HER, by facility tier.
 *
 * The second is why this component is styled the way it is. The Health
 * Department of Sindh runs three tiers — primary (BHU, dispensary, MCH
 * centre), secondary (RHC with C-EmONC, DHQ hospital) and tertiary (teaching
 * hospital) — and sending an obstetric or newborn emergency to a plain BHU
 * that has no C-EmONC is the exact failure this app exists to prevent. So the
 * tier is computed from the protocol's `referTo` AND from the severity, and
 * if the severity demands more than the text named, the tier is escalated and
 * the escalation is said out loud.
 *
 * Everything on this screen can be heard instead of read.
 */

import { useState } from "react";
import type { CaseKind, Guidance, Question, Visit } from "@/lib/types";
import {
  d,
  resolveDestination,
  s,
  SEVERITY_COLOR,
  SEVERITY_ICON,
  SEVERITY_LABEL,
  sn,
  TIER_META,
  type Dict,
  type FacilityTier,
} from "@/lib/i18n";
import type { VoiceController } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";
import { EvidenceBlock, type EvidenceProfile } from "./EvidenceBlock";

/** Structurally lib/store/seed's FacilityRef. */
export interface DestFacility {
  tier: "BHU" | "RHC" | "DHQ";
  name: Dict;
  cemonc?: boolean;
  travel?: Dict;
}

export interface GuidanceCardProps {
  guidance: Guidance;
  visit: Visit;
  kind: CaseKind;
  voice: VoiceController;
  /** Her actual facilities, from the field profile. */
  facilities?: DestFacility[];
  questions?: Question[];
  profile?: EvidenceProfile | null;
  onFinish: () => void;
  saving?: boolean;
}

/**
 * The real building for a tier. Obstetric and newborn emergencies go to the
 * RHC that has C-EmONC in preference to the DHQ, because that is the one
 * equipped for them.
 */
function pickFacility(
  tier: FacilityTier,
  kind: CaseKind,
  facilities: DestFacility[],
): DestFacility | null {
  const find = (t: DestFacility["tier"]) => facilities.find((f) => f.tier === t) ?? null;
  if (tier === "primary") return find("BHU");
  if (tier === "tertiary") return find("DHQ") ?? find("RHC");
  const obstetric = kind === "pregnancy" || kind === "newborn";
  const cemonc = facilities.find((f) => f.cemonc) ?? null;
  return obstetric ? (cemonc ?? find("RHC") ?? find("DHQ")) : (find("DHQ") ?? cemonc ?? find("RHC"));
}

export function GuidanceCard({
  guidance,
  visit,
  kind,
  voice,
  facilities = [],
  questions = [],
  profile,
  onFinish,
  saving,
}: GuidanceCardProps) {
  const { lang } = useLang();
  const [ticked, setTicked] = useState<Set<number>>(new Set());

  const sev = SEVERITY_COLOR[guidance.severity];
  const dest = resolveDestination(guidance.referTo, guidance.severity);
  const tier = TIER_META[dest.tier];
  const facility = pickFacility(dest.tier, kind, facilities);
  const urgentDest = guidance.severity === "emergency" || guidance.severity === "refer";

  /* ---------------- spoken paths ---------------- */

  const destinationSentence = [
    s("referToTitle", lang),
    d(tier.name, lang),
    facility ? d(facility.name, lang) : d(dest.named, lang),
    facility?.travel ? d(facility.travel, lang) : "",
    dest.escalated ? s("tierEscalated", lang) : "",
  ]
    .filter(Boolean)
    .join("، ");

  const followUpSentence =
    guidance.followUpDays === null
      ? s("noFollowUp", lang)
      : sn("followUpInDays", lang, guidance.followUpDays);

  /** Read the whole decision to the worker, in order. */
  const speakAll = async () => {
    await voice.speak(d(guidance.title, lang));
    await voice.speak(d(guidance.headline, lang));
    for (const action of guidance.actions) {
      await voice.speak(
        action.urgent ? `${s("urgentTag", lang)}۔ ${d(action.text, lang)}` : d(action.text, lang),
      );
    }
    if (urgentDest || dest.named) await voice.speak(destinationSentence);
    await voice.speak(followUpSentence);
  };

  /**
   * Read the plan to the MOTHER. Instructions only — no classification name,
   * no arithmetic, no rule reference. Where to go, what to do, when to come
   * back, in that order, because that is how you brief a mother.
   */
  const speakToMother = async () => {
    await voice.speak(d(guidance.headline, lang));
    if (urgentDest || dest.named) await voice.speak(destinationSentence);
    for (const action of guidance.actions) {
      await voice.speak(d(action.text, lang));
    }
    await voice.speak(followUpSentence);
  };

  /* ---------------- view ---------------- */

  return (
    <section className="flex flex-col gap-4">
      {/* The classification, as a full-width severity band. */}
      <div
        className="flex items-center gap-3"
        style={{
          background: sev.bg,
          color: sev.fg,
          borderRadius: 20,
          padding: "1rem 1.1rem",
          border: `3px solid ${sev.bg}`,
        }}
      >
        <span aria-hidden="true" style={{ fontSize: 44, lineHeight: 1 }}>
          {SEVERITY_ICON[guidance.severity]}
        </span>
        <div className="min-w-0">
          <p style={{ fontSize: "1.0625rem", opacity: 0.95 }}>
            {d(SEVERITY_LABEL[guidance.severity], lang)}
          </p>
          <h2 className="font-bold" style={{ fontSize: "1.75rem" }}>
            {d(guidance.title, lang)}
          </h2>
        </div>
      </div>

      {/* The single instruction, the largest text on the screen. */}
      <div
        className="card"
        style={{ background: sev.wash, borderColor: sev.bg }}
      >
        <p className="font-bold" style={{ fontSize: "2.25rem", color: sev.bg }}>
          {d(guidance.headline, lang)}
        </p>
      </div>

      {/* The arithmetic, plainly, at a glance: the comparison the decision
          turned on. The full table is in the supervisor record below. */}
      {guidance.evidence.length > 0 ? (
        <div className="flex flex-col gap-2">
          {guidance.evidence.map((line, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-3"
              style={{
                borderRadius: 16,
                padding: "0.75rem 0.9rem",
                background: line.decisive ? "var(--color-card)" : "var(--color-sunk)",
                border: line.decisive
                  ? "4px solid var(--color-ink)"
                  : "2px solid var(--color-line)",
              }}
            >
              <span
                className="font-bold"
                style={{
                  fontSize: line.decisive ? "1.25rem" : "1.0625rem",
                  color: line.decisive ? "var(--color-ink)" : "var(--color-ink-soft)",
                }}
              >
                {line.decisive ? "👉 " : ""}
                {d(line.label, lang)}
              </span>
              <span
                className="num font-bold"
                style={{ fontSize: line.decisive ? "1.75rem" : "1.25rem" }}
              >
                {line.value}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {/* WHERE. Visually dominant whenever she has to send someone. */}
      {urgentDest || dest.named ? (
        <div
          className="card"
          style={{
            background: urgentDest ? tier.bg : tier.wash,
            color: urgentDest ? tier.fg : "var(--color-ink)",
            borderColor: tier.bg,
            borderWidth: urgentDest ? 5 : 3,
          }}
        >
          <p
            className="flex items-center gap-2 font-bold"
            style={{ fontSize: "1.0625rem", opacity: 0.95 }}
          >
            <span aria-hidden="true" style={{ fontSize: 24 }}>
              📍
            </span>
            {s("referToTitle", lang)}
          </p>

          <p
            className="mt-1 flex items-center gap-3 font-bold"
            style={{ fontSize: urgentDest ? "1.875rem" : "1.5rem" }}
          >
            <span aria-hidden="true" style={{ fontSize: 42, lineHeight: 1 }}>
              {tier.icon}
            </span>
            {d(tier.name, lang)}
          </p>

          {/* The building she actually walks to, and how far. */}
          {facility ? (
            <p className="mt-1 font-bold" style={{ fontSize: "1.375rem" }}>
              {d(facility.name, lang)}
              {facility.travel ? (
                <span style={{ fontSize: "1.0625rem", opacity: 0.9 }}>
                  {" · "}
                  {d(facility.travel, lang)}
                </span>
              ) : null}
            </p>
          ) : dest.named ? (
            <p className="mt-1 font-bold" style={{ fontSize: "1.375rem" }}>
              {d(dest.named, lang)}
            </p>
          ) : null}

          <p className="mt-1" style={{ fontSize: "1.0625rem", opacity: 0.92 }}>
            {d(tier.where, lang)} — {d(tier.use, lang)}
          </p>

          {/* Said plainly when severity forced a higher tier than the text. */}
          {dest.escalated ? (
            <p
              className="mt-2 flex items-center gap-2 font-bold"
              style={{
                background: "#ffffff",
                color: "var(--color-emergency)",
                border: "3px solid var(--color-emergency)",
                borderRadius: 14,
                padding: "0.6rem 0.8rem",
                fontSize: "1.1875rem",
              }}
            >
              <span aria-hidden="true" style={{ fontSize: 26 }}>
                ⚠️
              </span>
              {s("tierEscalated", lang)}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* The numbered checklist. Urgent items dominate. */}
      <h3 className="font-bold" style={{ fontSize: "1.5rem", marginTop: "0.25rem" }}>
        {s("actionsTitle", lang)}
      </h3>

      <ol className="flex list-none flex-col gap-3" style={{ padding: 0, margin: 0 }}>
        {guidance.actions.map((action, i) => {
          const done = ticked.has(i);
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => {
                  setTicked((prev) => {
                    const next = new Set(prev);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    return next;
                  });
                  void voice.speak(d(action.text, lang));
                }}
                aria-pressed={done}
                className="tap font-bold"
                style={{
                  minHeight: action.urgent ? 104 : 84,
                  alignItems: "flex-start",
                  paddingBlock: "0.9rem",
                  fontSize: action.urgent ? "1.5rem" : "1.25rem",
                  background: action.urgent ? "var(--color-emergency)" : "var(--color-card)",
                  color: action.urgent ? "#ffffff" : "var(--color-ink)",
                  borderColor: action.urgent ? "#6d000a" : "var(--color-ink)",
                  borderWidth: action.urgent ? 5 : 3,
                  opacity: done ? 0.62 : 1,
                }}
              >
                <span
                  aria-hidden="true"
                  className="num flex shrink-0 items-center justify-center font-bold"
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 14,
                    fontSize: 26,
                    background: action.urgent ? "#ffffff" : "var(--color-ink)",
                    color: action.urgent ? "var(--color-emergency)" : "#ffffff",
                  }}
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className="flex min-w-0 flex-col items-start gap-1">
                  {action.urgent ? (
                    <span
                      className="font-bold"
                      style={{
                        fontSize: "1rem",
                        background: "#ffffff",
                        color: "var(--color-emergency)",
                        borderRadius: 999,
                        padding: "0.1rem 0.6rem",
                      }}
                    >
                      ⚠️ {s("urgentTag", lang)}
                    </span>
                  ) : null}
                  <span style={{ textAlign: "start" }}>{d(action.text, lang)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {/* Follow-up. */}
      <div
        className="card flex items-center gap-3"
        style={{ background: "var(--color-sunk)", borderColor: "var(--color-ink-soft)" }}
      >
        <span aria-hidden="true" style={{ fontSize: 34 }}>
          📅
        </span>
        <div>
          <p style={{ fontSize: "1.0625rem", color: "var(--color-ink-soft)" }}>
            {s("followUpTitle", lang)}
          </p>
          <p className="font-bold" style={{ fontSize: "1.375rem" }}>
            {followUpSentence}
          </p>
        </div>
      </div>

      {/* The two spoken paths. */}
      <button
        type="button"
        onClick={() => void speakAll()}
        className="tap font-bold"
        style={{
          minHeight: 84,
          fontSize: "1.5rem",
          background: "var(--color-speak-wash)",
          borderColor: "var(--color-speak)",
          color: "var(--color-speak)",
        }}
      >
        <span aria-hidden="true" style={{ fontSize: 32 }}>
          🔊
        </span>
        {s("speakAll", lang)}
      </button>

      <button
        type="button"
        onClick={() => void speakToMother()}
        className="tap font-bold"
        style={{
          minHeight: 96,
          fontSize: "1.5rem",
          background: "var(--color-brand-wash)",
          borderColor: "var(--color-brand)",
          color: "var(--color-brand-deep)",
        }}
      >
        <span aria-hidden="true" style={{ fontSize: 36 }}>
          👩‍👦
        </span>
        {s("speakToMother", lang)}
      </button>

      {/* The supervisor's record — the arithmetic in full. */}
      <EvidenceBlock
        visit={visit}
        guidance={guidance}
        questions={questions}
        profile={profile}
        defaultOpen
      />

      <button
        type="button"
        onClick={onFinish}
        disabled={saving}
        className="tap tap-primary font-bold"
        style={{ minHeight: 112, opacity: saving ? 0.6 : 1 }}
      >
        <span aria-hidden="true" style={{ fontSize: 40 }}>
          {saving ? "⏳" : "💾"}
        </span>
        {s("finishVisit", lang)}
      </button>
    </section>
  );
}
