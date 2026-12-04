"use client";

/**
 * Home — and deliberately NOT a dashboard.
 *
 * It opens in the middle of a working day: today's register already on
 * screen, the signal situation stated in words she would use herself, and one
 * very large button to start the next visit. Tapping it replaces the whole
 * screen with the case picker, because the rule is one decision at a time.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CaseKind } from "@/lib/types";
import { d, s } from "@/lib/i18n";
import { useHome, useVoice } from "@/lib/useVoiceFlow";
import { useLang } from "./LangProvider";
import { CasePicker } from "./CasePicker";
import { LangToggle } from "./LangToggle";
import { OfflineBanner } from "./OfflineBanner";
import { SyncBadge } from "./SyncBadge";
import { VisitList } from "./VisitList";

export function HomeScreen() {
  const { lang } = useLang();
  const router = useRouter();
  const { visits, sync, profile, loading, syncing, sendNow } = useHome();
  const voice = useVoice(lang);
  const [picking, setPicking] = useState(false);

  const start = (kind: CaseKind) => {
    router.push(`/visit/${kind}`);
  };

  return (
    <main
      className="mx-auto flex w-full flex-col gap-4"
      style={{
        maxWidth: 560,
        padding: "1rem",
        paddingTop: "calc(1rem + env(safe-area-inset-top))",
        paddingBottom: "2.5rem",
      }}
    >
      {picking ? (
        <CasePicker voice={voice} onPick={start} onBack={() => setPicking(false)} />
      ) : (
        <>
          <header className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-bold" style={{ fontSize: "2.25rem", lineHeight: 1.4 }}>
                {s("appName", lang)}
              </h1>
              {/* The acronym's expansion, always visible. Latin and LTR even
                  inside this RTL document, because that is what it is. */}
              <p
                dir="ltr"
                style={{
                  fontSize: "0.8125rem",
                  letterSpacing: "0.01em",
                  color: "var(--color-ink-soft)",
                  textAlign: "start",
                }}
              >
                {s("appFullForm", lang)}
              </p>
              <p style={{ fontSize: "1.0625rem", color: "var(--color-ink-soft)" }}>
                {profile ? d(profile.unionCouncil, lang) : s("appArea", lang)}
                {profile ? ` · ${d(profile.district, lang)}` : ""}
              </p>
              {profile ? (
                <p style={{ fontSize: "1rem", color: "var(--color-ink-soft)" }}>
                  {d(profile.lhw.name, lang)}
                </p>
              ) : null}
            </div>
            <LangToggle compact />
          </header>

          {/* The two things she needs to trust, before anything else. */}
          <OfflineBanner online={sync.online} />
          <SyncBadge sync={sync} syncing={syncing} onSend={() => void sendNow()} />

          {/* One honest sentence when this handset cannot do what she will
              expect — no voice installed, no Sindhi voice so Urdu will speak
              the Sindhi text, or speech that needs a signal. Tap to hear it,
              rather than having it spoken at her unprompted every morning. */}
          {voice.setupNotice ? (
            <button
              type="button"
              onClick={() => void voice.speak(voice.setupNotice ?? "")}
              className="tap font-bold"
              style={{
                minHeight: 76,
                alignItems: "flex-start",
                paddingBlock: "0.9rem",
                fontSize: "1.0625rem",
                textAlign: "start",
                background: "var(--color-speak-wash)",
                borderColor: "var(--color-speak)",
                color: "var(--color-speak)",
              }}
            >
              <span aria-hidden="true" className="shrink-0" style={{ fontSize: 30 }}>
                🔈
              </span>
              <span style={{ fontWeight: 500 }}>{voice.setupNotice}</span>
            </button>
          ) : null}

          {/* The one action. */}
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="tap tap-primary font-bold"
            style={{ minHeight: 136, fontSize: "2rem" }}
          >
            <span aria-hidden="true" style={{ fontSize: 50, lineHeight: 1 }}>
              ＋
            </span>
            {s("newVisit", lang)}
          </button>

          <h2 className="font-bold" style={{ fontSize: "1.5rem", marginTop: "0.5rem" }}>
            {s("todayVisits", lang)}
          </h2>
          <VisitList visits={visits} loading={loading} />

          {profile ? (
            <footer
              className="mt-2"
              style={{ fontSize: "1rem", color: "var(--color-ink-soft)", lineHeight: 1.9 }}
            >
              <p>{d(profile.programme, lang)}</p>
              <p>{d(profile.regionalOffice, lang)}</p>
            </footer>
          ) : null}
        </>
      )}
    </main>
  );
}
