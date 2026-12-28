"use client";

// Higoverse's own spending, for the platform admin: its employees' salaries
// and its other costs (rent, internet, transport…), month by month, next to
// the income from tax clients. A salary can't be paid twice for a month (the
// server refuses going over it). Names and salaries live only in the database.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banknote, Building2, Car, Check, CreditCard, Download, Ellipsis, Landmark, Laptop, Megaphone, Pencil, Plus, Printer, Receipt,
  RefreshCw, Trash2, UserPlus, Users, Wifi, X, Zap,
} from "lucide-react";
import {
  HV_CATEGORIES, deleteHvEmployee, deleteHvExpense, getHvEmployees, getHvExpenses, getHvSummary, payHvSalaries,
  saveHvEmployee, saveHvExpense, type HvCategory, type HvEmployee, type HvExpense, type HvSummary,
} from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import AmountInput from "@/app/components/ui/AmountInput";
import Spinner from "@/app/components/ui/Spinner";
import { SkeletonRows, StatSkeleton } from "@/app/components/ui/Skeleton";
import { usePageLoading } from "@/lib/page-load";
import { exportHvPayrollExcel, exportHvPayrollPdf } from "@/lib/hv-payroll-pdf";
import { FileLinks, FilePicker, useExpenseFiles } from "./ExpenseFiles";

type T = (k: string) => string;
type Method = HvExpense["method"];
const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");
const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthLabel = (p: string) => new Date(`${p}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
const methodLabel = (m: Method) => (m === "mtn" ? "MTN MoMo" : m === "bank" ? "Bank" : m === "cash" ? "Cash" : "");
/** The last day of [period] or today, whichever comes first (a likely payment date). */
const dayIn = (period: string) => {
  const t = today();
  if (t.startsWith(period)) return t;
  const [y, m] = period.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return last < t ? last : `${period}-01`;
};

const input = "w-full h-9 rounded-lg border border-slate-200 px-2.5 text-sm focus:outline-none focus:border-[#0a66c2]";
const btn = "flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40";
const primary = "flex items-center justify-center gap-1.5 rounded-lg bg-[#0a66c2] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0958a8] disabled:opacity-50";

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`block ${wide ? "col-span-2" : ""}`}><span className="mb-0.5 block text-[11px] font-medium text-slate-500">{label}</span>{children}</label>;
}

function Dialog({ title, onClose, busy, children }: { title: string; onClose: () => void; busy: boolean; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 backdrop-blur-sm" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
          <p className="mr-auto font-bold text-slate-800">{title}</p>
          <button onClick={onClose} aria-label="Close" className="rounded p-1 hover:bg-slate-100"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

// ── Record or correct an expense ─────────────────────────────────────────────

const CAT_ICONS: Record<HvCategory, React.ComponentType<{ size?: number; className?: string }>> = {
  salary: Banknote, rent: Building2, internet: Wifi, utilities: Zap, transport: Car,
  equipment: Laptop, marketing: Megaphone, tax: Landmark, fees: CreditCard, other: Ellipsis,
};
const METHODS: { key: "mtn" | "bank" | "cash"; label: string }[] = [
  { key: "mtn", label: "MTN MoMo" }, { key: "bank", label: "Bank" }, { key: "cash", label: "Cash" },
];
const prevMonth = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
const same = (a?: string | null, b?: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

function ExpenseDialog({ t, period, start, employees, rows, owedLeft, onClose, onSaved, onSavedNext }: {
  t: T; period: string; start: HvExpense | Partial<HvExpense>; employees: HvEmployee[]; rows: HvExpense[];
  owedLeft: (employeeId: string, period: string) => number | null; onClose: () => void; onSaved: () => void;
  onSavedNext: (what: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(() => ("id" in start && start.id ? (start as HvExpense) : null));
  const files = useExpenseFiles(t, start.files);
  // Saved, but a document didn't go through: closing must still show the expense.
  const [unlisted, setUnlisted] = useState(false);
  const close = unlisted ? onSaved : onClose;
  const [f, setF] = useState(() => ({
    period: start.period ?? period, category: (start.category ?? "rent") as HvCategory, employee_id: start.employee_id ?? "",
    description: start.description ?? "", amount: start.amount ? String(start.amount) : "",
    spent_on: start.spent_on ?? dayIn(start.period ?? period),
    method: (start.method ?? "mtn") as "" | "cash" | "mtn" | "bank", reference: start.reference ?? "", notes: start.notes ?? "",
  }));
  const [monthTouched, setMonthTouched] = useState(!!editing);
  const [more, setMore] = useState(!!(start.reference || start.notes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [last, setLast] = useState<HvExpense[]>([]);
  const amountRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLInputElement>(null);
  const salary = f.category === "salary";
  // A salary: what's left to pay that person for the month (this payment excluded while correcting it).
  const left = salary && f.employee_id ? owedLeft(f.employee_id, f.period) : null;
  const room = left === null ? null : left + (editing && editing.employee_id === f.employee_id && editing.period === f.period ? editing.amount : 0);

  // Last month's costs, to repeat in one tap (rent, internet… come back every month).
  useEffect(() => {
    if (editing) return;
    let live = true;
    getHvExpenses(prevMonth(period)).then((r) => { if (live) setLast(r.filter((x) => x.category !== "salary")); }).catch(() => {});
    return () => { live = false; };
  }, [editing, period]);
  const repeatable = last.filter((x, i) => !rows.some((r) => r.category === x.category && same(r.description, x.description))
    && last.findIndex((y) => y.category === x.category && same(y.description, x.description)) === i).slice(0, 6);
  const known = useMemo(() => Array.from(new Set([...rows, ...last]
    .filter((x) => x.category === f.category && x.description).map((x) => x.description as string))), [rows, last, f.category]);

  const focusLater = (el: React.RefObject<HTMLInputElement | null>) => setTimeout(() => el.current?.focus(), 0);
  function pickCategory(c: HvCategory) {
    setF((x) => ({ ...x, category: c, employee_id: c === "salary" ? x.employee_id : "" }));
    setError(null);
    if (c !== "salary") focusLater(descRef);
  }
  function pickEmployee(id: string) {
    const l = owedLeft(id, f.period);
    setF((x) => ({ ...x, employee_id: id, amount: !editing && l && l > 0 ? String(l) : x.amount }));
    setError(null);
    focusLater(amountRef);
  }
  function repeat(x: HvExpense) {
    setF((v) => ({ ...v, category: x.category, description: x.description ?? "", amount: String(x.amount),
      method: (x.method ?? v.method) as typeof v.method, employee_id: "" }));
    setError(null);
    focusLater(amountRef);
  }
  function setDate(d: string) {
    // The month follows the payment date, unless set by hand (or a salary, which is for a given month).
    setF((x) => ({ ...x, spent_on: d, period: !monthTouched && !salary && d ? d.slice(0, 7) : x.period }));
  }
  function describe(text: string) {
    // A cost seen before fills its usual amount.
    const prior = [...rows, ...last].find((x) => x.category === f.category && same(x.description, text));
    setF((x) => ({ ...x, description: text, amount: prior && !x.amount ? String(prior.amount) : x.amount }));
  }

  async function save(next: boolean) {
    const amount = Number(f.amount);
    if (salary && !f.employee_id) { setError({ field: "employee", text: t("hvx.err_employee") }); return; }
    if (!salary && !f.description.trim()) { setError({ field: "description", text: t("hvx.err_description") }); descRef.current?.focus(); return; }
    if (!(amount > 0)) { setError({ field: "amount", text: t("hvx.err_amount") }); amountRef.current?.focus(); return; }
    if (room !== null && amount > room + 0.005) {
      setError({ field: "amount", text: t("hvx.err_over").replace("{left}", money(room)) }); amountRef.current?.focus(); return;
    }
    setBusy(true); setError(null);
    try {
      const saved = await saveHvExpense(editing?.id ?? null, {
        period: f.period, category: f.category, employee_id: salary ? f.employee_id : null,
        description: f.description.trim() || null, amount, spent_on: f.spent_on, method: (f.method || null) as Method,
        reference: f.reference.trim() || null, notes: f.notes.trim() || null,
      });
      const problem = await files.commit(saved.id);
      // The expense is in: stay on it, so trying again doesn't record it twice.
      if (problem) { setEditing(saved); setUnlisted(true); setError({ text: problem }); return; }
      if (!next) { onSaved(); return; }
      files.reset();
      const what = salary ? employees.find((e) => e.id === f.employee_id)?.name ?? "" : f.description.trim();
      await onSavedNext(`${what} · Rwf ${money(amount)}`);
      // Same month, date, category and payment method: only what changes is cleared.
      setF((x) => ({ ...x, employee_id: "", description: "", amount: "", reference: "", notes: "" }));
      if (!salary) focusLater(descRef);
    } catch (e) { setError({ text: e instanceof Error ? e.message : t("common.error") }); }
    finally { setBusy(false); }
  }

  const working = employees.filter((e) => e.id === f.employee_id || (owedLeft(e.id, f.period) ?? -1) >= 0);
  const bad = (k: string) => (error?.field === k ? "border-red-400 bg-red-50/40" : "");
  const label = "mb-1 block text-[11px] font-medium text-slate-500";
  return (
    <Dialog title={t(editing ? "hvx.edit_expense" : "hvx.add_expense")} onClose={close} busy={busy}>
      <form onSubmit={(e) => { e.preventDefault(); void save(false); }} className="space-y-3 p-4">
        {/* What kind of cost */}
        <div>
          <span className={label}>{t("hvx.category")}</span>
          <div className="grid grid-cols-5 gap-1.5">
            {HV_CATEGORIES.map((c) => {
              const Icon = CAT_ICONS[c]; const on = f.category === c;
              return (
                <button key={c} type="button" onClick={() => pickCategory(c)} aria-pressed={on} title={t(`hvx.cat_${c}`)}
                  className={`flex min-w-0 flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[10.5px] font-medium leading-tight transition ${
                    on ? "border-[#0a66c2] bg-blue-50 text-[#0a66c2]" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                  <Icon size={16} />
                  <span className="w-full truncate text-center">{t(`hvx.cat_${c}`)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Repeat a cost from last month */}
        {!editing && !salary && repeatable.length > 0 && (
          <div>
            <span className={label}>{t("hvx.last_month")}</span>
            <div className="flex flex-wrap gap-1.5">
              {repeatable.map((x) => (
                <button key={x.id} type="button" onClick={() => repeat(x)}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11.5px] text-slate-700 hover:border-[#0a66c2] hover:bg-blue-50">
                  {x.description} · <span className="font-semibold tabular-nums">{money(x.amount)}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Who or what */}
        {salary ? (
          <div>
            <span className={label}>{t("hvx.employee")}</span>
            {working.length === 0 ? (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">{t("hvx.no_employees")}</p>
            ) : (
              <div className={`max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-lg border ${error?.field === "employee" ? "border-red-400" : "border-slate-200"}`}>
                {working.map((e) => {
                  const l = owedLeft(e.id, f.period) ?? 0; const on = f.employee_id === e.id;
                  const done = l <= 0 && !(editing && editing.employee_id === e.id);
                  return (
                    <button key={e.id} type="button" disabled={done} onClick={() => pickEmployee(e.id)} aria-pressed={on}
                      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${on ? "bg-blue-50" : "hover:bg-slate-50"} disabled:opacity-50`}>
                      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${on ? "border-[#0a66c2] bg-[#0a66c2] text-white" : "border-slate-300"}`}>
                        {on && <Check size={10} />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium text-slate-800">{e.name}</span>
                        {e.position && <span className="text-xs text-slate-500"> · {e.position}</span>}
                      </span>
                      <span className={`shrink-0 text-[11px] font-semibold tabular-nums ${done ? "text-emerald-700" : "text-slate-600"}`}>
                        {done ? t("hvx.st_paid") : t("hvx.left_amount").replace("{left}", money(l))}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <Field label={t("hvx.description")}>
            <input ref={descRef} className={`${input} ${bad("description")}`} value={f.description} maxLength={255} autoFocus={!editing}
              placeholder={t("hvx.description_hint")} list="hvx-known" onChange={(e) => describe(e.target.value)} />
            <datalist id="hvx-known">{known.map((d) => <option key={d} value={d} />)}</datalist>
          </Field>
        )}

        {/* How much */}
        <Field label={t("hvx.amount")}>
          <AmountInput ref={amountRef} value={f.amount} inputMode="numeric" autoFocus={!!editing}
            className={`h-12 w-full rounded-lg border border-slate-200 px-3 text-xl font-bold tabular-nums focus:outline-none focus:border-[#0a66c2] ${bad("amount")}`}
            onChange={(e) => setF({ ...f, amount: e.target.value })} />
        </Field>
        {room !== null && (
          <p className={`-mt-1.5 text-xs ${room > 0 ? "text-blue-800" : "text-emerald-700"}`}>
            {room > 0 ? t("hvx.salary_left").replace("{left}", money(room)) : t("hvx.salary_paid")}
          </p>
        )}

        {/* Paid by */}
        <div>
          <span className={label}>{t("hvx.method")}</span>
          <div className="grid grid-cols-3 gap-1.5">
            {METHODS.map((m) => (
              <button key={m.key} type="button" aria-pressed={f.method === m.key}
                onClick={() => setF({ ...f, method: f.method === m.key ? "" : m.key })}
                className={`h-9 rounded-lg border text-xs font-semibold ${f.method === m.key
                  ? "border-[#0a66c2] bg-blue-50 text-[#0a66c2]" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* When */}
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("hvx.spent_on")}>
            <input type="date" className={input} value={f.spent_on} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={t("hvx.month")}>
            <input type="month" className={input} value={f.period}
              onChange={(e) => { if (e.target.value) { setMonthTouched(true); setF({ ...f, period: e.target.value }); } }} />
          </Field>
        </div>

        {/* Reference and notes, when needed */}
        {more ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("hvx.reference")}>
              <input className={input} value={f.reference} maxLength={100} onChange={(e) => setF({ ...f, reference: e.target.value })} />
            </Field>
            <Field label={t("hvx.notes")}>
              <input className={input} value={f.notes} maxLength={1000} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            </Field>
          </div>
        ) : (
          <button type="button" onClick={() => setMore(true)} className="flex items-center gap-1 text-xs font-medium text-[#0a66c2] hover:underline">
            <Plus size={12} /> {t("hvx.more")}
          </button>
        )}

        <FilePicker t={t} files={files} busy={busy} />

        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error.text}</p>}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
          <button type="button" onClick={close} disabled={busy} className={`${btn} mr-auto`}>{t("common.cancel")}</button>
          {!editing && (
            <button type="button" onClick={() => void save(true)} disabled={busy || (room !== null && room <= 0)} className={btn}>
              {t("hvx.save_next")}
            </button>
          )}
          <button type="submit" disabled={busy || (room !== null && room <= 0)} className={primary}>
            {busy ? <Spinner size={13} /> : editing ? <Check size={13} /> : <Plus size={13} />}
            {t(editing ? "hvx.save" : "hvx.record")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// ── Add or edit an employee ──────────────────────────────────────────────────

function EmployeeDialog({ t, start, onClose, onSaved }: {
  t: T; start: HvEmployee | null; onClose: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState({
    name: start?.name ?? "", position: start?.position ?? "", phone: start?.phone ?? "",
    monthly_salary: start ? String(start.monthly_salary) : "", start_date: start?.start_date ?? today(),
    end_date: start?.end_date ?? "", notes: start?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const salary = Number(f.monthly_salary);
    if (!f.name.trim()) { setError(t("hvx.err_name")); return; }
    if (!(salary > 0)) { setError(t("hvx.err_salary")); return; }
    if (f.end_date && f.end_date < f.start_date) { setError(t("hvx.err_dates")); return; }
    setBusy(true); setError(null);
    try {
      await saveHvEmployee(start?.id ?? null, {
        name: f.name.trim(), position: f.position.trim() || null, phone: f.phone.trim() || null, monthly_salary: salary,
        start_date: f.start_date, end_date: f.end_date || null, notes: f.notes.trim() || null,
      });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!start) return;
    setBusy(true); setError(null);
    try { await deleteHvEmployee(start.id); onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  return (
    <Dialog title={t(start ? "hvx.edit_employee" : "hvx.add_employee")} onClose={onClose} busy={busy}>
      {error && <p className="mx-4 mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      <div className="grid grid-cols-2 gap-2 p-4">
        <Field label={t("hvx.name")} wide>
          <input className={input} value={f.name} maxLength={255} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label={t("hvx.position")}>
          <input className={input} value={f.position} maxLength={120} onChange={(e) => setF({ ...f, position: e.target.value })} />
        </Field>
        <Field label={t("hvx.phone")}>
          <input className={input} value={f.phone} inputMode="tel" onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label={t("hvx.monthly_salary")} wide>
          <AmountInput className={input} value={f.monthly_salary} onChange={(e) => setF({ ...f, monthly_salary: e.target.value })} />
        </Field>
        <Field label={t("hvx.start_date")}>
          <input type="date" className={input} value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />
        </Field>
        <Field label={t("hvx.end_date")}>
          <input type="date" className={input} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />
        </Field>
        <Field label={t("hvx.notes")} wide>
          <input className={input} value={f.notes} maxLength={2000} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        <p className="col-span-2 text-[11px] text-slate-500">{t("hvx.end_hint")}</p>
        <div className="col-span-2 flex items-center justify-end gap-2 pt-1">
          {start && (
            <button onClick={() => void remove()} disabled={busy}
              className="mr-auto flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50">
              <Trash2 size={12} /> {t("common.delete")}
            </button>
          )}
          <button onClick={onClose} disabled={busy} className={btn}>{t("common.cancel")}</button>
          <button onClick={() => void save()} disabled={busy} className={primary}>
            {busy ? <Spinner size={13} /> : <Check size={13} />} {t("hvx.save")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

// ── The section ──────────────────────────────────────────────────────────────

export default function HigoverseExpenses({ t }: { t: T }) {
  const [period, setPeriod] = useState(thisMonth);
  const [summary, setSummary] = useState<HvSummary | null>(null);
  const [rows, setRows] = useState<HvExpense[] | null>(null);
  const [employees, setEmployees] = useState<HvEmployee[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  usePageLoading(rows === null);
  const [expense, setExpense] = useState<HvExpense | Partial<HvExpense> | null>(null);
  const [employee, setEmployee] = useState<HvEmployee | "new" | null>(null);
  const [paying, setPaying] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      const [s, r, e] = await Promise.all([getHvSummary(period), getHvExpenses(period), getHvEmployees()]);
      setSummary(s); setRows(r); setEmployees(e);
    } catch (e) { setError(e instanceof Error ? e.message : t("admin.err_load")); setRows((x) => x ?? []); }
    finally { setBusy(false); }
  }, [period, t]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads when the tab opens and when the month changes
  useEffect(() => { void load(); }, [load]);
  useAutoRefresh(() => void load(), 5 * 60_000, ["auth"]);

  /** What's left of an employee's salary for a month (null: they didn't work then).
   *  Exact for the month on screen; other months use the salary and the server checks. */
  const owedLeft = useCallback((id: string, p: string): number | null => {
    const e = employees.find((x) => x.id === id);
    if (!e) return null;
    const [y, m] = p.split("-").map(Number);
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    if (e.start_date > end || (e.end_date && e.end_date < `${p}-01`)) return null;
    if (p !== summary?.period) return e.monthly_salary;
    const s = summary.staff.find((x) => x.employee_id === id);
    return Math.max(0, e.monthly_salary - (s?.paid ?? 0));
  }, [employees, summary]);

  async function payAll() {
    if (!summary || summary.salaries_left <= 0) return;
    setPaying(true); setError(null); setNotice(null);
    try {
      const r = await payHvSalaries(period, dayIn(period), "bank");
      setNotice(t("hvx.paid_all").replace("{n}", String(r.paid)).replace("{total}", money(r.total)));
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setPaying(false); }
  }
  async function remove(x: HvExpense) {
    setBusy(true); setError(null);
    try { await deleteHvExpense(x.id); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : t("common.error")); setBusy(false); }
  }

  function exportCsv() {
    if (!rows?.length) return;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["Month", "Date", "Category", "For", "Amount (Rwf)", "Paid by", "Reference", "Notes", "Documents", "Recorded by"].map(esc).join(",")]
      .concat(rows.map((x) => [x.period, x.spent_on, t(`hvx.cat_${x.category}`), x.employee_name ?? x.description,
        x.amount, methodLabel(x.method), x.reference, x.notes, x.files.map((f) => f.name).join("; "), x.created_by].map(esc).join(",")));
    const url = URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `higoverse-expenses-${period}.csv` });
    a.click(); URL.revokeObjectURL(url);
  }

  // The month's payroll list to sign: everyone owed a salary that month, paid or not.
  const payroll = summary?.period === period ? summary.staff.filter((s) => s.owed > 0) : [];
  async function payrollFile(save: typeof exportHvPayrollPdf) {
    setError(null);
    try {
      await save(period, payroll.map((s) => {
        const e = employees.find((x) => x.id === s.employee_id);
        // The day the salary was paid (the last one, if paid in parts); empty until it's fully paid.
        const date = s.status === "paid" ? (rows ?? []).filter((x) => x.category === "salary" && x.employee_id === s.employee_id && x.period === period)
          .map((x) => x.spent_on).sort().pop() ?? null : null;
        return { date, name: s.name, position: e?.position ?? null, phone: e?.phone ?? null, amount: s.owed };
      }));
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
  }

  const top = useMemo(() => Math.max(1, ...(summary?.history ?? []).map((h) => Math.max(h.total, h.income))), [summary]);
  const card = (label: string, value: string, sub: string, tone: string) => (
    <div className={`min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 ${tone.includes("red") ? "hgv-warn" : ""}`}>
      <p className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`truncate text-sm font-bold tabular-nums ${tone}`}>{value}</p>
      <p className="truncate text-[11px] text-slate-500">{sub}</p>
    </div>
  );
  const status = (s: "paid" | "partial" | "unpaid") => (
    <span className={`rounded px-1.5 py-px text-[10.5px] font-semibold ${
      s === "paid" ? "bg-emerald-50 text-emerald-700" : s === "partial" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
      {t(`hvx.st_${s}`)}
    </span>
  );
  const past = employees.filter((e) => e.end_date && e.end_date < `${period}-01`);

  return (
    <div className="space-y-2">
      <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5 sm:flex-row sm:items-center">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-800">
            <Receipt size={14} className="text-ink" /> {t("hvx.title")}
          </h2>
          <div className="flex gap-2 sm:ml-auto">
            <input type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={t("hvx.month")}
              className="rounded-lg border border-gray-200 px-2 py-1 text-xs" />
            <button onClick={() => setExpense({ period, category: "rent" })} className={`${primary} flex-1 sm:flex-none`}>
              <Plus size={12} /> {t("hvx.add_expense")}
            </button>
            <button onClick={exportCsv} disabled={!rows?.length} className={btn} aria-label={t("admin.export_csv")} title={t("admin.export_csv")}><Download size={12} /></button>
            <button onClick={() => void load()} disabled={busy} aria-label={t("common.refresh")} className={btn}>
              <RefreshCw size={12} className={busy ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {error && <p className="border-b border-red-100 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}
        {notice && (
          <p className="flex items-center gap-2 border-b border-emerald-100 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            <Check size={14} /> {notice}
            <button onClick={() => setNotice(null)} aria-label={t("common.close")} className="ml-auto text-emerald-600"><X size={14} /></button>
          </p>
        )}

        <div className="border-b border-gray-100 px-3 py-2">
          {!summary ? <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <StatSkeleton key={i} slim />)}</div> : (
            <>
              <div className="hgv-stat-row grid grid-cols-2 gap-2 lg:grid-cols-4">
                {card(t("hvx.total"), `Rwf ${money(summary.total)}`, monthLabel(summary.period), "text-slate-900")}
                {card(t("hvx.salaries"), `Rwf ${money(summary.salaries)}`,
                  summary.salaries_left > 0 ? t("hvx.salaries_left").replace("{left}", money(summary.salaries_left)) : `${t("hvx.of")} ${money(summary.salaries_owed)}`,
                  "text-slate-900")}
                {card(t("hvx.other"), `Rwf ${money(summary.other)}`, t("hvx.other_hint"), "text-slate-900")}
                {card(t("hvx.net"), `${summary.net < 0 ? "−" : ""}Rwf ${money(Math.abs(summary.net))}`,
                  `${t("hvx.income")} ${money(summary.income)}`, summary.net < 0 ? "text-red-700" : "text-[#057642]")}
              </div>
              <div className="mt-2 flex items-end gap-2 overflow-x-auto" aria-label={t("hvx.history")}>
                {summary.history.map((h) => (
                  <button key={h.period} onClick={() => setPeriod(h.period)}
                    title={`${t("hvx.salaries")}: ${money(h.salaries)} · ${t("hvx.other")}: ${money(h.other)} · ${t("hvx.income")}: ${money(h.income)}`}
                    className={`flex min-w-[52px] flex-1 flex-col items-center gap-1 rounded-md px-1 py-0.5 ${h.period === period ? "bg-blue-50" : "hover:bg-slate-50"}`}>
                    <span className="flex h-8 items-end gap-0.5">
                      <span className="flex w-2.5 flex-col justify-end overflow-hidden rounded-t" style={{ height: `${Math.max(2, (h.total / top) * 32)}px` }}>
                        <span className="w-full bg-amber-300" style={{ height: `${h.total ? (h.other / h.total) * 100 : 0}%` }} />
                        <span className="w-full flex-1 bg-[#0a66c2]" />
                      </span>
                      <span className="w-2.5 rounded-t bg-[#057642]" style={{ height: `${Math.max(2, (h.income / top) * 32)}px` }} />
                    </span>
                    <span className="text-[10px] text-slate-500">{monthLabel(h.period)}</span>
                  </button>
                ))}
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-3 text-[10.5px] text-slate-500">
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#0a66c2]" /> {t("hvx.salaries")}</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-amber-300" /> {t("hvx.other")}</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#057642]" /> {t("hvx.income")}</span>
              </p>
              {summary.by_category.length > 0 && (
                <div className="mt-2 grid gap-x-6 gap-y-0.5 sm:grid-cols-2 lg:grid-cols-3">
                  {summary.by_category.map(([c, v]) => (
                    <div key={c} className="flex items-center gap-2 text-xs">
                      <span className="w-24 shrink-0 truncate text-slate-600">{t(`hvx.cat_${c}`)}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <span className={`block h-full rounded-full ${c === "salary" ? "bg-[#0a66c2]" : "bg-amber-300"}`}
                          style={{ width: `${summary.total ? (v / summary.total) * 100 : 0}%` }} />
                      </span>
                      <span className="w-24 shrink-0 text-right font-semibold tabular-nums text-slate-700">{money(v)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {rows === null ? (
          <SkeletonRows rows={8} slim />
        ) : rows.length === 0 ? (
          <div className="py-12 text-center">
            <Receipt size={30} className="mx-auto mb-2 text-gray-200" />
            <p className="text-sm font-semibold text-gray-400">{t("hvx.none")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-700">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] uppercase text-slate-500">
                <tr className="[&>th]:whitespace-nowrap [&>th]:px-2 [&>th]:py-1.5 [&>th]:font-bold">
                  <th>{t("common.date")}</th>
                  <th data-primary>{t("expenses.col_title")}</th>
                  <th>{t("hvx.category")}</th>
                  <th>{t("hvx.amount")}</th>
                  <th>{t("hvx.method")}</th>
                  <th>{t("hvx.reference")}</th>
                  <th>{t("xfile.col")}</th>
                  <th>{t("sinc.by")}</th>
                  <th className="w-px bg-slate-50 sm:sticky sm:right-0" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((x) => (
                  <tr key={x.id} className="group hover:bg-slate-50 [&>td]:px-2 [&>td]:py-1">
                    <td className="whitespace-nowrap tabular-nums">{x.spent_on}</td>
                    <td className="font-semibold text-slate-800">{x.employee_name ?? x.description}</td>
                    <td>
                      <span className={`whitespace-nowrap rounded px-1.5 py-px text-[10.5px] font-semibold ${
                        x.category === "salary" ? "bg-blue-50 text-[#0a66c2]" : "bg-amber-50 text-amber-800"}`}>{t(`hvx.cat_${x.category}`)}</span>
                    </td>
                    <td className="whitespace-nowrap font-bold tabular-nums text-slate-900">{money(x.amount)}</td>
                    <td className="whitespace-nowrap">{x.method ? methodLabel(x.method) : "-"}</td>
                    <td>{x.reference || "-"}</td>
                    <td><FileLinks t={t} files={x.files} onError={setError} /></td>
                    <td className="max-w-[11rem] truncate text-slate-500" title={x.created_by ?? undefined}>{x.created_by ?? "-"}</td>
                    <td className="whitespace-nowrap bg-white group-hover:bg-slate-50 sm:sticky sm:right-0">
                      <span className="flex items-center justify-end gap-1">
                        <button onClick={() => setExpense(x)} disabled={busy} aria-label={t("common.edit")} title={t("common.edit")}
                          className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><Pencil size={13} /></button>
                        <button onClick={() => void remove(x)} disabled={busy} aria-label={t("common.delete")} title={t("common.delete")}
                          className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Employees and their salaries for the month */}
      <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5">
          <h2 className="mr-auto flex items-center gap-2 text-sm font-semibold text-gray-800">
            <Users size={14} className="text-ink" /> {t("hvx.employees")}
            <span className="font-normal text-slate-500">· {monthLabel(period)}</span>
          </h2>
          {summary && summary.salaries_left > 0 && (
            <button onClick={() => void payAll()} disabled={paying} title={t("hvx.pay_all_hint")}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
              {paying ? <Spinner size={12} /> : <Banknote size={12} />}
              {t("hvx.pay_all").replace("{total}", money(summary.salaries_left))}
            </button>
          )}
          <button onClick={() => void payrollFile(exportHvPayrollPdf)} disabled={!payroll.length} className={btn}><Printer size={12} /> {t("payroll.print_sheet")}</button>
          <button onClick={() => void payrollFile(exportHvPayrollExcel)} disabled={!payroll.length} title={t("rra.excel")} aria-label={`${t("payroll.print_sheet")}: ${t("rra.excel")}`} className={btn}><Download size={12} /> {t("common.excel")}</button>
          <button onClick={() => setEmployee("new")} className={btn}><UserPlus size={12} /> {t("hvx.add_employee")}</button>
        </div>
        {rows === null && employees.length === 0 ? (
          <SkeletonRows rows={4} slim />
        ) : employees.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-500">{t("hvx.no_employees")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-700">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] uppercase text-slate-500">
                <tr className="[&>th]:whitespace-nowrap [&>th]:px-2 [&>th]:py-1.5 [&>th]:font-bold">
                  <th data-primary>{t("hvx.name")}</th>
                  <th>{t("hvx.position")}</th>
                  <th>{t("hvx.monthly_salary")}</th>
                  <th>{t("common.status")}</th>
                  <th className="w-px bg-slate-50 sm:sticky sm:right-0" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.filter((e) => !past.includes(e)).map((e) => {
                  const s = summary?.staff.find((x) => x.employee_id === e.id);
                  const left = s ? Math.max(0, s.owed - s.paid) : 0;
                  return (
                    <tr key={e.id} className="group hover:bg-slate-50 [&>td]:px-2 [&>td]:py-1">
                      <td className="font-semibold text-slate-800">{e.name}
                        {e.end_date && <span className="ml-1.5 font-normal text-slate-500">· {t("hvx.left_on")} {e.end_date}</span>}
                      </td>
                      <td>{e.position || "-"}</td>
                      <td className="whitespace-nowrap font-bold tabular-nums text-slate-900">{money(e.monthly_salary)}</td>
                      <td>{s ? status(s.status) : <span className="text-[10.5px] text-slate-400">{t("hvx.not_yet")}</span>}</td>
                      <td className="whitespace-nowrap bg-white group-hover:bg-slate-50 sm:sticky sm:right-0">
                        <span className="flex items-center justify-end gap-1">
                          {left > 0 && (
                            <button onClick={() => setExpense({ period, category: "salary", employee_id: e.id, amount: left })}
                              className="rounded-lg border border-[#0a66c2]/30 px-2 py-px text-[11px] font-semibold text-[#0a66c2] hover:bg-blue-50">
                              {t("hvx.pay")}
                            </button>
                          )}
                          <button onClick={() => setEmployee(e)} aria-label={t("common.edit")} title={t("common.edit")}
                            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><Pencil size={13} /></button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {past.length > 0 && (
          <details className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
            <summary className="cursor-pointer">{t("hvx.former").replace("{n}", String(past.length))}</summary>
            <ul className="mt-1 space-y-1">
              {past.map((e) => (
                <li key={e.id} className="flex items-center gap-2">
                  <span className="flex-1 truncate">{e.name}{e.position ? ` · ${e.position}` : ""} · {t("hvx.left_on")} {e.end_date}</span>
                  <button onClick={() => setEmployee(e)} aria-label={t("common.edit")} className="rounded p-1 hover:bg-slate-100"><Pencil size={12} /></button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {expense && (
        <ExpenseDialog t={t} period={period} start={expense} employees={employees} rows={rows ?? []} owedLeft={owedLeft}
          onClose={() => setExpense(null)} onSaved={() => { setExpense(null); void load(); }}
          onSavedNext={async (what) => { setNotice(t("hvx.saved_next").replace("{what}", what)); await load(); }} />
      )}
      {employee && (
        <EmployeeDialog t={t} start={employee === "new" ? null : employee}
          onClose={() => setEmployee(null)} onSaved={() => { setEmployee(null); void load(); }} />
      )}
    </div>
  );
}
