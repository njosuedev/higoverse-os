"use client";

// The company's growth on its accountant's Home, drawn like a market chart:
// one candle a week for the last six months, over a line that follows them.
// What moves is everything sold so far, refunds taken off, so it climbs with
// each sale and falls only with a refund. The server sends shares of the
// highest point, never an amount (GET /sales/growth).

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import { useAutoRefresh } from "@/lib/hooks";
import { useLanguage } from "@/lib/language-context";
import { saleRequest } from "@/lib/sale-api";
import { usePageLoading } from "@/lib/page-load";

const WEEKS = 26;
/** A young company's chart still shows this many weeks. */
const AT_LEAST = 12;
const UP = "var(--hgv-series-1)", DOWN = "var(--hgv-series-2)";
const PLOT_H = "h-[230px]";
const BOX = "mt-3 rounded-lg bg-white px-3 py-3 md:mt-4 md:px-6";

interface Candle { week: string; open: number; close: number; high: number; low: number }

export default function CompanyGrowth() {
  const { t, lang } = useLanguage();
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const [failed, setFailed] = useState(false);
  usePageLoading(!candles && !failed);

  const load = useCallback(async () => {
    try {
      const all = (await saleRequest(`/sales/growth?weeks=${WEEKS}`))?.data as Candle[] | undefined;
      if (!Array.isArray(all)) throw new Error("no growth");
      const first = all.findIndex((c) => c.high || c.low);
      setCandles(first < 0 ? [] : all.slice(Math.min(first, Math.max(0, all.length - AT_LEAST))));
      setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { const first = setTimeout(() => void load(), 0); return () => clearTimeout(first); }, [load]);
  useAutoRefresh(() => void load());

  if (!candles) {
    if (!failed) return <GrowthSkeleton />;
    return (
      <section className={BOX}>
        <div role="alert" className="flex items-center gap-2 text-xs text-accent-dark">
          <AlertTriangle size={14} className="shrink-0" /><span className="flex-1">{t("growth.failed")}</span>
          <button type="button" onClick={() => void load()} className="font-semibold underline">{t("common.retry")}</button>
        </div>
      </section>
    );
  }

  const day = (iso: string, o: Intl.DateTimeFormatOptions) => {
    try { return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : lang, o).format(new Date(`${iso}T12:00:00`)); } catch { return iso; }
  };
  const top = Math.max(1, ...candles.map((c) => c.high)), floor = Math.min(0, ...candles.map((c) => c.low));
  const at = (v: number) => ((v - floor) / (top - floor)) * 100;   // height in % from the bottom
  const move = (c: Candle) => t(c.close > c.open ? "growth.up" : c.close < c.open ? "growth.down" : "growth.same");
  // The line runs through where each week ended, from where the first began.
  const n = candles.length;
  const points = [[0, at(candles[0]?.open ?? 0)], ...candles.map((c, i) => [((i + 0.5) / n) * 100, at(c.close)])].map(([x, y]) => [x, 100 - y]);
  const line = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const now = at(candles[n - 1]?.close ?? 0);
  const monthStart = (c: Candle) => Number(c.week.slice(8)) <= 7;
  return (
    <section aria-labelledby="growth-title" className={`hgv-fade-in ${BOX}`}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <h2 id="growth-title" className="mr-auto text-[13px] font-semibold text-text">{t("growth.title")}</h2>
        {candles.length > 0 && [[UP, "growth.up"], [DOWN, "growth.down"]].map(([color, key]) => (
          <span key={key} className="flex items-center gap-1.5 text-[11px] text-text-muted"><span aria-hidden="true" className="h-3 w-1.5 rounded-[1px]" style={{ background: color }} />{t(key)}</span>
        ))}
      </div>
      {candles.length === 0 ? <p className="py-8 text-center text-xs text-text-muted">{t("growth.empty")}</p> : (<>
        <div className="mt-3 flex">
          <div className={`relative min-w-0 flex-1 border-b border-r border-border pt-2 ${PLOT_H}`}>
            <div className="relative h-full">
              {[25, 50, 75, 100].map((y) => <span key={y} aria-hidden="true" className="absolute inset-x-0 h-px" style={{ bottom: `${y}%`, background: "var(--hgv-chart-grid)" }} />)}
              <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                <defs><linearGradient id="growth-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={UP} stopOpacity={0.22} /><stop offset="100%" stopColor={UP} stopOpacity={0.02} />
                </linearGradient></defs>
                <polygon points={`0,100 ${line} ${points[n][0].toFixed(2)},100`} fill="url(#growth-fill)" />
                <polyline points={line} fill="none" stroke={UP} strokeOpacity={0.55} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <ol className="absolute inset-0 flex">
                {candles.map((c) => {
                  const color = c.close > c.open ? UP : c.close < c.open ? DOWN : "var(--hgv-chart-axis)";
                  const name = `${day(c.week, { day: "numeric", month: "long" })}: ${move(c)}`;
                  return (
                    <li key={c.week} title={name} className={`group relative h-full min-w-0 flex-1 ${monthStart(c) ? "border-l border-[var(--hgv-chart-grid)]" : ""}`}>
                      <span className="sr-only">{name}</span>
                      {/* The crosshair over the week pointed at */}
                      <span aria-hidden="true" className="absolute inset-y-0 left-1/2 hidden border-l border-dashed border-text-faint group-hover:block" />
                      <span aria-hidden="true" className="absolute left-1/2 w-px -translate-x-1/2" style={{ bottom: `${at(c.low)}%`, height: `${at(c.high) - at(c.low)}%`, background: color }} />
                      <span aria-hidden="true" className="absolute left-1/2 min-h-[2px] w-3/5 max-w-[18px] -translate-x-1/2 rounded-[1px]"
                        style={{ bottom: `${at(Math.min(c.open, c.close))}%`, height: `${Math.abs(at(c.close) - at(c.open))}%`, background: color }} />
                    </li>
                  );
                })}
              </ol>
              {/* Where the company stands today */}
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-dashed" style={{ bottom: `${now}%`, borderColor: UP }} />
            </div>
          </div>
          <div aria-hidden="true" className={`relative w-12 shrink-0 pt-2 ${PLOT_H}`}>
            <div className="relative h-full">
              <span className="absolute left-0 translate-y-1/2 whitespace-nowrap rounded-r px-1.5 py-0.5 text-[10px] font-semibold text-white" style={{ bottom: `${now}%`, background: "#0a66c2" }}>{t("growth.today")}</span>
            </div>
          </div>
        </div>
        {/* The month's name under its first Monday */}
        <div aria-hidden="true" className="mr-12 mt-1.5 flex h-4 text-[11px] text-text-faint">
          {candles.map((c) => (
            <span key={c.week} className="relative min-w-0 flex-1">
              {monthStart(c) && <span className="absolute left-0 whitespace-nowrap">{day(c.week, { month: "short" })}</span>}
            </span>
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-text-faint">{t("growth.note")}</p>
      </>)}
    </section>
  );
}

export function GrowthSkeleton() {
  return (
    <SkeletonRegion>
      <div className={BOX}>
        <div className="flex items-center gap-5"><Bone className="mr-auto h-3 w-32" /><Bone className="h-2.5 w-16" /><Bone className="h-2.5 w-16" /></div>
        <Bone className="mt-3 h-[230px] w-full" />
        <Bone className="mt-3 h-2.5 w-64 max-w-full" />
      </div>
    </SkeletonRegion>
  );
}
