"use client";

// Home page of Higoverse's staff: how Higoverse grows day by day, the same
// figures for everyone, from what the whole team records in Income and
// Expenses. Salaries and tax clients' payments aren't in them (the server
// leaves both out, and the page says so).

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { CalendarDays, Receipt, Table2, TrendingDown, TrendingUp, Wallet, X } from "lucide-react";
import { getHvGrowth, type HvGrowth } from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import { usePageLoading } from "@/lib/page-load";
import SmartCard, { SMART_GRID_SMALL, SMART_PANEL, SMART_TITLE, SmartCardBones } from "@/app/components/dashboard/SmartCard";
import { ChartSkeleton } from "@/app/components/ui/Skeleton";
import { TOOLTIP_STYLE } from "./insight-ui";

const S1 = "var(--hgv-series-1)";
const S2 = "var(--hgv-series-2)";
const GRID = "var(--hgv-chart-grid)";
const AXIS = { fontSize: 11, fill: "var(--hgv-chart-axis)" };
const LOCALE: Record<string, string> = { fr: "fr-FR", zh: "zh-CN", sw: "sw", rw: "en-GB", en: "en-GB" };
const RANGES = [7, 30, 90] as const;

const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "-" : ""}${money(Math.abs(n))}`;
const short = (n: number) => {
  const a = Math.abs(n);
  return a >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : a >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : String(n);
};
const tip = (v: unknown) => `Rwf ${money(Number(v))}`;

export default function StaffHome({ t, lang }: { t: (k: string) => string; lang: string }) {
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const [data, setData] = useState<HvGrowth | null>(null);
  const [asTable, setAsTable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  usePageLoading(data === null && !error);

  const load = useCallback(async () => {
    try { setData(await getHvGrowth(range)); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : t("admin.err_load")); }
  }, [range, t]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads when the page opens and when the range changes
  useEffect(() => { void load(); }, [load]);
  useAutoRefresh(() => void load(), 5 * 60_000, ["auth"]);

  // Each day, with what was left after expenses since the first day shown.
  const rows = useMemo(() => {
    const day = new Intl.DateTimeFormat(LOCALE[lang] ?? "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    return (data?.days ?? []).reduce<{ day: string; label: string; income: number; expenses: number; total: number }[]>((out, d) => {
      out.push({ ...d, label: day.format(new Date(`${d.day}T00:00:00Z`)), total: (out.at(-1)?.total ?? 0) + d.income - d.expenses });
      return out;
    }, []);
  }, [data, lang]);

  const now = rows.at(-1);
  const net = data ? data.month.income - data.month.expenses : 0;
  /** This month so far against the same days of last month. */
  const versus = (a: number, b: number) => (b > 0 ? `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}% ${t("hgr.vs_last")}` : t("hgr.no_last"));
  const empty = rows.every((r) => !r.income && !r.expenses);
  const legend = (color: string, label: string) => (
    <span className="flex items-center gap-1.5 text-[11px] text-gray-600"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: color }} /> {label}</span>
  );

  return (
    <div className="space-y-2">
      {!data ? <SmartCardBones n={4} small /> : (
        <div className={`hgv-fade-in ${SMART_GRID_SMALL}`}>
          <SmartCard small title={t("hgr.income_today")} value={`Rwf ${money(now?.income ?? 0)}`} icon={CalendarDays} note={`${t("hgr.expenses")}: Rwf ${money(now?.expenses ?? 0)}`} />
          <SmartCard small title={t("hgr.income_month")} value={`Rwf ${money(data.month.income)}`} icon={Wallet} note={versus(data.month.income, data.previous.income)} />
          <SmartCard small title={t("hgr.expenses_month")} value={`Rwf ${money(data.month.expenses)}`} icon={Receipt} note={versus(data.month.expenses, data.previous.expenses)} />
          <SmartCard small title={t("hgr.net_month")} value={`Rwf ${signed(net)}`} icon={net < 0 ? TrendingDown : TrendingUp} tone={net < 0 ? "orange" : "blue"} note={t("hgr.net_note")} />
        </div>
      )}

      <section className={`${SMART_PANEL} !px-3 !pb-2 !pt-1.5`}>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 lg:grid lg:grid-cols-[1fr_auto_1fr]">
          <div role="group" aria-label={t("hgr.range")} className="flex gap-0.5 justify-self-start rounded-md bg-slate-100 p-0.5 max-lg:order-last">
            {RANGES.map((n) => (
              <button key={n} type="button" aria-pressed={range === n} onClick={() => setRange(n)}
                className={`rounded px-2 py-0.5 text-[11.5px] font-semibold ${range === n ? "bg-white text-[#0a66c2] shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
                {t("hgr.days").replace("{n}", String(n))}
              </button>
            ))}
          </div>
          <h2 className={`${SMART_TITLE} !text-[16px]`}>{t("hgr.title")}</h2>
          <button type="button" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}
            className="flex items-center gap-1 justify-self-end rounded-md border border-gray-200 px-2 py-1 text-[11.5px] font-medium text-gray-600 hover:bg-gray-50">
            <Table2 size={12} /> {t(asTable ? "admin.show_charts" : "admin.show_table")}
          </button>
        </div>

        {error && (
          <p role="alert" className="mb-1 flex items-center gap-2 bg-red-50 px-2 py-1 text-xs text-red-700">
            {error}
            <button onClick={() => setError(null)} aria-label={t("common.close")} className="ml-auto text-red-400"><X size={14} /></button>
          </p>
        )}

        {!data ? (error ? null : <ChartSkeleton className="h-[330px]" />) : asTable ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums text-slate-700">
              <thead className="border-b border-slate-200 bg-slate-50 text-[10.5px] uppercase text-slate-500">
                <tr className="[&>th]:px-1.5 [&>th]:py-[3px] [&>th]:text-right [&>th]:font-bold">
                  <th className="!text-left" data-primary>{t("sinc.day")}</th><th>{t("hgr.income")}</th><th>{t("hgr.expenses")}</th><th>{t("hgr.total")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...rows].reverse().map((r) => (
                  <tr key={r.day} className="[&>td]:px-1.5 [&>td]:py-px [&>td]:text-right">
                    <td className="!text-left">{r.label}</td><td>{money(r.income)}</td><td>{money(r.expenses)}</td><td className="font-semibold">{signed(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : empty ? (
          <p className="py-12 text-center text-xs font-semibold text-gray-400">{t("hgr.none")}</p>
        ) : (
          <div className="space-y-3">
            <figure>
              <figcaption className="mb-1">
                <p className="text-xs font-semibold text-gray-800">{t("hgr.total")}</p>
                <p className="text-[11px] text-gray-500">{t("hgr.total_hint")}</p>
              </figcaption>
              <ResponsiveContainer width="100%" height={170}>
                <AreaChart data={rows} margin={{ left: -8, right: 22, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={short} />
                  <ReferenceLine y={0} stroke="var(--hgv-chart-axis)" />
                  <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "inherit" }} cursor={{ stroke: "var(--hgv-chart-axis)" }} formatter={tip} />
                  <Area type="linear" dataKey="total" name={t("hgr.total")} stroke={S1} strokeWidth={2} fill={S1} fillOpacity={0.12} dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--color-paper, #fff)" }} />
                </AreaChart>
              </ResponsiveContainer>
            </figure>
            <figure>
              <figcaption className="mb-1 flex flex-wrap items-center gap-x-3">
                <p className="text-xs font-semibold text-gray-800">{t("hgr.per_day")}</p>
                {legend(S1, t("hgr.income"))}{legend(S2, t("hgr.expenses"))}
              </figcaption>
              <ResponsiveContainer width="100%" height={150}>
                <BarChart data={rows} margin={{ left: -8, right: 22, top: 8, bottom: 0 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} tickFormatter={short} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: "inherit" }} cursor={{ fill: GRID, opacity: 0.5 }} formatter={tip} />
                  <Bar dataKey="income" name={t("hgr.income")} fill={S1} radius={[4, 4, 0, 0]} maxBarSize={18} />
                  <Bar dataKey="expenses" name={t("hgr.expenses")} fill={S2} radius={[4, 4, 0, 0]} maxBarSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </figure>
          </div>
        )}
        <p className="mt-1 text-[10.5px] text-slate-500">{t("hgr.not_counted")}</p>
      </section>
    </div>
  );
}
