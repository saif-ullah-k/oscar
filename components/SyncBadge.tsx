"use client";

/**
 * How much work is waiting in the phone, and when it last went out.
 *
 * Stated the way a worker would say it — "3 دورا فون ۾ رکيا آهن" — not as
 * "3 pending" or any other technical phrasing. There is no spinner-and-
 * percentage; the only facts that matter are "is my work safe" and "has it
 * gone".
 */

import type { SyncState } from "@/lib/types";
import { useLang } from "./LangProvider";
import { relativeWords, s, sn } from "@/lib/i18n";

export interface SyncBadgeProps {
  sync: SyncState;
  syncing?: boolean;
  onSend?: () => void;
}

export function SyncBadge({ sync, syncing, onSend }: SyncBadgeProps) {
  const { lang } = useLang();
  const waiting = sync.pending > 0;

  return (
    <div
      className="card"
      style={{
        padding: "1rem 1.1rem",
        background: waiting ? "var(--color-offline-wash)" : "var(--color-routine-wash)",
        borderColor: waiting ? "var(--color-offline)" : "var(--color-routine)",
      }}
    >
      <div className="flex items-center gap-3">
        <span aria-hidden="true" style={{ fontSize: 34, lineHeight: 1 }}>
          {waiting ? "📥" : "✅"}
        </span>
        <div className="min-w-0 flex-1">
          <p
            className="font-bold"
            style={{
              fontSize: "1.375rem",
              color: waiting ? "var(--color-offline)" : "var(--color-routine)",
            }}
          >
            {waiting ? sn("pendingSome", lang, sync.pending) : s("pendingNone", lang)}
          </p>
          <p style={{ fontSize: "1.0625rem", color: "var(--color-ink-soft)" }}>
            {s("lastSentLabel", lang)}: {relativeWords(sync.lastSyncAt, lang)}
          </p>
        </div>
      </div>

      {waiting && onSend ? (
        <button
          type="button"
          onClick={onSend}
          disabled={syncing || !sync.online}
          className="tap tap-ghost mt-3 justify-center font-bold"
          style={{ opacity: syncing || !sync.online ? 0.45 : 1 }}
        >
          <span aria-hidden="true" style={{ fontSize: 26 }}>
            {syncing ? "⏳" : "📤"}
          </span>
          {syncing ? s("sending", lang) : s("sendNow", lang)}
        </button>
      ) : null}
    </div>
  );
}
