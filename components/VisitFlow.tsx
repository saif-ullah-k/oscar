"use client";

/**
 * The visit, start to finish.
 *
 * intake (she speaks freely) -> adaptive questions from
 * FLOWS[kind].nextQuestions -> required readings -> classify() -> guidance.
 *
 * Exactly one decision is on screen at any moment. Every stage speaks its own
 * prompt on arrival and accepts a spoken answer, and every stage also has its
 * controls visible, so the whole visit is completable by voice alone OR by
 * tapping alone. Nothing here decides anything clinical: the question set and
 * the classification both come from lib/protocol.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CaseKind } from "@/lib/types";
import { CASE_LABEL, d, s } from "@/lib/i18n";
import { useVisitFlow, type Requirement } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";
import { BreathCounter } from "./BreathCounter";
import { EvidenceBlock } from "./EvidenceBlock";
import { GuidanceCard } from "./GuidanceCard";
import { MicButton } from "./MicButton";
import { NumberConfirm } from "./NumberConfirm";
import { QuestionCard } from "./QuestionCard";
import { TapeReader } from "./TapeReader";
import { VoiceBar } from "./VoiceBar";

/**
 * Plausibility bounds for DATA ENTRY only — they reject a typo like 115 for
 * 11.5. They are NOT clinical thresholds; every threshold lives in
 * lib/protocol and none of them appear in this file.
 */
function boundsFor(unit: string): { min: number; max: number; allowDecimal: boolean } {
  switch (unit) {
    case "cm":
      return { min: 5, max: 30, allowDecimal: true };
    case "kg":
      return { min: 0.5, max: 15, allowDecimal: true };
    case "months":
      return { min: 0, max: 59, allowDecimal: false };
    case "weeks":
      return { min: 4, max: 45, allowDecimal: false };
    case "per_min":
      return { min: 10, max: 150, allowDecimal: false };
    default:
      return { min: 0, max: 999, allowDecimal: true };
  }
}

/** Which instrument takes this reading. */
function instrumentFor(req: Requirement): "breath" | "camera" | "number" {
  const key = req.key.toLowerCase();
  if (req.unit === "per_min" || key.includes("resp") || key.includes("breath")) return "breath";
  if (key.includes("muac") || key.includes("epi") || key.includes("card")) return "camera";
  return "number";
}

export function VisitFlow({ kind }: { kind: CaseKind }) {
  const { lang } = useLang();
  const router = useRouter();
  const flowApi = useVisitFlow(kind, lang);
  const {
    flow,
    visit,
    stage,
    progress,
    voice,
    profile,
    saving,
    askedQuestions,
    beginIntake,
    setAge,
    setGestation,
    answerQuestion,
    matchAnswer,
    addReading,
    deferReading,
    attachPhoto,
    finish,
  } = flowApi;

  const title = d(CASE_LABEL[kind], lang);
  const goHome = () => router.push("/");

  /* ---------------- intro: speak the case opening, then move on -------- */

  const introDone = useRef(false);
  useEffect(() => {
    if (stage.stage !== "intro" || !flow || introDone.current) return;
    introDone.current = true;
    void (async () => {
      await voice.speak(d(flow.intro, lang));
      beginIntake();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage.stage, flow]);

  if (!flow) {
    return (
      <main className="mx-auto w-full" style={{ maxWidth: 560, padding: "1rem" }}>
        <div
          className="card"
          style={{ background: "var(--color-offline-wash)", borderColor: "var(--color-offline)" }}
        >
          <p className="font-bold" style={{ fontSize: "1.5rem" }}>
            {s("unknownCase", lang)}
          </p>
        </div>
        <button type="button" onClick={goHome} className="tap tap-primary mt-4 font-bold">
          <span aria-hidden="true" style={{ fontSize: 32 }}>
            🏠
          </span>
          {s("goHome", lang)}
        </button>
      </main>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <VoiceBar
        state={voice.state}
        onRepeat={() => void voice.repeat()}
        onBack={goHome}
        title={title}
        progress={progress}
        unavailable={!voice.ready}
      />

      <main
        className="mx-auto flex w-full flex-1 flex-col"
        style={{ maxWidth: 560, padding: "1rem", paddingBottom: "2.5rem" }}
      >
        {/* ---------------- intro ---------------- */}
        {stage.stage === "intro" ? (
          <section className="flex flex-1 flex-col items-center justify-center gap-6">
            <MicButton state={voice.state} onPress={() => void voice.repeat()} size={180} caption={d(flow.intro, lang)} />
            <button type="button" onClick={beginIntake} className="tap tap-primary font-bold">
              <span aria-hidden="true" style={{ fontSize: 32 }}>
                ▶
              </span>
              {s("next", lang)}
            </button>
          </section>
        ) : null}

        {/* ---------------- intake: free speech ---------------- */}
        {stage.stage === "intake" ? <IntakeStage api={flowApi} /> : null}

        {/* ---------------- age / gestation ---------------- */}
        {stage.stage === "age" ? (
          kind === "pregnancy" ? (
            <NumberConfirm
              key="gestation"
              prompt={s("askGestationWeeks", lang)}
              unit="weeks"
              voice={voice}
              {...boundsFor("weeks")}
              onConfirm={(c) => setGestation(Math.round(c.value))}
            />
          ) : (
            <NumberConfirm
              key="age"
              prompt={s("askAgeMonths", lang)}
              unit="months"
              voice={voice}
              {...boundsFor("months")}
              onConfirm={(c) => setAge(Math.round(c.value))}
            />
          )
        ) : null}

        {/* ---------------- adaptive questions ---------------- */}
        {stage.stage === "question" ? (
          <QuestionCard
            key={stage.question.id}
            question={stage.question}
            index={stage.index}
            total={stage.total}
            voice={voice}
            match={matchAnswer}
            onAnswer={(optionId, viaVoice) => answerQuestion(stage.question, optionId, viaVoice)}
          />
        ) : null}

        {/* ---------------- required readings ---------------- */}
        {stage.stage === "reading"
          ? (() => {
              const req = stage.req;
              const bounds = boundsFor(req.unit);
              const instrument = instrumentFor(req);
              const prompt = d(req.prompt, lang);

              if (instrument === "breath") {
                return (
                  <BreathCounter
                    key={req.key}
                    voice={voice}
                    onDone={(perMinute) =>
                      addReading({
                        key: req.key,
                        value: perMinute,
                        unit: req.unit,
                        source: "count",
                      })
                    }
                  />
                );
              }

              if (instrument === "camera") {
                return (
                  <TapeReader
                    key={req.key}
                    voice={voice}
                    unit={req.unit}
                    prompt={prompt}
                    readingKey={req.key}
                    min={bounds.min}
                    max={bounds.max}
                    savePhoto={attachPhoto}
                    onReading={(r) =>
                      addReading({
                        key: req.key,
                        value: r.value,
                        unit: req.unit,
                        source: r.source,
                        confidence: r.confidence,
                        photoId: r.photoId,
                      })
                    }
                    onDefer={(reason, photoId) => deferReading(req.key, reason, photoId)}
                  />
                );
              }

              return (
                <NumberConfirm
                  key={req.key}
                  prompt={prompt}
                  unit={req.unit}
                  voice={voice}
                  {...bounds}
                  onConfirm={(c) =>
                    addReading({
                      key: req.key,
                      value: c.value,
                      unit: req.unit,
                      source: c.source,
                    })
                  }
                />
              );
            })()
          : null}

        {/* ---------------- guidance ---------------- */}
        {stage.stage === "guidance" ? (
          <GuidanceCard
            guidance={stage.guidance}
            visit={visit}
            kind={kind}
            voice={voice}
            facilities={profile?.facilities}
            questions={askedQuestions}
            profile={profile}
            onFinish={() => void finish()}
            saving={saving}
          />
        ) : null}

        {/* ---------------- deferred ---------------- */}
        {stage.stage === "deferred" ? (
          <section className="flex flex-col gap-4">
            <div
              className="card flex items-start gap-3"
              style={{
                background: "var(--color-offline-wash)",
                borderColor: "var(--color-offline)",
                borderWidth: 5,
              }}
            >
              <span aria-hidden="true" style={{ fontSize: 44, lineHeight: 1 }}>
                ⏳
              </span>
              <div>
                <h2 className="font-bold" style={{ fontSize: "1.75rem", color: "var(--color-offline)" }}>
                  {s("tapeDeferredTitle", lang)}
                </h2>
                <p style={{ fontSize: "1.1875rem" }}>{s("tapeDeferredBody", lang)}</p>
              </div>
            </div>

            <EvidenceBlock
              visit={visit}
              guidance={null}
              questions={askedQuestions}
              profile={profile}
              defaultOpen
            />

            <button
              type="button"
              onClick={() => void finish()}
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
        ) : null}

        {/* ---------------- saved ---------------- */}
        {stage.stage === "saved" ? (
          <section className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
            <span aria-hidden="true" style={{ fontSize: 96, lineHeight: 1 }}>
              ✅
            </span>
            <h2 className="font-bold" style={{ fontSize: "2rem" }}>
              {s("savedOffline", lang)}
            </h2>
            <p style={{ fontSize: "1.25rem", color: "var(--color-ink-soft)" }}>
              {s("offlineTitle", lang)}
            </p>
            <button type="button" onClick={goHome} className="tap tap-primary font-bold" style={{ minHeight: 112 }}>
              <span aria-hidden="true" style={{ fontSize: 38 }}>
                🏠
              </span>
              {s("goHome", lang)}
            </button>
          </section>
        ) : null}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Intake — she talks, the app listens and keeps it verbatim           */
/* ------------------------------------------------------------------ */

function IntakeStage({ api }: { api: ReturnType<typeof useVisitFlow> }) {
  const { lang } = useLang();
  const { kind, voice, submitIntake, skipIntake } = api;
  const askedOnce = useRef(false);
  const alive = useRef(true);
  const [heard, setHeard] = useState("");

  const prompt = kind === "pregnancy" ? s("intakePromptMother", lang) : s("intakePromptChild", lang);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /**
   * Ask, listen, then READ IT BACK and take a spoken yes or no.
   *
   * The read-back is what makes intake completable without touching the
   * screen. It also lets her hear what the recogniser actually understood,
   * which on a noisy doorstep is often not what she said.
   */
  const listenNow = async () => {
    const text = await voice.ask(prompt);
    if (!alive.current) return;
    setHeard(text);
    if (!text) return;

    const ok = await voice.confirm(`${s("intakeHeard", lang)} ${text}۔ ${s("isThisRight", lang)}`);
    if (!alive.current) return;
    if (ok === true) submitIntake(text);
    else if (ok === false) setHeard("");
    // null means she said nothing: both buttons are already on screen.
  };

  useEffect(() => {
    if (askedOnce.current) return;
    askedOnce.current = true;
    void listenNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="flex flex-col gap-5">
      <h2 className="font-bold" style={{ fontSize: "1.875rem" }}>
        {s("intakeTitle", lang)}
      </h2>
      <p style={{ fontSize: "1.25rem", color: "var(--color-ink-soft)" }}>{prompt}</p>

      <div className="flex justify-center">
        <MicButton
          state={voice.state}
          onPress={() => void listenNow()}
          unavailable={!voice.ready}
          size={180}
          caption={voice.missed && voice.ready ? s("saySomething", lang) : undefined}
        />
      </div>

      {/* What the recogniser heard, verbatim, so she can see it worked. */}
      {heard ? (
        <div
          className="card"
          style={{ background: "var(--color-listen-wash)", borderColor: "var(--color-listen)" }}
        >
          <p className="font-bold" style={{ fontSize: "1.0625rem", color: "var(--color-listen)" }}>
            {s("intakeHeard", lang)}
          </p>
          <p style={{ fontSize: "1.375rem" }}>{heard}</p>
        </div>
      ) : null}

      {heard ? (
        <button
          type="button"
          onClick={() => submitIntake(heard)}
          className="tap tap-primary font-bold"
        >
          <span aria-hidden="true" style={{ fontSize: 34 }}>
            ✓
          </span>
          {s("intakeKeep", lang)}
        </button>
      ) : null}

      {/* She never has to say anything. The protocol questions follow either
          way, so a silent intake is a complete intake. */}
      <button
        type="button"
        onClick={skipIntake}
        className="tap tap-ghost font-bold"
        style={{ minHeight: 76, fontSize: "1.25rem" }}
      >
        <span aria-hidden="true" style={{ fontSize: 28 }}>
          ⏭
        </span>
        {s("intakeNothing", lang)}
      </button>
    </section>
  );
}
