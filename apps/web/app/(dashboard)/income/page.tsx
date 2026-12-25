"use client";

// Income: money the business earns outside its sales (services,
// commissions, interest…), next to Expenses. "Money received" kept in
// Expenses is counted here too (lib/income.ts); rentals are not: they are
// recorded in Sales → Rentals. Reports and Home add income to the profit.
// The owner of a car company also sees here the money received from car
// sales and booking fees (lib/car-money.ts): read only, changed in Sales.

import { useAutoRefresh } from "@/lib/hooks";
import CurrencyAmountField from "@/app/components/finance/CurrencyAmountField";
import { currencyForm, currencyPayload, isForeign, originalAmount, rememberRate, type PayCurrency } from "@/lib/currency";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRightLeft, Download, ExternalLink, FileSpreadsheet, FileText, Paperclip, Pencil, Plus, RefreshCw, Search, Trash2, TrendingUp, Upload, X, History } from "lucide-react";
import { SMART_PANEL, SMART_TITLE } from "@/app/components/dashboard/SmartCard";
import { IncomeFigures, IncomeRows } from "@/app/components/dashboard/PageSkeletons";
import { exportIncomeExpensePdf } from "@/lib/statement-pdf";
import { downloadIncomeTemplate, exportIncomeExcel, exportIncomePdf, importIncomeFile } from "@/lib/income-files";
import { useLanguage } from "@/lib/language-context";
import DeepLink from "@/app/components/DeepLink";
import DateRangeFilter from "@/app/components/ui/DateRangeFilter";
import { askConfirm, notify } from "@/lib/dialogs";
import { useAuth } from "@/lib/auth-context";
import CorrectionHistory from "@/app/components/finance/CorrectionHistory";
import { settingsRequest } from "@/lib/settings-api";
import {
  apiError, CAR_MONEY_SOURCES, CORRECTION_ROLES, deleteIncome, EXPENSE_CATEGORIES, incomeProof, incomeTotals, INCOME_SOURCES, isCarMoney, listIncomes, moveIncomeToExpense, saveIncome,
  type Income, type IncomeInput, type IncomeMethod, type IncomeSource, type IncomeTotals, type Scope,
} from "@/lib/income";
import { carMoney, seesCarMoney } from "@/lib/car-money";
import { usePageLoading } from "@/lib/page-load";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const money = (n: number) => Math.round(n || 0).toLocaleString();

const apiDetail = apiError;

type ExpenseMethod = "mtn" | "bank";
interface Form { title: string; source: IncomeSource; amount: string; date: string; method: IncomeMethod | ""; payer: string; reference: string; notes: string; scope: Scope; currency: PayCurrency; rate: string }
const emptyForm = (): Form => ({ title: "", source: "services", amount: "", date: ymd(new Date()), method: "", payer: "", reference: "", notes: "", scope: "rwanda", currency: "RWF", rate: "" });
const asExpenseMethod = (m?: string | null): ExpenseMethod | "" => (m === "mtn" || m === "bank" ? m : "");

const NOTHING: IncomeTotals = { total: 0, recorded: 0, recordedCount: 0, rentals: 0, rentalsCount: 0, fromExpenses: 0, abroad: 0, rwanda: 0 };

export default function IncomePage() {
  const { t, layout } = useLanguage();
  const isCar = layout === "car";
  const now = new Date();
  const [from, setFrom] = useState(ymd(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(ymd(now));
  const [source, setSource] = useState<IncomeSource | "">("");
  // Shown by default: income received in Rwanda ("" = abroad and Rwanda).
  const [scopeFilter, setScopeFilter] = useState<Scope | "">("rwanda");
  const [search, setSearch] = useState("");
  // Sent to the server once typing pauses: the list and the totals then
  // cover every matching record of the period.
  const [searchQ, setSearchQ] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setSearchQ(search.trim()), 350);
    return () => clearTimeout(id);
  }, [search]);
  const [items, setItems] = useState<Income[]>([]);
  const [totals, setTotals] = useState<IncomeTotals | null>(null);
  const [currency, setCurrency] = useState("RWF");
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<Form | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // "Move to Expenses": income that was really money spent. Owner, admin or
  // accountant only, with a reason and a confirmation; recorded in the
  // correction history.
  const { user } = useAuth();
  const canCorrect = CORRECTION_ROLES.has(user?.role ?? "");
  const withCarMoney = seesCarMoney(isCar, user?.role);
  const [carMoneyMissing, setCarMoneyMissing] = useState(false);
  const [moving, setMoving] = useState<{ i: Income; category: string; method: ExpenseMethod | ""; reason: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);

  /** Runs a file action (template, import, Excel, PDF) one at a time. */
  async function withFile(job: () => Promise<void>) {
    if (fileBusy) return;
    setFileBusy(true);
    try { await job(); } catch { notify(t("common.error")); } finally { setFileBusy(false); }
  }
  async function onImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await withFile(async () => {
      const r = await importIncomeFile(file);
      if (!r) { notify(t("expenses.import_failed_msg")); return; }
      const shown = r.failedRows.slice(0, 15).join(", ") + (r.failedRows.length > 15 ? "…" : "");
      notify(`${t("expenses.import_summary_imported")} ${r.imported} ${t("expenses.import_summary_records")}` +
        (r.failedRows.length ? ` · ${r.failedRows.length} ${t("expenses.import_summary_failed")} (${t("expenses.import_rows")} ${shown})` : "") + ".",
        r.failedRows.length ? "warning" : "success");
      await load();
    });
  }

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      let missing = false;
      const [list, tot, fromSales] = await Promise.all([
        listIncomes({ from: from || undefined, to: to || undefined, search: searchQ }),
        isCarMoney(source) ? NOTHING : incomeTotals(from || undefined, to || undefined, false, { search: searchQ, source }),
        withCarMoney ? carMoney({ from, to, search: searchQ }, t).catch(() => { missing = true; return [] as Income[]; }) : [],
      ]);
      // Car sales and booking fees count in the page's totals like the rest.
      const sold = fromSales.filter((i) => !source || i.source === source).reduce((s, i) => s + i.amount, 0);
      setCarMoneyMissing(missing);
      setItems([...list, ...fromSales].sort((a, b) => (b.income_date || "").slice(0, 10).localeCompare((a.income_date || "").slice(0, 10))));
      setTotals({ ...tot, total: tot.total + sold, rwanda: tot.rwanda + sold });
    } catch (e) { if (!quiet) notify(apiDetail(e, t("common.error"))); }
    finally { if (!quiet) setLoading(false); }
  }, [from, to, searchQ, source, withCarMoney, t]);

  useEffect(() => { void load(); }, [load]);
  useAutoRefresh(() => void load(true));
  useEffect(() => {
    settingsRequest("/settings").then((s) => s?.data?.currency && setCurrency(s.data.currency)).catch(() => {});
  }, []);

  usePageLoading(loading);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((i) => !source || i.source === source)
      .filter((i) => !isCar || !scopeFilter || (i.scope ?? "rwanda") === scopeFilter)
      .filter((i) => !q || [i.title, i.payer, i.reference, i.notes].some((x) => (x || "").toLowerCase().includes(q)));
  }, [items, source, scopeFilter, isCar, search]);

  const bySource = useMemo(() => {
    const m: Record<string, number> = {};
    items.forEach((i) => { m[i.source] = (m[i.source] ?? 0) + i.amount; });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, [items]);

  function openNew() { setEditingId(null); setForm(emptyForm()); }
  function openEdit(i: Income) {
    setEditingId(i.id);
    setForm({
      title: i.title, source: i.source, ...currencyForm(i), date: (i.income_date || "").slice(0, 10),
      method: i.payment_method ?? "", payer: i.payer ?? "", reference: i.reference ?? "", notes: i.notes ?? "",
      scope: i.scope === "abroad" ? "abroad" : "rwanda",
    });
  }
  const set = (p: Partial<Form>) => setForm((f) => (f ? { ...f, ...p } : f));

  async function submit() {
    if (!form) return;
    if (!form.title.trim()) { notify(t("income.err_title")); return; }
    if (!(Number(form.amount) > 0)) { notify(t("income.err_amount")); return; }
    if (isForeign(form.currency) && !(Number(form.rate) > 0)) { notify(t("money.rate_needed").replace("{cur}", form.currency)); return; }
    if (!form.date) { notify(t("income.err_date")); return; }
    const body: IncomeInput = {
      title: form.title.trim(), source: form.source, ...currencyPayload(form.amount, form.currency, form.rate), income_date: `${form.date}T00:00:00`,
      payment_method: form.method || null, payer: form.payer.trim() || null, reference: form.reference.trim() || null, notes: form.notes.trim() || null,
      scope: isCar ? form.scope : "rwanda",
    };
    rememberRate(form.currency, form.rate);
    setBusy(true);
    try {
      await saveIncome(body, editingId ?? undefined);
      notify(t("income.saved"), "success");
      setForm(null);
      setEditingId(null);
      await load();
    } catch (e) { notify(apiDetail(e, t("common.error"))); }
    finally { setBusy(false); }
  }

  async function confirmMove() {
    if (!moving) return;
    if (!moving.method) { notify(t("move.err_method")); return; }
    const reason = moving.reason.trim();
    if (reason.length < 5) { notify(t("move.err_reason")); return; }
    const ok = await askConfirm({
      title: t("move.confirm_title"),
      message: t("move.confirm_to_expense").replace("{title}", moving.i.title).replace("{amount}", money(moving.i.amount)),
      confirmLabel: t("move.to_expenses"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await moveIncomeToExpense(moving.i.id, moving.category, reason, moving.method);
      setMoving(null);
      notify(t("move.done_expense"), "success");
      await load();
    } catch (e) { notify(apiDetail(e, t("common.error"))); }
    finally { setBusy(false); }
  }

  /** Opens the receipts kept with an income, each in a new tab. */
  async function showProof(i: Income) {
    try {
      const files = await incomeProof(i.id);
      if (!files.length) { notify(t("expenses.no_proof_msg")); return; }
      for (const f of files) {
        const blob = await (await fetch(f.data)).blob();
        window.open(URL.createObjectURL(blob), "_blank", "noopener");
      }
    } catch { notify(t("expenses.load_proof_error")); }
  }

  async function remove(i: Income) {
    if (!(await askConfirm({ message: t("income.delete_q"), danger: true }))) return;
    try { await deleteIncome(i.id); await load(); } catch (e) { notify(apiDetail(e, t("common.delete_failed"))); }
  }

  const inputCls = "w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#0a66c2]/30 focus:border-[#0a66c2]";
  const label = (k: string, req = false) => <label className="block text-[11px] font-medium text-slate-500 mb-0.5">{t(k)}{req && <span className="text-red-400"> *</span>}</label>;
  const methodLabel = (m?: string | null) => (m === "mtn" ? "MTN MoMo" : m === "airtel" ? "Airtel Money" : m === "bank" ? t("income.method_bank") : m === "cash" ? t("income.method_cash") : "");

  return (
    <div className="min-h-screen">
      <DeepLink keys={["new"]} onParams={(p) => { if (p.get("new") === "1") openNew(); }} />
      {showHistory && <CorrectionHistory onClose={() => setShowHistory(false)} />}
      <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3 sm:py-4 compact:max-w-[1480px] compact:py-2">
        {/* Header */}
        <div className="rounded-xl mb-2 overflow-hidden border border-slate-200 bg-white">
          <div className="flex items-center gap-2 px-4 pt-3 pb-2 flex-wrap">
            <TrendingUp size={16} className="text-[#0a66c2] shrink-0" />
            <div className="mr-auto">
              <h1 className="text-sm font-bold text-slate-900">{t("income.title")}</h1>
              <p className="text-xs text-slate-500">{t(withCarMoney ? "income.hint_car" : "income.hint")}</p>
            </div>
            <button onClick={() => setShowHistory(true)} title={t("move.history")} className="w-8 h-8 compact:w-6 compact:h-6 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-800">
              <History size={13} />
            </button>
            <button onClick={() => void load()} title={t("common.refresh")} className="w-8 h-8 compact:w-6 compact:h-6 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-[#0a66c2]">
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            </button>
            <div className="flex items-center gap-1">
              {([
                ["template", Download, t("common.template"), () => withFile(() => downloadIncomeTemplate(isCar))],
                ["excel", FileSpreadsheet, "Excel", () => withFile(() => exportIncomeExcel(rows, { from, to, currency, isCar }))],
                ["pdf", FileText, "PDF", () => withFile(() => exportIncomePdf(rows, { from, to, currency, isCar }))],
                ["statement", FileText, t("money.statement_pdf"), () => withFile(() => exportIncomeExpensePdf({ from, to, currency, isCar, scope: scopeFilter, search: searchQ, carMoney: withCarMoney }))],
              ] as const).map(([k, Icon, label, run]) => (
                <button key={k} onClick={() => void run()} disabled={fileBusy || (k !== "template" && k !== "statement" && rows.length === 0)}
                  title={k === "statement" ? t("money.statement_hint") : undefined}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-[#0a66c2] hover:text-[#0a66c2] disabled:opacity-40">
                  <Icon size={12} /> {label}
                </button>
              ))}
              <label className={`flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-[#0a66c2] hover:text-[#0a66c2] ${fileBusy ? "pointer-events-none opacity-40" : ""}`}>
                <Upload size={12} /> {t("common.import")}
                <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => void onImport(e)} />
              </label>
            </div>
            <button onClick={openNew} className="flex items-center gap-1.5 text-white text-xs font-bold px-3 py-2 rounded-lg bg-[#0a66c2] hover:opacity-90">
              <Plus size={13} strokeWidth={3} /> {t("income.new")}
            </button>
          </div>
          <div className="flex items-center gap-2 px-4 pb-3 flex-wrap">
            <select value={source} onChange={(e) => setSource(e.target.value as IncomeSource | "")}
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white">
              <option value="">{t("income.all_sources")}</option>
              {[...(withCarMoney ? CAR_MONEY_SOURCES : []), ...INCOME_SOURCES].map((s) => <option key={s} value={s}>{t(`income.src_${s}`)}</option>)}
            </select>
            {isCar && <select value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value as Scope | "")}
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white">
              <option value="">{t("scope.all")}</option>
              <option value="abroad">{t("scope.abroad")}</option>
              <option value="rwanda">{t("scope.rwanda")}</option>
            </select>}
            <DateRangeFilter from={from} to={to} onFrom={setFrom} onTo={setTo} onClear={() => { setFrom(""); setTo(""); }} />
            <div className="hgv-search hgv-search--sm hgv-page-search ml-auto w-full sm:w-64">
              <Search size={15} className="hgv-search-icon" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("income.search")} className="hgv-search-input text-sm" />
              {search && <button type="button" onClick={() => setSearch("")} className="hgv-search-clear"><X size={13} /></button>}
            </div>
          </div>
        </div>

        {carMoneyMissing && (
          <p className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">{t("income.car_missing")}</p>
        )}

        {/* Figures: no zeros before they are known */}
        {loading && rows.length === 0 ? <IncomeFigures /> : (
        <div className="hgv-stat-row grid grid-cols-2 lg:grid-cols-4 gap-2 mb-2">
          <Figure label={isCar && scopeFilter ? `${t("income.total")} · ${t(scopeFilter === "abroad" ? "scope.abroad_short" : "scope.rwanda_short")}` : t("income.total")}
            value={`${currency} ${money(isCar && scopeFilter ? (totals?.[scopeFilter] ?? 0) : (totals?.total ?? 0))}`}
            detail={`${rows.length} ${t("income.records")}`} strong />
          {isCar
            ? <Figure label={t("scope.split")} value={money(totals?.rwanda ?? 0)} detail={`${t("scope.rwanda_short")} · ${t("scope.abroad_short")} ${money(totals?.abroad ?? 0)}`} />
            : <Figure label={t("income.recorded_here")} value={money(totals?.recorded ?? 0)} detail={`${totals?.recordedCount ?? 0} ${t("income.records")}`} />}
          <Figure label={t("income.top_source")} value={bySource[0] ? t(`income.src_${bySource[0][0]}`) : "-"} detail={bySource[0] ? money(bySource[0][1]) : t("common.no_data")} />
          <Figure label={t("income.from_expenses")} value={money(totals?.fromExpenses ?? 0)} detail={t("income.from_expenses_hint")} />
        </div>
        )}

        {/* By source */}
        {bySource.length > 1 && (
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 mb-2">
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {bySource.map(([s, v]) => {
                const pct = totals?.total ? Math.round((v / totals.total) * 100) : 0;
                return (
                  <div key={s} className="min-w-[120px]">
                    <p className="text-[11px] font-semibold text-slate-500">{t(`income.src_${s}`)} · {pct}%</p>
                    <p className="text-sm font-bold tabular-nums text-slate-800">{money(v)}</p>
                    <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-[#0a66c2]" style={{ width: `${pct}%` }} /></div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* List */}
        <div className={`${SMART_PANEL} hgv-grid-actions`}>
          <h2 className={`mb-2 ${SMART_TITLE}`}>{source ? t(`income.src_${source}`) : t("income.title")}</h2>
          {loading && rows.length === 0 ? (
            <IncomeRows />
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center py-14 text-center px-4">
              <TrendingUp size={30} className="text-slate-200 mb-2" />
              <p className="text-sm font-medium text-slate-500">{t("income.none")}</p>
              <button onClick={openNew} className="mt-3 flex items-center gap-1.5 text-white text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0a66c2]">
                <Plus size={12} /> {t("income.new")}
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    {[t("common.date"), t("income.what"), t("income.amount"), t("income.source"), t("income.payer"), t("income.method"), t("income.reference"), ""].map((h, k) => (
                      <th key={k} data-primary={k === 1 ? "" : undefined} className="whitespace-nowrap px-2.5 py-2 text-[11px] font-bold uppercase tracking-wide">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-2.5 py-1.5 tabular-nums">{(i.income_date || "").slice(0, 10)}</td>
                      <td className="px-2.5 py-1.5 font-semibold text-slate-800">{i.title}
                        {isCar && i.scope === "abroad" && <span className="ml-1.5 inline-flex rounded bg-indigo-50 border border-indigo-200 px-1 text-[10px] font-semibold text-indigo-700 align-middle">{t("scope.abroad_short")}</span>}
                        {i.corrected && <span title={t("move.corrected_tag_hint")} className="ml-1.5 inline-flex rounded bg-amber-50 border border-amber-200 px-1 text-[10px] font-semibold text-amber-700 align-middle">{t("move.corrected_tag")}</span>}
                        {i.automatic && i.notes && <span className="ml-1.5 text-[11px] font-normal text-slate-500">{i.notes}</span>}
                      </td>
                      <td className={`whitespace-nowrap px-2.5 py-1.5 font-bold tabular-nums ${i.amount < 0 ? "text-red-600" : "text-[#0a66c2]"}`}>{i.amount > 0 ? "+" : ""}{money(i.amount)}
                        {originalAmount(i) && <span className="ml-1.5 text-[10px] font-semibold text-slate-500" title={`1 ${i.currency} = ${i.exchange_rate} RWF`}>{originalAmount(i)}</span>}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5">{t(`income.src_${i.source}`)}</td>
                      <td className="px-2.5 py-1.5">{i.payer || "-"}</td>
                      <td className="whitespace-nowrap px-2.5 py-1.5">{methodLabel(i.payment_method) || "-"}</td>
                      <td className="px-2.5 py-1.5">{i.reference || "-"}</td>
                      <td className="px-2.5 py-1">
                        {i.automatic ? (
                          <Link href="/sales" title={t("income.car_open")} aria-label={t("income.car_open")} className="w-8 h-8 compact:w-6 compact:h-6 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:text-[#0a66c2]"><ExternalLink size={13} /></Link>
                        ) : <div className="flex gap-1">
                          {i.has_proof && <button onClick={() => void showProof(i)} title={t("income.proof")} className="w-8 h-8 compact:w-6 compact:h-6 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:text-blue-600"><Paperclip size={13} /></button>}
                          {canCorrect && <button onClick={() => setMoving({ i, category: "other", method: asExpenseMethod(i.payment_method), reason: "" })} title={t("move.to_expenses")} className="w-8 h-8 compact:w-6 compact:h-6 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:text-[#0a66c2]"><ArrowRightLeft size={13} /></button>}
                          <button onClick={() => openEdit(i)} title={t("common.edit")} className="w-8 h-8 compact:w-6 compact:h-6 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:text-blue-600"><Pencil size={13} /></button>
                          <button onClick={() => void remove(i)} title={t("common.delete")} className="w-8 h-8 compact:w-6 compact:h-6 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:text-red-600"><Trash2 size={13} /></button>
                        </div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {(totals?.fromExpenses ?? 0) > 0 && (
          <p className="mt-2 text-xs text-slate-500">
            {t("income.expenses_note").replace("{amount}", money(totals!.fromExpenses))}{" "}
            <Link href="/expenses" className="font-semibold text-blue-600 hover:underline">{t("nav.expenses")}</Link>
          </p>
        )}
      </div>

      {moving && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !busy && setMoving(null)}>
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="flex items-center gap-2 font-bold text-slate-800"><ArrowRightLeft size={17} className="text-[#0a66c2]" /> {t("move.to_expenses")}</p>
            <p className="mt-1 text-sm text-slate-600">{moving.i.title} · <b>{money(moving.i.amount)}</b></p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div>{label("move.pick_category")}
                <select className={inputCls} value={moving.category} onChange={(e) => setMoving({ ...moving, category: e.target.value })}>
                  {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{t(`expenses.cat.${c}`)}</option>)}
                </select>
              </div>
              <div>{label("move.pick_method", true)}
                <select className={inputCls} value={moving.method} onChange={(e) => setMoving({ ...moving, method: e.target.value as ExpenseMethod | "" })}>
                  <option value="">-</option>
                  <option value="mtn">MTN MoMo</option>
                  <option value="bank">{t("income.method_bank")}</option>
                </select>
              </div>
            </div>
            <label className="mt-3 block text-[11px] font-medium text-slate-500 mb-0.5">{t("move.reason")} <span className="text-red-400">*</span></label>
            <textarea rows={2} maxLength={1000} value={moving.reason} placeholder={t("move.reason_ph")}
              onChange={(ev) => setMoving({ ...moving, reason: ev.target.value })}
              className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm" />
            <p className="mt-2 text-xs text-slate-500">{t("move.to_expense_hint")}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setMoving(null)} disabled={busy} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm">{t("common.cancel")}</button>
              <button onClick={() => void confirmMove()} disabled={busy} className="px-4 py-1.5 rounded-lg bg-[#0a66c2] text-white text-sm font-semibold disabled:opacity-50">{t("move.to_expenses")}</button>
            </div>
          </div>
        </div>
      )}

      {/* New / edit */}
      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3" onClick={() => !busy && setForm(null)}>
          <div role="dialog" aria-modal="true" className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <p className="font-bold text-slate-800">{t(editingId ? "income.edit" : "income.new")}</p>
              <button onClick={() => setForm(null)} aria-label={t("common.close")} className="p-1 rounded hover:bg-slate-100"><X size={16} /></button>
            </div>
            <div className="p-4 space-y-3">
              {isCar && <div>
                {label("scope.where_received")}
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-0.5">
                  {(["abroad", "rwanda"] as const).map((w) => (
                    <button key={w} type="button" onClick={() => set({ scope: w })}
                      className={`rounded-md px-2 py-1 text-xs font-semibold transition ${form.scope === w ? "bg-white shadow-sm text-[#0a66c2]" : "text-slate-500"}`}>
                      {t(w === "abroad" ? "scope.abroad" : "scope.rwanda")}
                    </button>
                  ))}
                </div>
              </div>}
              <div>{label("income.what", true)}<input className={inputCls} value={form.title} placeholder={t("income.what_ph")} onChange={(e) => set({ title: e.target.value })} /></div>
              <div className="grid grid-cols-2 gap-2">
                <div>{label("income.source", true)}
                  <select className={inputCls} value={form.source} onChange={(e) => set({ source: e.target.value as IncomeSource })}>
                    {(form.source === "rental" ? ["rental" as const, ...INCOME_SOURCES] : INCOME_SOURCES).map((s) => <option key={s} value={s}>{t(`income.src_${s}`)}</option>)}
                  </select>
                </div>
                <CurrencyAmountField label={<>{t("income.amount")}<span className="text-red-400"> *</span></>} labelClassName="block text-[11px] font-medium text-slate-500"
                  amount={form.amount} currency={form.currency} rate={form.rate} inputClassName={inputCls} onChange={set} />
                <div>{label("income.date", true)}<input type="date" className={inputCls} value={form.date} onChange={(e) => set({ date: e.target.value })} /></div>
                <div>{label("income.method")}
                  <select className={inputCls} value={form.method} onChange={(e) => set({ method: e.target.value as IncomeMethod | "" })}>
                    <option value="">-</option>
                    <option value="cash">{t("income.method_cash")}</option>
                    <option value="mtn">MTN MoMo</option>
                    <option value="bank">{t("income.method_bank")}</option>
                  </select>
                </div>
                <div>{label("income.payer")}<input className={inputCls} value={form.payer} onChange={(e) => set({ payer: e.target.value })} /></div>
                <div>{label("income.reference")}<input className={inputCls} value={form.reference} onChange={(e) => set({ reference: e.target.value })} /></div>
              </div>
              <div>{label("common.notes")}<textarea rows={2} className={inputCls} value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-100">
              <button onClick={() => setForm(null)} disabled={busy} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm">{t("common.cancel")}</button>
              <button onClick={() => void submit()} disabled={busy} className="px-4 py-1.5 rounded-lg text-white text-sm font-semibold bg-[#0a66c2] disabled:opacity-50">
                {busy ? t("common.saving") : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Figure({ label, value, detail, strong = false }: { label: string; value: string; detail: string; strong?: boolean }) {
  return (
    <div className={`min-w-0 rounded-xl border px-3.5 py-3 compact:px-2.5 compact:py-1.5 ${strong ? "border-[#0a66c2]/25 bg-[#EBF2FD]" : "border-slate-200 bg-white"}`}>
      <p className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 compact:mt-0 truncate text-xl font-bold tabular-nums ${strong ? "text-[#0a66c2]" : "text-slate-900"}`}>{value}</p>
      <p className="mt-0.5 truncate text-xs text-slate-500">{detail}</p>
    </div>
  );
}
