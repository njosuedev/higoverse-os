"use client";

// The company's growth on its accountant's Home: each month's sales and
// expenses side by side, over the last twelve months. Only monthly totals are
// read (GET /sales/monthly and /expenses/monthly); the server leaves salaries
// out for a car company's accountant.

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, BarChart3, Table2, TrendingDown, TrendingUp } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import { expenseRequest } from "@/lib/expense-api";
import { useAutoRefresh } from "@/lib/hooks";
import { useLanguage } from "@/lib/language-context";
import { saleRequest } from "@/lib/sale-api";
import { useShopSettings } from "@/lib/shop-settings-context";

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
  const { currency } = useShopSettings();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [table, setTable] = useState(false);

  const load = useCallback(async () => {
    try { setRows(await read()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { const first = setTimeout(() => void load(), 0); return () => clearTimeout(first); }, [load]);
  useAutoRefresh(() => void load());

  const locale = lang === "zh" ? "zh-CN" : lang;
  const { short, long, compact } = useMemo(() => {
    const month = (o: Intl.DateTimeFormatOptions) => (m: string) => {
      try { return new Intl.DateTimeFormat(locale, o).format(new Date(`${m}-01T12:00:00`)); } catch { return m; }
    };
    const n = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
    return { short: month({ month: "short" }), long: month({ month: "long", year: "numeric" }), compact: (v: number) => n.format(v) };
  }, [locale]);
  const money = (n: number) => `${currency} ${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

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
  const total = (k: "sales" | "expenses") => rows.reduce((n, r) => n + r[k], 0);
  // The last two whole months: this month isn't over, so it isn't compared.
  const [before, last] = rows.slice(-3, -1);
  const change = before?.sales > 0 ? Math.round(((last.sales - before.sales) / before.sales) * 100) : null;
  const Trend = (change ?? 0) < 0 ? TrendingDown : TrendingUp;
  const Other = table ? BarChart3 : Table2;
  return (
    <section aria-labelledby="growth-title" className={`hgv-fade-in ${BOX}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="growth-title" className="text-[13px] font-semibold text-text">{t("growth.title")}</h2>
        {change !== null && (
          <p className="flex items-center gap-1 text-[11px] text-text-muted">
            <Trend size={13} aria-hidden="true" className={change < 0 ? "text-accent-dark" : "text-success"} />
            {t("growth.change").replace("{p}", `${change > 0 ? "+" : ""}${change}%`).replace("{a}", long(last.month)).replace("{b}", long(before.month))}
          </p>
        )}
        {rows.length > 0 && (
          <button type="button" onClick={() => setTable(!table)} className="ml-auto flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold text-text-muted hover:bg-paper-dim hover:text-text">
            <Other size={13} /> {t(table ? "growth.as_chart" : "growth.as_table")}
          </button>
        )}
      </div>
      {rows.length === 0 ? <p className="py-8 text-center text-xs text-text-muted">{t("growth.empty")}</p> : (<>
        {/* The totals are also the legend */}
        <dl className="mt-2 flex flex-wrap gap-x-8 gap-y-1">
          {SERIES.map((s) => (
            <div key={s.key}>
              <dt className="flex items-center gap-1.5 text-[11px] text-text-muted"><span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label}</dt>
              <dd className="text-xs font-semibold text-text">{money(total(s.key))}</dd>
            </div>
          ))}
        </dl>
        {table ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full whitespace-nowrap text-xs text-text">
              <thead className="bg-slate-50 text-text-muted"><tr>
                <th data-primary className="px-3 py-2 text-left">{t("growth.month")}</th>
                {SERIES.map((s) => <th key={s.key} className="px-3 py-2 text-right">{s.label} ({currency})</th>)}
              </tr></thead>
              <tbody className="divide-y divide-border">
                {[...rows].reverse().map((r) => (
                  <tr key={r.month}><td className="px-3 py-2 capitalize">{long(r.month)}</td>
                    {SERIES.map((s) => <td key={s.key} className="px-3 py-2 text-right tabular-nums">{Math.round(r[s.key]).toLocaleString()}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-2 h-[200px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ left: -8, right: 4, top: 6, bottom: 0 }} barGap={2} barCategoryGap="42%" accessibilityLayer>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis dataKey="month" tickFormatter={short} tick={TICK} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={compact} tick={TICK} axisLine={false} tickLine={false} width={52} />
                {rows.some((r) => r.sales < 0) && <ReferenceLine y={0} stroke="var(--hgv-chart-axis)" />}
                <Tooltip cursor={{ fill: GRID, opacity: 0.5 }} content={({ active, payload }) => {
                  const r = payload?.[0]?.payload as Row | undefined;
                  return active && r ? (
                    <div className="rounded-lg border border-border bg-white px-3 py-2 text-[11px] text-text shadow-md">
                      <p className="mb-1 font-semibold capitalize">{long(r.month)}</p>
                      {SERIES.map((s) => (
                        <p key={s.key} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                          <span className="mr-4 text-text-muted">{s.label}</span><span className="ml-auto font-semibold tabular-nums">{money(r[s.key])}</span></p>
                      ))}
                    </div>
                  ) : null;
                }} />
                {SERIES.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />)}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </>)}
    </section>
  );
}

const BONES = [40, 55, 45, 70, 60, 85];
export function GrowthSkeleton() {
  return (
    <SkeletonRegion>
      <div className={BOX}>
        <Bone className="h-3 w-32" />
        <div className="mt-3 flex gap-8"><Bone className="h-6 w-24" /><Bone className="h-6 w-24" /></div>
        <div className="mt-2 flex h-[200px] items-end justify-around gap-3 pb-5">
          {BONES.map((h) => <Bone key={h} className="w-11 max-w-full" style={{ height: `${h}%` }} />)}
        </div>
      </div>
    </SkeletonRegion>
  );
}
