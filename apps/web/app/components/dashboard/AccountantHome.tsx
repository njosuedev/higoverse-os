"use client";

// Home for a car company's accountant: six cards, one for each stage of the
// company's tax declarations, then the chart of the company's growth. The manager enters the
// declarations (Tax declarations page). Clicking a card reads the newest ones
// (a small spinner in its circle), then lists the ones it counts below.

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import CompanyGrowth, { GrowthSkeleton } from "@/app/components/dashboard/CompanyGrowth";
import { DeclarationsGrid, TaxTypesGrid } from "@/app/components/dashboard/DeclarationsTable";
import SmartCard, { SMART_GRID, SMART_PAGE, SMART_PANEL, SMART_TITLE, SmartCardBones } from "@/app/components/dashboard/SmartCard";
import { CARD_ICON, CARD_TONE } from "@/app/components/dashboard/declaration-cards";
import { SkeletonRegion } from "@/app/components/ui/Skeleton";
import { CARDS, countOf, getDeclarations, inCard, ofYear, taxesOf, type CardKey, type Declaration } from "@/lib/declarations";
import { useLanguage } from "@/lib/language-context";
import { useShop } from "@/lib/shop-context";
import { usePageLoading } from "@/lib/page-load";

const REFRESH_MS = 60_000;
/** The spinner shows at least this long, so it never just flickers. */
const SPIN_MS = 350;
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

  usePageLoading(!rows && !failed);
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
      <main className={SMART_PAGE}>
        <h1 className="sr-only">{t("decl.title")}</h1>
        {failed && (
          <div role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent-dark">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="flex-1">{t("decl.load_failed")}</span>
            <button type="button" onClick={() => void load()} className="font-semibold underline">{t("common.retry")}</button>
          </div>
        )}
        {!shown ? (!failed && <Cards />) : (
          <><div className={`hgv-fade-in ${SMART_GRID}`}>
            {CARDS.map((k) => (
              <SmartCard key={k} title={t(`decl.card_${k}`)} value={countOf(shown, k, registered).toLocaleString()} icon={CARD_ICON[k]} tone={CARD_TONE[k]}
                busy={busy === k} expanded={open === k} onClick={() => void pick(k)} />
            ))}
          </div>
          {open && (
            <section ref={panel} key={open} aria-label={t(`decl.card_${open}`)}
              className={`hgv-fade-in relative mt-3 scroll-mb-20 scroll-mt-20 md:mt-4 ${SMART_PANEL}`}>
              <h2 className={`mb-2 px-8 ${SMART_TITLE}`}>{t(`decl.card_${open}`)}</h2>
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
  return <SkeletonRegion><SmartCardBones n={CARDS.length} /></SkeletonRegion>;
}

/** The whole page while the app itself is still loading. */
export function AccountantHomeSkeleton() {
  return <div className="min-h-screen"><div className={SMART_PAGE}><Cards /><GrowthSkeleton /></div></div>;
}
