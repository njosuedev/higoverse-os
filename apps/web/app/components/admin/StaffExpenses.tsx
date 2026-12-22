"use client";

// Expenses page for Higoverse's staff: each employee records what was spent
// (never a salary), attaches Word documents, and corrects what they recorded.
// They see only their own; the totals, salaries and deleting stay with the
// admin (HigoverseExpenses).

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Pencil, Plus, Receipt, RefreshCw, X } from "lucide-react";
import { HV_CATEGORIES, getHvExpenses, saveHvExpense, type HvCategory, type HvExpense } from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import AmountInput from "@/app/components/ui/AmountInput";
import Spinner from "@/app/components/ui/Spinner";
import { SkeletonRows } from "@/app/components/ui/Skeleton";
import { usePageLoading } from "@/lib/page-load";
import { FileLinks, FilePicker, useExpenseFiles } from "./ExpenseFiles";

type T = (k: string) => string;
type Method = "" | "cash" | "mtn" | "bank";
const CATEGORIES = HV_CATEGORIES.filter((c) => c !== "salary");
const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");
const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const methodLabel = (m: string | null) => (m === "mtn" ? "MTN MoMo" : m === "bank" ? "Bank" : m === "cash" ? "Cash" : "-");

const input = "w-full h-8 rounded-lg border border-slate-200 px-2 text-xs focus:outline-none focus:border-[#0a66c2]";
const btn = "flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40";

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`block ${wide ? "sm:col-span-2" : ""}`}><span className="mb-0.5 block text-[11px] font-medium text-slate-500">{label}</span>{children}</label>;
}

const blank = () => ({ spent_on: today(), category: "transport" as HvCategory, description: "", amount: "", method: "cash" as Method, reference: "", notes: "" });

export default function StaffExpenses({ t }: { t: T }) {
  const [month, setMonth] = useState(thisMonth);
  const [rows, setRows] = useState<HvExpense[] | null>(null);
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<HvExpense | null>(null);
  const files = useExpenseFiles(t);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
    setEditing(x); setError(null); setNotice(null);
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
        setEditing(null); files.reset();
        setForm(editing ? blank() : { ...blank(), spent_on: form.spent_on, category: form.category, method: form.method });
      }
      if (period !== month) setMonth(period); else await load();
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  const total = (rows ?? []).reduce((s, x) => s + x.amount, 0);

  return (
    <div className="space-y-2">
      <div className={`hgv-rows overflow-hidden rounded-xl border bg-white shadow-sm ${editing ? "border-[#0a66c2]" : "border-gray-200"}`}>
        <div className="flex items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-800">
            {editing ? <Pencil size={14} className="text-[#0a66c2]" /> : <Receipt size={14} className="text-ink" />}
            {t(editing ? "hvx.edit_expense" : "hvx.add_expense")}
          </h2>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
            <button onClick={() => setError(null)} aria-label={t("common.close")} className="ml-auto text-red-400"><X size={14} /></button>
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-center gap-2 border-b border-emerald-100 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            <Check size={14} /> {notice}
            <button onClick={() => setNotice(null)} aria-label={t("common.close")} className="ml-auto text-emerald-600"><X size={14} /></button>
          </p>
        )}

        <form ref={formRef} onSubmit={(e) => { e.preventDefault(); void save(); }} className="grid gap-2 px-3 py-2.5 sm:grid-cols-2 lg:grid-cols-4">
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
          <div className="sm:col-span-2 lg:col-span-4"><FilePicker t={t} files={files} busy={busy} /></div>
          <div className="flex flex-wrap items-end justify-between gap-2 sm:col-span-2 lg:col-span-4">
            <p className="text-[11px] text-slate-500">{t("sexp.hint")}</p>
            <span className="ml-auto flex gap-2">
              {editing && <button type="button" onClick={stopEditing} disabled={busy} className={btn}>{t("common.cancel")}</button>}
              <button type="submit" disabled={busy}
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0a66c2] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0958a8] disabled:opacity-50">
                {busy ? <Spinner size={13} /> : editing ? <Check size={13} /> : <Plus size={13} />} {t(editing ? "hvx.save" : "hvx.record")}
              </button>
            </span>
          </div>
        </form>
      </div>

      <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5">
          <h2 className="text-sm font-semibold text-gray-800">{t("sexp.mine")}</h2>
          <span className="text-xs text-slate-500">{t("common.total")}: <b className="tabular-nums text-slate-800">Rwf {money(total)}</b></span>
          <div className="ml-auto flex gap-2">
            <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t("hvx.month")}
              className="rounded-lg border border-gray-200 px-2 py-1 text-xs" />
            <button onClick={() => void load()} disabled={loading} aria-label={t("common.refresh")} className={btn}>
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>
        {rows === null ? (
          <SkeletonRows rows={6} slim />
        ) : rows.length === 0 ? (
          <div className="py-10 text-center">
            <Receipt size={28} className="mx-auto mb-2 text-gray-200" />
            <p className="text-sm font-semibold text-gray-400">{t("hvx.none")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-700">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] uppercase text-slate-500">
                <tr className="[&>th]:whitespace-nowrap [&>th]:px-2 [&>th]:py-1.5 [&>th]:font-bold">
                  <th>{t("hvx.spent_on")}</th>
                  <th data-primary>{t("hvx.description")}</th>
                  <th>{t("hvx.category")}</th>
                  <th>{t("hvx.amount")}</th>
                  <th>{t("hvx.method")}</th>
                  <th>{t("hvx.reference")}</th>
                  <th>{t("xfile.col")}</th>
                  <th className="w-px bg-slate-50 sm:sticky sm:right-0" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((x) => (
                  <tr key={x.id} title={x.notes ?? undefined} className={`group [&>td]:px-2 [&>td]:py-1 ${editing?.id === x.id ? "bg-blue-50" : "hover:bg-slate-50"}`}>
                    <td className="whitespace-nowrap tabular-nums">{x.spent_on}</td>
                    <td className="font-semibold text-slate-800">{x.description}</td>
                    <td><span className="whitespace-nowrap rounded bg-amber-50 px-1.5 py-px text-[10.5px] font-semibold text-amber-800">{t(`hvx.cat_${x.category}`)}</span></td>
                    <td className="whitespace-nowrap font-bold tabular-nums text-slate-900">{money(x.amount)}</td>
                    <td className="whitespace-nowrap">{methodLabel(x.method)}</td>
                    <td>{x.reference || "-"}</td>
                    <td><FileLinks t={t} files={x.files} onError={setError} /></td>
                    <td className="whitespace-nowrap bg-white text-right group-hover:bg-slate-50 sm:sticky sm:right-0">
                      <button onClick={() => edit(x)} disabled={busy} aria-label={`${t("common.edit")} ${x.description ?? ""}`} title={t("common.edit")}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#0a66c2] hover:bg-blue-50 disabled:opacity-40">
                        <Pencil size={12} /> {t("common.edit")}
                      </button>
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
