"use client";

// Home for a car company's accountant: six cards, one for each stage of the
// company's tax declarations, then the chart of the company's growth. The manager enters the
// declarations (Tax declarations page). Clicking a card reads the newest ones
// (a small spinner in its circle), then lists the ones it counts below.

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CalendarClock, CircleCheck, FileCheck2, FileText, HandCoins, List, X, type LucideIcon } from "lucide-react";
import CompanyGrowth, { GrowthSkeleton } from "@/app/components/dashboard/CompanyGrowth";
import { DeclarationsGrid, TaxTypesGrid } from "@/app/components/dashboard/DeclarationsTable";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import Spinner from "@/app/components/ui/Spinner";
import { CARDS, countOf, getDeclarations, inCard, ofYear, taxesOf, type CardKey, type Declaration } from "@/lib/declarations";
import { useLanguage } from "@/lib/language-context";
import { useShop } from "@/lib/shop-context";

const REFRESH_MS = 60_000;
/** The spinner shows at least this long, so it never just flickers. */
const SPIN_MS = 350;
const ICON: Record<CardKey, LucideIcon> = {
  current: FileText, late: CalendarClock, declared: FileCheck2, paid: CircleCheck, unpaid: HandCoins, types: List,
};
/** The two colours of the Higoverse logo, deep on the left and fading to pale
 *  on the right: orange for what needs attention, blue for the rest. The text
 *  stays over the deep part; on phones it fills the card, so the fade stops at
 *  the logo's own colour. Set as styles: dark mode re-colours the blue classes. */
const BLUE = { "--a": "#0055bd", "--b": "#1473e6", "--c": "#c3e1ff", color: "#0062d1" } as React.CSSProperties;
const ORANGE = { "--a": "#bd4400", "--b": "#e65c00", "--c": "#ffdcbd", color: "#cc4c00" } as React.CSSProperties;
const FILL: Record<CardKey, React.CSSProperties> = { current: BLUE, late: ORANGE, declared: BLUE, paid: BLUE, unpaid: ORANGE, types: BLUE };

const PAGE = "mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-4 compact:max-w-[1480px]";
const GRID = "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4";

export default function AccountantHome() {
  const { t } = useLanguage();
  const { shop } = useShop();
  const registered = shop?.tax_types ?? [];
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

  // The card whose records are listed below, and the one being read.
  const [open, setOpen] = useState<CardKey | null>(null);
  const [busy, setBusy] = useState<CardKey | null>(null);
  const clicked = useRef(0);   // only the last card clicked may open
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { if (open) panel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [open]);

  async function pick(k: CardKey) {
    const id = ++clicked.current;
    if (open === k) { setOpen(null); setBusy(null); return; }
    setBusy(k);
    await Promise.all([load(), new Promise((done) => setTimeout(done, SPIN_MS))]);
    if (id === clicked.current) { setBusy(null); setOpen(k); }
  }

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
          <><div className={`hgv-fade-in ${GRID}`}>
            {CARDS.map((k) => {
              const n = countOf(shown, k, registered);
              const Icon = ICON[k];
              return (
                <button key={k} type="button" onClick={() => void pick(k)} aria-expanded={open === k} aria-busy={busy === k}
                  className="flex min-h-[104px] items-center gap-3 rounded-lg text-left outline-offset-2 bg-[linear-gradient(100deg,var(--a),var(--b))] px-4 py-3 transition-[filter] hover:brightness-105 md:bg-[linear-gradient(100deg,var(--a),var(--b)_55%,var(--c))] md:px-5"
                  style={FILL[k]}>
                  <div className="min-w-0 flex-1 text-white">
                    <h2 className="text-[13px] font-semibold leading-tight md:text-[16px]">{t(`decl.card_${k}`)}</h2>
                    <span aria-hidden="true" className="mt-2 block h-0.5 w-full max-w-[210px] bg-white/35"><span className="block h-full w-2/5" style={{ background: "#fff" }} /></span>
                    <p className="mt-1.5 text-[26px] font-bold leading-none tabular-nums md:text-[30px]">{n.toLocaleString()}</p>
                  </div>
                  <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full max-sm:-ml-2 max-sm:h-7 max-sm:w-7 ${busy === k ? "" : "max-sm:hidden"}`} style={{ background: "#fff" }}>{busy === k ? <Spinner size={16} /> : <Icon size={18} />}</span>
                </button>
              );
            })}
          </div>
          {open && (
            <section ref={panel} key={open} aria-label={t(`decl.card_${open}`)}
              className="hgv-fade-in relative mt-3 scroll-mb-20 scroll-mt-20 rounded-lg bg-white px-3 pb-3 pt-3 md:mt-4 md:px-6">
              <h2 className="mb-2 px-8 text-center text-[19px] font-bold text-text">{t(`decl.card_${open}`)}</h2>
              <button type="button" onClick={() => void pick(open)} aria-label={t("common.close")} title={t("common.close")} className="absolute right-3 top-3 rounded p-1 text-text-faint hover:bg-paper-dim hover:text-text"><X size={15} /></button>
              {countOf(shown, open, registered) === 0 ? <p className="px-4 py-8 text-center text-xs text-text-muted">{t(shown.length ? "decl.none_here" : "decl.empty")}</p>
                : open === "types" ? <TaxTypesGrid taxes={taxesOf(shown, registered)} registered={registered} dates={shop?.tax_dates ?? {}} />
                : <DeclarationsGrid rows={shown.filter((d) => inCard(d, open))} />}
            </section>
          )}</>
        )}
        {/* Below the cards and the list a card opens */}
        <CompanyGrowth />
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
  return <div className="min-h-screen"><div className={PAGE}><Cards /><GrowthSkeleton /></div></div>;
}
