"use client";

// Home for a car company's accountant (view only): three cards across the
// top — what still has to be supported for RRA, the customs declarations
// (DMC) and the expenses — each with its latest records under it. A card and
// its "View all" open Expenses on exactly what it counts. Salaries never
// show here: expense-service leaves them out for this account.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronRight, CircleCheck, FileWarning, Receipt, RefreshCw, Ship } from "lucide-react";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import { expenseRequest } from "@/lib/expense-api";
import { useLanguage } from "@/lib/language-context";
import { loadRraLedger, type BookExpense, type RraItem } from "@/lib/rra-ledger";
import { useShopSettings } from "@/lib/shop-settings-context";

type Period = "month" | "year";
interface Group<T = BookExpense> { total: number; count: number; items: T[] }
interface Data { pending: Group<RraItem>; dmc: Group; spent: Group }

/** Records listed under each card. */
const LATEST = 10;
/** …and on a phone, where the three cards stand one above the other. */
const PHONE_ROWS = 3;
const REFRESH_MS = 60_000;

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function rangeOf(period: Period) {
  const now = new Date();
  return { from: ymd(new Date(now.getFullYear(), period === "year" ? 0 : now.getMonth(), 1)), to: ymd(now) };
}

async function loadGroup(from: string, to: string, support = ""): Promise<Group> {
  const qs = `from_date=${from}&to_date=${to}${support ? `&support=${support}` : ""}`;
  const [sum, list] = await Promise.all([
    expenseRequest(`/expenses/summary?${qs}`), expenseRequest(`/expenses?page=1&limit=${LATEST}&${qs}`),
  ]);
  // No answer is an error, never a 0 on screen.
  if (!sum?.data || !list?.data) throw new Error("no data");
  return { total: Number(sum.data.total_expenses) || 0, count: Number(sum.data.count) || 0, items: list.data.items ?? [] };
}

async function loadAll(period: Period): Promise<Data> {
  const { from, to } = rangeOf(period);
  const [pending, dmc, spent] = await Promise.all([loadRraLedger(from, to), loadGroup(from, to, "dmc"), loadGroup(from, to)]);
  // The RRA ledger comes oldest first.
  return { pending: { total: pending.total, count: pending.items.length, items: [...pending.items].reverse() }, dmc, spent };
}

export default function AccountantHome() {
  const { t } = useLanguage();
  const { currency } = useShopSettings();
  const [period, setPeriod] = useState<Period>("year");
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Only the newest request may answer (the period can change meanwhile).
  const latest = useRef(0);

  const load = useCallback(async (p: Period) => {
    const id = ++latest.current;
    setBusy(true);
    try {
      const d = await loadAll(p);
      if (id === latest.current) { setData(d); setFailed(false); }
    } catch {
      if (id === latest.current) setFailed(true);
    } finally {
      if (id === latest.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(period), 0);
    const every = setInterval(() => { if (!document.hidden) void load(period); }, REFRESH_MS);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [period, load]);

  function choose(p: Period) {
    if (p === period) return;
    setData(null); setFailed(false); setPeriod(p);
  }

  const { from, to } = rangeOf(period);
  const href = (support = "") => `/expenses?from=${from}&to=${to}${support ? `&support=${support}` : ""}`;
  const incomplete = data?.pending.items.filter((i) => i.missing.length > 0).length ?? 0;
  const records = (n: number) => `${n.toLocaleString()} ${t("expenses.records")}`;

  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-7xl space-y-2 px-3 py-3 sm:px-5 compact:max-w-[1480px] compact:py-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-base font-bold text-text">{t("nav.home")}</h1>
          <div role="group" aria-label={t("common.period")} className="flex rounded-lg border border-border bg-white p-0.5">
            {(["month", "year"] as const).map((p) => (
              <button key={p} type="button" aria-pressed={period === p} onClick={() => choose(p)}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${period === p ? "bg-ink text-white" : "text-text-muted hover:text-text"}`}>
                {t(`daterange.${p}`)}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void load(period)} disabled={busy} aria-label={t("common.refresh")} title={t("common.refresh")}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-white text-text-muted hover:text-text disabled:opacity-50">
            <RefreshCw size={13} className={busy ? "animate-spin" : ""} />
          </button>
        </div>

        {failed && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent-dark">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="flex-1">{t("acchome.load_failed")}</span>
            <button type="button" onClick={() => void load(period)} className="font-semibold underline">{t("common.retry")}</button>
          </div>
        )}

        {!data ? (!failed && <Columns />) : (
          <div className="hgv-fade-in grid items-start gap-2 md:grid-cols-3">
            <Column title={t("acchome.tax_pending")} hint={t("acchome.tax_pending_hint")} icon={<FileWarning size={15} />} tone="amber"
              value={`${currency} ${Math.round(data.pending.total).toLocaleString()}`} href={href("none")}
              note={data.pending.count === 0 ? records(0) : `${records(data.pending.count)} · ${incomplete ? t("acchome.incomplete").replace("{n}", incomplete.toLocaleString()) : t("acchome.complete")}`}
              empty={t("acchome.tax_none")} done
              items={data.pending.items.slice(0, LATEST)}
              detail={(e) => {
                const missing = (e as RraItem).missing;
                return missing.length
                  ? <span className="text-warning">{t("acchome.missing")}: {missing.map((m) => t(`acchome.miss_${m}`)).join(", ")}</span>
                  : e.supplier_name;
              }} />
            <Column title={t("acchome.dmc")} hint={t("acchome.dmc_hint")} icon={<Ship size={15} />} tone="blue"
              value={`${currency} ${Math.round(data.dmc.total).toLocaleString()}`} href={href("dmc")}
              note={records(data.dmc.count)} empty={t("acchome.dmc_none")} items={data.dmc.items}
              detail={(e) => [e.doc_ref, e.supplier_name].filter(Boolean).join(" · ")} />
            <Column title={t("nav.expenses")} hint={t("acchome.expenses_hint")} icon={<Receipt size={15} />} tone="slate"
              value={`${currency} ${Math.round(data.spent.total).toLocaleString()}`} href={href()}
              note={records(data.spent.count)} empty={t("expenses.no_expenses")} items={data.spent.items}
              detail={(e) => t(`expenses.cat.${e.category}`)} />
          </div>
        )}
      </main>
    </div>
  );
}

const TONE = {
  amber: "bg-warning-soft text-warning",
  blue:  "bg-ink-soft text-ink",
  slate: "bg-paper-dim text-text-muted",
};

/** A card and, under it, its latest records. */
function Column({ title, hint, icon, tone, value, note, href, items, detail, empty, done = false }: {
  title: string; hint: string; icon: React.ReactNode; tone: keyof typeof TONE; value: string; note: string; href: string;
  items: BookExpense[]; detail: (e: BookExpense) => React.ReactNode; empty: string; done?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <section aria-label={title} className="min-w-0 space-y-2">
      <Link href={href} className="hgv-card-hover block rounded-xl border border-border bg-white px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${TONE[tone]}`}>{icon}</span>
          <h2 className="truncate text-sm font-bold text-text">{title}</h2>
          <ChevronRight size={15} aria-hidden="true" className="ml-auto shrink-0 text-text-faint" />
        </div>
        <p className="mt-2 truncate text-lg font-bold leading-tight tabular-nums text-text" title={value}>{value}</p>
        <p className="mt-0.5 truncate text-xs font-medium text-text-muted" title={note}>{note}</p>
        <p className="mt-0.5 truncate text-xs text-text-faint" title={hint}>{hint}</p>
      </Link>

      <div className="overflow-hidden rounded-xl border border-border bg-white">
        {items.length === 0 ? (
          <p className="flex items-center justify-center gap-1.5 px-3 py-8 text-center text-xs text-text-muted">
            {done && <CircleCheck size={14} className="shrink-0 text-success" />} {empty}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {items.map((e, i) => (
                <li key={e.id} className={`px-3 py-2 compact:py-1 ${i >= PHONE_ROWS ? "max-md:hidden" : ""}`}>
                  <div className="flex items-baseline gap-2">
                    <p className="min-w-0 flex-1 truncate text-xs font-semibold text-text" title={e.title}>{e.title}</p>
                    <p className={`shrink-0 text-xs font-bold tabular-nums ${e.direction === "in" ? "text-success" : "text-text"}`}>
                      {e.direction === "in" ? "+" : ""}{Math.round(Number(e.amount)).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-baseline gap-2 text-[11px] text-text-faint">
                    <p className="min-w-0 flex-1 truncate">{detail(e) || "-"}</p>
                    <p className="shrink-0 tabular-nums">{(e.expense_date || "").slice(0, 10)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <Link href={href} className="block border-t border-border px-3 py-1.5 text-center text-xs font-semibold text-ink hover:bg-paper-dim">
              {t("dash.view_all")}
            </Link>
          </>
        )}
      </div>
    </section>
  );
}

const ROWS = [62, 78, 54, 70, 48, 82, 58, 66, 74, 52];

/** The three columns while they load, in the size of the real ones. */
function Columns() {
  return (
    <SkeletonRegion>
      <div className="grid items-start gap-2 md:grid-cols-3">
        {[0, 1, 2].map((c) => (
          <div key={c} className="space-y-2">
            <div className="rounded-xl border border-border bg-white px-3.5 py-3">
              <div className="flex items-center gap-2"><Bone className="h-7 w-7 !rounded-lg" /><Bone className="h-3 w-24" /></div>
              <Bone className="mt-3 h-4 w-32" />
              <Bone className="mt-2.5 h-2.5 w-40 max-w-full" />
              <Bone className="mb-0.5 mt-2 h-2 w-48 max-w-full" />
            </div>
            <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-border bg-white">
              {ROWS.map((w, i) => (
                <div key={i} className={`space-y-2 px-3 py-2.5 compact:py-1.5 ${i >= PHONE_ROWS ? "max-md:hidden" : ""}`}>
                  <div className="flex justify-between gap-4"><Bone className="h-2.5" style={{ width: `${ROWS[(i + c * 3) % 10]}%` }} /><Bone className="h-2.5 w-14" /></div>
                  <div className="flex justify-between gap-4"><Bone className="h-2" style={{ width: `${w / 2}%` }} /><Bone className="h-2 w-12" /></div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

/** The whole page while the app itself is still loading. */
export function AccountantHomeSkeleton() {
  return (
    <div className="min-h-screen">
      <div className="mx-auto max-w-7xl space-y-2 px-3 py-3 sm:px-5 compact:max-w-[1480px] compact:py-2">
        <div aria-hidden="true" className="flex items-center gap-2"><Bone className="mr-auto h-4 w-16" /><Bone className="h-[30px] w-40 !rounded-lg" /><Bone className="h-7 w-7 !rounded-lg" /></div>
        <Columns />
      </div>
    </div>
  );
}
