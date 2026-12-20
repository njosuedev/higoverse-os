"use client";

// Home for a car company's accountant: six cards, one for each stage of the
// company's tax declarations, and nothing else. The manager enters the
// declarations (Tax declarations page); a card opens the ones it counts.
// Blue cards are in order; "Delayed" turns amber and "Unpaid" red only while
// there is something in them.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarClock, CircleCheck, FileCheck2, FileText, HandCoins, List, type LucideIcon } from "lucide-react";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import { CARDS, countOf, getDeclarations, ofYear, type CardKey, type Declaration } from "@/lib/declarations";
import { useLanguage } from "@/lib/language-context";

const REFRESH_MS = 60_000;
const ICON: Record<CardKey, LucideIcon> = {
  current: FileText, late: CalendarClock, declared: FileCheck2, paid: CircleCheck, unpaid: HandCoins, types: List,
};
/** Set as styles, not classes: dark mode re-colours the blue and white classes. */
const FILL: Record<CardKey, string> = {
  current: "#0a66c2", late: "#0a66c2", declared: "#004182",
  paid: "#004182", unpaid: "#0a66c2", types: "#1d3a57",
};
const ALERT: Partial<Record<CardKey, string>> = { late: "#a85d00", unpaid: "#b3261e" };

const PAGE = "mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-4 compact:max-w-[1480px]";
const GRID = "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4";

export default function AccountantHome() {
  const { t } = useLanguage();
  const [rows, setRows] = useState<Declaration[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await getDeclarations()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const every = setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [load]);

  const shown = rows && ofYear(rows, new Date().getFullYear());
  return (
    <div className="min-h-screen">
      <main className={PAGE}>
        <h1 className="sr-only">{t("decl.title")}</h1>
        {failed && (
          <div role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent-dark">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="flex-1">{t("decl.load_failed")}</span>
            <button type="button" onClick={() => void load()} className="font-semibold underline">{t("common.retry")}</button>
          </div>
        )}
        {!shown ? (!failed && <Cards />) : (
          <div className={`hgv-fade-in ${GRID}`}>
            {CARDS.map((k) => {
              const n = countOf(shown, k);
              const Icon = ICON[k];
              return (
                <Link key={k} href={`/declarations${k === "types" ? "" : `?status=${k}`}`}
                  className="flex min-h-[104px] items-center gap-3 rounded-lg px-4 py-3 text-white transition-[filter] hover:brightness-110 md:px-5"
                  style={{ background: (n > 0 && ALERT[k]) || FILL[k] }}>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[13px] font-semibold leading-tight md:text-[16px]">{t(`decl.card_${k}`)}</h2>
                    <span aria-hidden="true" className="mt-2 block h-0.5 w-full max-w-[210px] bg-white/35"><span className="block h-full w-2/5" style={{ background: "#fff" }} /></span>
                    <p className="mt-1.5 text-[26px] font-bold leading-none tabular-nums md:text-[30px]">{n.toLocaleString()}</p>
                  </div>
                  <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 max-sm:hidden"><Icon size={18} /></span>
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}

/** The six cards while they load. */
function Cards() {
  return (
    <SkeletonRegion>
      <div className={GRID}>
        {CARDS.map((k) => (
          <div key={k} className="flex min-h-[104px] items-center gap-3 rounded-lg border border-border bg-white px-4 py-3 md:px-5">
            <div className="min-w-0 flex-1"><Bone className="h-3 w-28 max-w-full" /><Bone className="mt-3 h-0.5 w-full max-w-[210px]" /><Bone className="mt-2.5 h-6 w-9" /></div>
            <Bone className="h-9 w-9 shrink-0 !rounded-full max-sm:hidden" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

/** The whole page while the app itself is still loading. */
export function AccountantHomeSkeleton() {
  return <div className="min-h-screen"><div className={PAGE}><Cards /></div></div>;
}
