"use client";

// The company's growth on its accountant's Home: how sales and expenses went,
// month after month, over the last twelve months. Lines only, no amounts (the
// owner's choice). The month still running is dashed. Only monthly totals are
// read (GET /sales/monthly and /expenses/monthly); the server leaves salaries
// out for a car company's accountant.

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import { expenseRequest } from "@/lib/expense-api";
import { useAutoRefresh } from "@/lib/hooks";
import { useLanguage } from "@/lib/language-context";
import { saleRequest } from "@/lib/sale-api";

const MONTHS = 12;
/** A young company's chart still shows this many months. */
const AT_LEAST = 6;
const SALES = "var(--hgv-series-1)", EXPENSES = "var(--hgv-series-2)", GRID = "var(--hgv-chart-grid)";
const TICK = { fontSize: 11, fill: "var(--hgv-chart-axis)" };
const BOX = "mt-3 rounded-lg bg-white px-3 py-3 md:mt-4 md:px-6";

interface Row { month: string; sales: number; expenses: number }
type Totals = { month: string; total: number }[];

function lastMonths(): string[] {
  const now = new Date();
  return Array.from({ length: MONTHS }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (MONTHS - 1 - i), 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
}

async function read(): Promise<Row[]> {
  const [s, e] = await Promise.all([saleRequest(`/sales/monthly?months=${MONTHS}`), expenseRequest(`/expenses/monthly?months=${MONTHS}`)]);
  // Never draw a missing answer as zero.
  if (!Array.isArray(s?.data) || !Array.isArray(e?.data)) throw new Error("no totals");
  const of = (rows: Totals, m: string) => Number(rows.find((x) => x.month === m)?.total ?? 0);
  const all = lastMonths().map((month) => ({ month, sales: of(s.data, month), expenses: of(e.data, month) }));
  const first = all.findIndex((x) => x.sales || x.expenses);
  return first < 0 ? [] : all.slice(Math.min(first, MONTHS - AT_LEAST));
}

export default function CompanyGrowth() {
  const { t, lang } = useLanguage();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await read()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { const first = setTimeout(() => void load(), 0); return () => clearTimeout(first); }, [load]);
  useAutoRefresh(() => void load());

  const short = (m: string) => {
    try { return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : lang, { month: "short" }).format(new Date(`${m}-01T12:00:00`)); } catch { return m; }
  };

  if (!rows) {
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

  const SERIES = [{ key: "sales", color: SALES, label: t("dash.chart_sales") }, { key: "expenses", color: EXPENSES, label: t("growth.expenses") }] as const;
  // Whole months in a full line; from the last of them to today, dashed.
  const end = rows.length - 1;
  const data = rows.map((r, i) => ({
    month: r.month,
    sales: i < end ? r.sales : null, expenses: i < end ? r.expenses : null,
    salesNow: i >= end - 1 ? r.sales : null, expensesNow: i >= end - 1 ? r.expenses : null,
  }));
  return (
    <section aria-labelledby="growth-title" className={`hgv-fade-in ${BOX}`}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <h2 id="growth-title" className="mr-auto text-[13px] font-semibold text-text">{t("growth.title")}</h2>
        {rows.length > 0 && (<>
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5 text-[11px] text-text-muted"><span aria-hidden="true" className="h-0.5 w-4 rounded" style={{ background: s.color }} />{s.label}</span>
          ))}
          <span className="flex items-center gap-1.5 text-[11px] text-text-muted"><span aria-hidden="true" className="w-4 border-t-2 border-dashed border-text-faint" />{t("growth.now")}</span>
        </>)}
      </div>
      {rows.length === 0 ? <p className="py-8 text-center text-xs text-text-muted">{t("growth.empty")}</p> : (
        <div className="mt-3 h-[200px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ left: 16, right: 16, top: 8, bottom: 0 }} accessibilityLayer={false}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="month" tickFormatter={short} tick={TICK} axisLine={false} tickLine={false} />
              <YAxis hide domain={[(min: number) => Math.min(0, min), "auto"]} />
              {SERIES.map((s) => (
                <Area key={s.key} type="monotone" dataKey={s.key} stroke={s.color} strokeWidth={2} strokeLinecap="round" fill={s.color} fillOpacity={0.1} dot={false} activeDot={false} isAnimationActive={false} />
              ))}
              {SERIES.map((s) => (
                <Area key={`${s.key}Now`} type="monotone" dataKey={`${s.key}Now`} stroke={s.color} strokeWidth={2} strokeDasharray="5 4" fill="none" dot={false} activeDot={false} isAnimationActive={false} />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

export function GrowthSkeleton() {
  return (
    <SkeletonRegion>
      <div className={BOX}>
        <div className="flex items-center gap-5"><Bone className="mr-auto h-3 w-32" /><Bone className="h-2.5 w-14" /><Bone className="h-2.5 w-24" /></div>
        <Bone className="mt-3 h-[200px] w-full" />
      </div>
    </SkeletonRegion>
  );
}
