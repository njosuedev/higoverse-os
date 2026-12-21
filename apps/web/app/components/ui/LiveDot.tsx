"use client";

import { useSyncExternalStore } from "react";
import { useLanguage } from "@/lib/language-context";
import { isLive, onLiveStatus } from "@/lib/live";

/** Green while changes arrive by themselves, grey while reconnecting. Point
 *  at it for when the page last loaded. */
export default function LiveDot({ updated }: { updated: Date | null }) {
  const { t } = useLanguage();
  const on = useSyncExternalStore(onLiveStatus, isLive, () => false);
  return (
    <span role="status" title={updated ? `${t("common.updated")} ${updated.toLocaleTimeString()}` : undefined}
      className="hidden shrink-0 items-center gap-1 text-[11px] font-medium text-slate-500 compact:inline-flex">
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${on ? "bg-green-500" : "bg-slate-300"}`} />
      {t(on ? "common.live" : "common.reconnecting")}
    </span>
  );
}
