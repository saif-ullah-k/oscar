"use client";

/**
 * Where a visit stands, in one glance: icon + colour + word.
 *
 * "Deferred" is its own state and ranks above "complete", because a visit
 * whose reading could not be taken is the one the supervisor must look at.
 */

import type { Visit } from "@/lib/types";
import { s, type StringKey } from "@/lib/i18n";
import { useLang } from "./LangProvider";

type ChipKind = "deferred" | "synced" | "complete" | "draft";

const CHIP: Record<ChipKind, { key: StringKey; icon: string; bg: string; fg: string }> = {
  deferred: { key: "statusDeferred", icon: "📷", bg: "#ffe6c9", fg: "#8f4300" },
  synced: { key: "statusSynced", icon: "☁️", bg: "#d8ece7", fg: "#0a5c4d" },
  complete: { key: "statusComplete", icon: "✅", bg: "#d9edd9", fg: "#1a5a1d" },
  draft: { key: "statusDraft", icon: "✎", bg: "#efeade", fg: "#40403a" },
};

export function statusOf(visit: Visit): ChipKind {
  if (visit.deferred) return "deferred";
  if (visit.syncedAt) return "synced";
  if (visit.status === "complete") return "complete";
  return "draft";
}

export function StatusChip({ visit }: { visit: Visit }) {
  const { lang } = useLang();
  const chip = CHIP[statusOf(visit)];

  return (
    <span
      className="inline-flex shrink-0 items-center gap-2 font-bold"
      style={{
        background: chip.bg,
        color: chip.fg,
        border: `2px solid ${chip.fg}`,
        borderRadius: 999,
        padding: "0.35rem 0.8rem",
        fontSize: "1.0625rem",
        lineHeight: 1.6,
      }}
    >
      <span aria-hidden="true">{chip.icon}</span>
      {s(chip.key, lang)}
    </span>
  );
}
