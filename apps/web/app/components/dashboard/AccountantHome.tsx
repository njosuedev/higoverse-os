"use client";

// Home for a car company's accountant (view only): the "tax file". One bar
// says how much of the spending has its tax paper (EBM receipt, withholding
// tax, customs declaration) and how much is still pending; each card under it
// is one part of that bar, marked with the same shade. Then what to complete
// and the latest expenses. Only blue and, for what is pending, amber.
// Salaries never show here: expense-service leaves them out for this account.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CircleCheck, RefreshCw } from "lucide-react";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import { expenseRequest } from "@/lib/expense-api";
import { useLanguage } from "@/lib/language-context";
import { loadRraLedger, type BookExpense, type RraItem } from "@/lib/rra-ledger";
import { useShopSettings } from "@/lib/shop-settings-context";

type Period = "month" | "year";
interface Sum { total: number; count: number }
interface Data { pending: Sum & { items: RraItem[] }; ebm: Sum; wht: Sum; dmc: Sum; spent: Sum; latest: BookExpense[] }

/** Records listed in each list at first… */
const LATEST = 10;
/** …and on a phone, where the lists stand one above the other. */
const PHONE_ROWS = 5;
const REFRESH_MS = 60_000;

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function rangeOf(period: Period) {
  const now = new Date();
  return { from: ymd(new Date(now.getFullYear(), period === "year" ? 0 : now.getMonth(), 1)), to: ymd(now) };
}

async function loadSum(qs: string, support = ""): Promise<Sum> {
  const res = await expenseRequest(`/expenses/summary?${qs}${support ? `&support=${support}` : ""}`);
  // No answer is an error, never a 0 on screen.
  if (!res?.data) throw new Error("no data");
  return { total: Number(res.data.total_expenses) || 0, count: Number(res.data.count) || 0 };
}

async function loadAll(period: Period): Promise<Data> {
  const { from, to } = rangeOf(period);
  const qs = `from_date=${from}&to_date=${to}`;
  const [pending, ebm, wht, dmc, spent, list] = await Promise.all([
    loadRraLedger(from, to), loadSum(qs, "ebm"), loadSum(qs, "wht"), loadSum(qs, "dmc"), loadSum(qs),
    expenseRequest(`/expenses?page=1&limit=${LATEST}&${qs}`),
  ]);
  if (!list?.data) throw new Error("no data");
  return { pending: { total: pending.total, count: pending.items.length, items: pending.items }, ebm, wht, dmc, spent, latest: list.data.items ?? [] };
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
  // Papers to complete: the biggest amounts first.
  const todo = (data?.pending.items ?? []).filter((i) => i.missing.length > 0).sort((a, b) => b.amount - a.amount);
  const money = (n: number) => `${currency} ${Math.round(n).toLocaleString()}`;
  const records = (n: number) => `${n.toLocaleString()} ${t("expenses.records")}`;

  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-7xl space-y-2 px-3 py-3 sm:px-5 compact:max-w-[1480px] compact:py-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-base font-bold text-text">{t("acchome.title")}</h1>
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
          <div className="hgv-fade-in space-y-2">
            <Coverage data={data} />
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
              <Card title={t("acchome.tax_pending")} mark={SHADE.none} value={money(data.pending.total)} note={records(data.pending.count)} hint={t("acchome.tax_pending_hint")} href={href("none")} />
              <Card title={t("acchome.dmc")} mark={SHADE.dmc} value={money(data.dmc.total)} note={records(data.dmc.count)} hint={t("acchome.dmc_hint")} href={href("dmc")} />
              <Card title={t("nav.expenses")} value={money(data.spent.total)} note={records(data.spent.count)} hint={t("acchome.expenses_hint")} href={href()} />
              <Card title={t("rra.support_ebm")} mark={SHADE.ebm} value={money(data.ebm.total)} note={records(data.ebm.count)} hint={t("acchome.ebm_hint")} href={href("ebm")} />
              <Card title={t("rra.support_wht")} mark={SHADE.wht} value={money(data.wht.total)} note={records(data.wht.count)} hint={t("acchome.wht_hint")} href={href("wht")} />
              <Card title={t("acchome.todo")} value={todo.length.toLocaleString()} note={t("acchome.todo_of").replace("{n}", data.pending.count.toLocaleString())} hint={t("acchome.todo_hint")} href="#todo" />
            </div>
            <div className="grid items-start gap-2 md:grid-cols-2">
              <List key={period} id="todo" title={t("acchome.todo")} items={todo} empty={t("acchome.tax_none")} done
                detail={(e) => <span className="text-warning">{t("acchome.missing")}: {(e as RraItem).missing.map((m) => t(`acchome.miss_${m}`)).join(", ")}</span>} />
              <List title={t("acchome.latest")} items={data.latest} empty={t("expenses.no_expenses")} href={href()}
                detail={(e) => t(`expenses.cat.${e.category}`)} />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

/** One shade for each part of the bar, repeated on its card. */
const SHADE = { ebm: "bg-ink", wht: "bg-ink/60", dmc: "bg-ink/30", none: "bg-[#e3a23c]" };

/** How much of the spending has its tax paper. Taxes paid need none, so they
 *  are left out of the bar. */
function Coverage({ data }: { data: Data }) {
  const { t } = useLanguage();
  const parts = [
    { key: "ebm", label: t("rra.support_ebm"), n: data.ebm.total },
    { key: "wht", label: t("rra.support_wht"), n: data.wht.total },
    { key: "dmc", label: t("acchome.dmc"), n: data.dmc.total },
    { key: "none", label: t("acchome.tax_pending"), n: data.pending.total },
  ] as const;
  const all = parts.reduce((sum, p) => sum + p.n, 0);
  // Rounded down: never 100% while something is still pending.
  const covered = all > 0 ? Math.floor(((all - data.pending.total) / all) * 100) : 0;
  const share = (n: number) => (n > 0 && n / all < 0.01 ? "<1%" : `${Math.round((n / all) * 100)}%`);
  return (
    <section aria-label={t("acchome.covered")} className="rounded-xl border border-border bg-white px-3.5 py-3">
      {all === 0 ? <p className="text-xs text-text-muted">{t("expenses.no_expenses")}</p> : (<>
        <p className="flex items-baseline gap-2">
          <span className="text-lg font-bold leading-tight tabular-nums text-text">{covered}%</span>
          <span className="text-xs text-text-muted">{t("acchome.covered")}</span>
        </p>
        <div aria-hidden="true" className="mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
          {parts.filter((p) => p.n > 0).map((p) => <span key={p.key} className={`min-w-1 ${SHADE[p.key]}`} style={{ flex: `${p.n / all} 1 0%` }} />)}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-text-muted">
          {parts.map((p) => (
            <li key={p.key} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2 w-2 rounded-sm ${SHADE[p.key]}`} />{p.label} <b className="font-semibold tabular-nums text-text">{share(p.n)}</b>
            </li>
          ))}
        </ul>
      </>)}
    </section>
  );
}

/** One figure; `mark` is its shade in the bar above. */
function Card({ title, mark, value, note, hint, href }: {
  title: string; mark?: string; value: string; note: string; hint: string; href: string;
}) {
  return (
    <Link href={href} className="hgv-card-hover block min-w-0 rounded-xl border border-border bg-white px-3.5 py-2.5">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold text-text-muted">
        {mark && <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-sm ${mark}`} />}
        <span className="truncate" title={title}>{title}</span>
      </h2>
      <p className="mt-1 truncate text-[17px] font-bold leading-tight tabular-nums text-text" title={value}>{value}</p>
      <p className="mt-0.5 truncate text-[11px] text-text-faint" title={`${note} · ${hint}`}>{note}<span className="max-md:hidden"> · {hint}</span></p>
    </Link>
  );
}

/** A list of records. With `href`, "View all" opens Expenses; without, it
 *  shows the rest here. */
function List({ id, title, items, detail, empty, href, done = false }: {
  id?: string; title: string; items: BookExpense[]; detail: (e: BookExpense) => React.ReactNode; empty: string; href?: string; done?: boolean;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const more = "block w-full border-t border-border px-3 py-1.5 text-center text-xs font-semibold text-ink hover:bg-paper-dim";
  return (
    <section id={id} aria-label={title} className="min-w-0 scroll-mt-20 overflow-hidden rounded-xl border border-border bg-white">
      <h2 className="border-b border-border px-3 py-2 text-xs font-bold text-text">{title}</h2>
      {items.length === 0 ? (
        <p className="flex items-center justify-center gap-1.5 px-3 py-8 text-center text-xs text-text-muted">
          {done && <CircleCheck size={14} className="shrink-0 text-success" />} {empty}
        </p>
      ) : (<>
        <ul className="divide-y divide-slate-100">
          {(open ? items : items.slice(0, LATEST)).map((e, i) => (
            <li key={e.id} className={`px-3 py-2 compact:py-1 ${!open && i >= PHONE_ROWS ? "max-md:hidden" : ""}`}>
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
        {href ? <Link href={href} className={more}>{t("dash.view_all")}</Link>
          : !open && items.length > PHONE_ROWS && (
            <button type="button" onClick={() => setOpen(true)} className={`${more} ${items.length <= LATEST ? "md:hidden" : ""}`}>
              {t("dash.view_all")} ({items.length.toLocaleString()})
            </button>
          )}
      </>)}
    </section>
  );
}

const ROWS = [62, 78, 54, 70, 48, 82, 58, 66, 74, 52];

/** The bar, the cards and the lists while they load, in their real size. */
function Columns() {
  return (
    <SkeletonRegion>
      <div className="space-y-2">
      <div className="rounded-xl border border-border bg-white px-3.5 py-3">
        <Bone className="h-4 w-56 max-w-full" /><Bone className="mt-3 h-2.5 w-full" /><Bone className="mt-3 h-2 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="rounded-xl border border-border bg-white px-3.5 py-2.5">
            <Bone className="mt-0.5 h-2.5 w-20" /><Bone className="mt-2.5 h-4 w-32 max-w-full" /><Bone className="mb-0.5 mt-2 h-2 w-44 max-w-full" />
          </div>
        ))}
      </div>
      <div className="grid items-start gap-2 md:grid-cols-2">
        {[0, 1].map((c) => (
          <div key={c} className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-border bg-white">
            <div className="px-3 py-2.5"><Bone className="h-3 w-28" /></div>
            {ROWS.map((w, i) => (
              <div key={i} className={`space-y-2 px-3 py-2.5 compact:py-1.5 ${i >= PHONE_ROWS ? "max-md:hidden" : ""}`}>
                <div className="flex justify-between gap-4"><Bone className="h-2.5" style={{ width: `${ROWS[(i + c * 3) % 10] / 1.5}%` }} /><Bone className="h-2.5 w-14" /></div>
                <div className="flex justify-between gap-4"><Bone className="h-2" style={{ width: `${w / 2}%` }} /><Bone className="h-2 w-12" /></div>
              </div>
            ))}
          </div>
        ))}
      </div>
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
