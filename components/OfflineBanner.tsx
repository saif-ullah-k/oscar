"use client";

/**
 * The single most reassuring thing on the home screen.
 *
 * It never says "offline", "connection" or "sync". It says that there is no
 * signal and that her work is safe in the phone, because that is the only
 * thing she needs to believe in order to keep working.
 */

import { s } from "@/lib/i18n";
import { useLang } from "./LangProvider";

export function OfflineBanner({ online }: { online: boolean }) {
  const { lang } = useLang();

  return (
    <div
      role="status"
      className="card flex items-center gap-4"
      style={{
        padding: "1.1rem 1.25rem",
        background: online ? "var(--color-treat-wash)" : "var(--color-offline-wash)",
        borderColor: online ? "var(--color-treat)" : "var(--color-offline)",
      }}
    >
      <span
        aria-hidden="true"
        className="shrink-0"
        style={{ fontSize: 42, lineHeight: 1 }}
      >
        {online ? "📶" : "📴"}
      </span>
      <p
        className="font-bold"
        style={{
          fontSize: "1.5rem",
          color: online ? "var(--color-treat)" : "var(--color-offline)",
        }}
      >
        {online ? s("onlineTitle", lang) : s("offlineTitle", lang)}
      </p>
    </div>
  );
}
