"use client";

// Expenses page for Higoverse's staff: each employee records what was spent
// (never a salary), attaches Word documents, and corrects what they recorded.
// They see the whole team's, a colleague's without its documents; salaries and the totals stay with the
// admin (HigoverseExpenses). Looks like the accountant's pages: SmartCard.

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, ChartPie, Check, FileText, FileWarning, Pencil, Plus, Receipt, RefreshCw, Trash2, X } from "lucide-react";
import { HV_CATEGORIES, deleteHvExpense, getHvExpenses, saveHvExpense, type HvCategory, type HvExpense } from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import AmountInput from "@/app/components/ui/AmountInput";
import Spinner from "@/app/components/ui/Spinner";
import SmartCard, { SMART_GRID_SMALL, SMART_PANEL, SMART_TITLE, SmartCardBones } from "@/app/components/dashboard/SmartCard";
import { SkeletonRows } from "@/app/components/ui/Skeleton";
import { usePageLoading } from "@/lib/page-load";
import { FileLinks, FilePicker, useExpenseFiles } from "./ExpenseFiles";

type T = (k: string) => string;
/** The card whose expenses are listed. */
type Show = "all" | "today" | "top" | "nodoc";
type Method = "" | "cash" | "mtn" | "bank";
const CATEGORIES = HV_CATEGORIES.filter((c) => c !== "salary");
const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");
const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthLabel = (p: string) => new Date(`${p}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const methodLabel = (m: string | null) => (m === "mtn" ? "MTN MoMo" : m === "bank" ? "Bank" : m === "cash" ? "Cash" : "-");

const input = "w-full h-8 rounded-md border border-slate-200 px-1.5 text-xs focus:outline-none focus:border-[#0a66c2] lg:h-[26px] lg:text-[11.5px]";
const btn = "flex items-center justify-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-[11.5px] font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40 lg:h-[26px] lg:py-0";
// The form: two columns on phones, one line on computers.
const formRow = "grid grid-cols-2 items-end gap-x-1.5 gap-y-1 border-y border-gray-100 py-1.5";

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`block min-w-0 ${wide ? "col-span-2 lg:col-span-1" : ""}`}><span className="block truncate text-[10.5px] font-medium leading-4 text-slate-500">{label}</span>{children}</label>;
}

const blank = () => ({ spent_on: today(), category: "transport" as HvCategory, description: "", amount: "", method: "cash" as Method, reference: "", notes: "" });

export default function StaffExpenses({ t }: { t: T }) {
  const [month, setMonth] = useState(thisMonth);
  const [rows, setRows] = useState<HvExpense[] | null>(null);
  const [show, setShow] = useState<Show>("all");
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<HvExpense | null>(null);
  const files = useExpenseFiles(t);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const whatRef = useRef<HTMLInputElement>(null);
  usePageLoading(rows === null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await getHvExpenses(month)); }
    catch (e) { setRows((r) => r ?? []); setError(e instanceof Error ? e.message : t("admin.err_load")); }
    finally { setLoading(false); }
  }, [month, t]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads when the page opens and when the month changes
  useEffect(() => { void load(); }, [load]);
  useAutoRefresh(() => void load(), 5 * 60_000, ["auth"]);

  function edit(x: HvExpense) {
    setEditing(x); setConfirmDel(null); setError(null); setNotice(null);
    setForm({ spent_on: x.spent_on, category: x.category, description: x.description ?? "", amount: String(x.amount),
      method: x.method ?? "", reference: x.reference ?? "", notes: x.notes ?? "" });
    files.reset(x.files);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    whatRef.current?.focus({ preventScroll: true });
  }
  function stopEditing() { setEditing(null); setForm(blank()); files.reset(); setError(null); }

  async function save() {
    const amount = Number(form.amount);
    const what = form.description.trim();
    if (!what) { setError(t("hvx.err_description")); whatRef.current?.focus(); return; }
    if (!(amount > 0)) { setError(t("hvx.err_amount")); return; }
    setBusy(true); setError(null); setNotice(null);
    // The month follows the day, unless the day wasn't touched (the admin may count it in another month).
    const period = editing && editing.spent_on === form.spent_on ? editing.period : form.spent_on.slice(0, 7);
    try {
      const saved = await saveHvExpense(editing?.id ?? null, {
        period, category: form.category, employee_id: null, description: what, amount, spent_on: form.spent_on,
        method: form.method || null, reference: form.reference.trim() || null, notes: form.notes.trim() || null,
      });
      const problem = await files.commit(saved.id);
      if (problem) {
        // The expense is in: stay on it, so trying again doesn't record it twice.
        setEditing(saved); setError(problem);
      } else {
        setNotice(t(editing ? "sexp.changed" : "sexp.saved").replace("{amount}", money(amount)).replace("{what}", what));
        setEditing(null); files.reset(); setShow("all");   // so the saved one is in the list
        setForm(editing ? blank() : { ...blank(), spent_on: form.spent_on, category: form.category, method: form.method });
      }
      if (period !== month) setMonth(period); else await load();
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true); setError(null); setNotice(null);
    try { await deleteHvExpense(id); setConfirmDel(null); if (editing?.id === id) stopEditing(); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  // What the cards count, and what the list shows.
  const current = month === thisMonth();
  const all = rows ?? [];
  const todays = current ? all.filter((x) => x.spent_on === today()) : [];
  const noDoc = all.filter((x) => !(x.file_count ?? x.files.length));
  const byCategory = new Map<HvCategory, number>();
  for (const x of all) byCategory.set(x.category, (byCategory.get(x.category) ?? 0) + x.amount);
  const top = [...byCategory].sort((a, b) => b[1] - a[1])[0];
  const sum = (list: HvExpense[]) => list.reduce((s, x) => s + x.amount, 0);
  const count = (list: HvExpense[]) => `${list.length} ${t("common.records")}`;
  const shown = show === "today" ? todays : show === "nodoc" ? noDoc : show === "top" ? all.filter((x) => x.category === top?.[0]) : all;
  /** A second tap on a card lists everything again. */
  const pick = (s: Show) => setShow((now) => (now === s ? "all" : s));

  return (
    <div className="space-y-2">
      {/* The figures; a tap lists what each one counts */}
      {rows === null ? <SmartCardBones n={4} small /> : (
        <div className={`hgv-fade-in ${SMART_GRID_SMALL}`}>
          <SmartCard small title={t("sinc.today")} value={current ? `Rwf ${money(sum(todays))}` : "-"} note={current ? count(todays) : undefined} icon={CalendarDays}
            pressed={show === "today"} onClick={() => { if (!current) setMonth(thisMonth()); pick("today"); }} />
          <SmartCard small title={current ? t("sinc.month_total") : monthLabel(month)} value={`Rwf ${money(sum(all))}`} note={count(all)} icon={Receipt}
            pressed={show === "all"} onClick={() => setShow("all")} />
          <SmartCard small title={t("sexp.top")} value={top ? `Rwf ${money(top[1])}` : "-"} note={top ? t(`hvx.cat_${top[0]}`) : t("common.no_data")} icon={ChartPie}
            pressed={show === "top"} onClick={() => pick("top")} />
          <SmartCard small title={t("sexp.no_doc")} value={noDoc.length.toLocaleString()} note={`Rwf ${money(sum(noDoc))}`} icon={FileWarning} tone={noDoc.length ? "orange" : "blue"}
            pressed={show === "nodoc"} onClick={() => pick("nodoc")} />
        </div>
      )}

      <div className={`${SMART_PANEL} hgv-grid-actions !px-2 !pb-2 !pt-1.5 ${editing ? "ring-1 ring-[#0a66c2]" : ""}`}>
        <div className="mb-1 flex flex-wrap items-center gap-1.5 lg:grid lg:grid-cols-[1fr_auto_1fr]">
          <span className="max-lg:hidden" />
          <h2 className={`${SMART_TITLE} !text-[16px]`}>{t(editing ? "hvx.edit_expense" : "admin.tab_expenses")}</h2>
          <div className="ml-auto flex gap-1">
            <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t("hvx.month")}
              className="rounded-md border border-gray-200 px-1.5 text-[11.5px] lg:h-[26px]" />
            <button type="button" onClick={() => void load()} disabled={loading} aria-label={t("common.refresh")} className={btn}>
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-2 py-1 text-xs text-red-700">
            {error}
            <button onClick={() => setError(null)} aria-label={t("common.close")} className="ml-auto text-red-400"><X size={14} /></button>
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-center gap-2 border-b border-emerald-100 bg-emerald-50 px-2 py-1 text-xs text-emerald-800">
            <Check size={14} /> {notice}
            <button onClick={() => setNotice(null)} aria-label={t("common.close")} className="ml-auto text-emerald-600"><X size={14} /></button>
          </p>
        )}

        <form ref={formRef} onSubmit={(e) => { e.preventDefault(); void save(); }}
          className={`${formRow} lg:grid-cols-[112px_124px_minmax(0,1.4fr)_100px_92px_100px_minmax(0,1fr)_auto]`}>
          <Field label={t("hvx.spent_on")}>
            <input type="date" className={input} value={form.spent_on} max={today()} onChange={(e) => e.target.value && setForm({ ...form, spent_on: e.target.value })} />
          </Field>
          <Field label={t("hvx.category")}>
            <select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as HvCategory })}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{t(`hvx.cat_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t("hvx.description")}>
            <input ref={whatRef} className={input} value={form.description} maxLength={255} placeholder={t("hvx.description_hint")}
              onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field label={t("hvx.amount")}>
            <AmountInput className={input} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label={t("hvx.method")}>
            <select className={input} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as Method })}>
              <option value="cash">Cash</option><option value="mtn">MTN MoMo</option><option value="bank">Bank</option><option value="">-</option>
            </select>
          </Field>
          <Field label={t("hvx.reference")}>
            <input className={input} value={form.reference} maxLength={100} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </Field>
          <Field label={t("hvx.notes")} wide>
            <input className={input} value={form.notes} maxLength={1000} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 lg:order-last lg:col-span-full">
            <FilePicker t={t} files={files} busy={busy} small />
            <p className="text-[10.5px] text-slate-500 lg:ml-auto">{t("sexp.hint")}</p>
          </div>
          <span className="col-span-2 flex justify-end gap-1 lg:col-span-1">
            {editing && <button type="button" onClick={stopEditing} disabled={busy} className={btn}>{t("common.cancel")}</button>}
            <button type="submit" disabled={busy}
              className="flex-1 bg-[#0a66c2] hover:bg-[#0958a8] flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11.5px] font-semibold text-white disabled:opacity-50 lg:h-[26px] lg:py-0">
              {busy ? <Spinner size={13} /> : editing ? <Check size={13} /> : <Plus size={13} />} {t(editing ? "hvx.save" : "hvx.record")}
            </button>
          </span>
        </form>
        {rows === null ? (
          <SkeletonRows rows={6} slim />
        ) : shown.length === 0 ? (
          <div className="py-6 text-center">
            <Receipt size={20} className="mx-auto mb-1 text-gray-200" />
            <p className="text-xs font-semibold text-gray-400">{t(all.length ? "common.no_data" : "hvx.none")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-700 sm:text-[11.5px]">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[10.5px] uppercase text-slate-500">
                <tr className="[&>th]:whitespace-nowrap [&>th]:px-1.5 [&>th]:py-[3px] [&>th]:font-bold">
                  <th>{t("hvx.spent_on")}</th>
                  <th data-primary>{t("hvx.description")}</th>
                  <th>{t("hvx.category")}</th>
                  <th>{t("hvx.amount")}</th>
                  <th>{t("hvx.method")}</th>
                  <th>{t("hvx.reference")}</th>
                  <th>{t("xfile.col")}</th>
                  <th>{t("sinc.by")}</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((x) => (
                  <tr key={x.id} title={x.notes ?? undefined} className={`group [&>td]:px-1.5 [&>td]:py-px ${editing?.id === x.id ? "bg-blue-50" : "hover:bg-slate-50"}`}>
                    <td className="whitespace-nowrap tabular-nums">{x.spent_on}</td>
                    <td className="font-semibold text-slate-800">{x.description}</td>
                    <td><span className="whitespace-nowrap rounded bg-amber-50 px-1.5 py-px text-[10.5px] font-semibold text-amber-800">{t(`hvx.cat_${x.category}`)}</span></td>
                    <td className="whitespace-nowrap font-bold tabular-nums text-[#0a66c2]">{money(x.amount)}</td>
                    <td className="whitespace-nowrap">{methodLabel(x.method)}</td>
                    <td>{x.reference || "-"}</td>
                    <td>{x.mine === false && x.file_count
                      ? <span className="flex items-center gap-1 text-slate-500" title={t("sexp.has_docs")}><FileText size={11} /> {x.file_count}</span>
                      : <FileLinks t={t} files={x.files} onError={setError} />}</td>
                    <td className="whitespace-nowrap text-slate-500">{x.created_by_name ?? x.created_by ?? "-"}</td>
                    <td className="whitespace-nowrap">
                      {x.mine !== false && (confirmDel === x.id ? (
                        <span className="flex items-center justify-end gap-1">
                          <button onClick={() => void remove(x.id)} disabled={busy} className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">{t("common.delete")}</button>
                          <button onClick={() => setConfirmDel(null)} aria-label={t("common.cancel")} className="rounded p-1 text-gray-400 hover:bg-gray-100"><X size={12} /></button>
                        </span>
                      ) : (
                        <span className="flex items-center justify-end gap-0.5">
                      <button onClick={() => edit(x)} disabled={busy} aria-label={`${t("common.edit")} ${x.description ?? ""}`} title={t("common.edit")}
                        className="inline-flex items-center gap-1 rounded px-1 text-[11px] font-semibold text-[#0a66c2] hover:bg-blue-50 disabled:opacity-40">
                        <Pencil size={12} /> {t("common.edit")}
                      </button>
                      <button onClick={() => setConfirmDel(x.id)} disabled={busy} aria-label={`${t("common.delete")} ${x.description ?? ""}`} title={t("common.delete")}
                        className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
