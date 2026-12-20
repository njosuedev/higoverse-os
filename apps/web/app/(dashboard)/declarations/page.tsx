"use client";

// Tax declarations of a car company. The owner and the manager enter them
// here; the accountant opens this page from the cards of their Home and only
// reads it.

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, FileText, Pencil, Plus, Trash2 } from "lucide-react";
import DeepLink from "@/app/components/DeepLink";
import Modal from "@/app/components/ui/Modal";
import { SlimTableSkeleton } from "@/app/components/ui/Skeleton";
import { isListedTax, TAX_TYPES, taxName } from "@/lib/admin-api";
import { useAuth } from "@/lib/auth-context";
import {
  CARDS, countOf, DECLARATION_WRITERS, deleteDeclaration, getDeclarations, inCard, ofYear, periodLabel, saveDeclaration, statusOf, today,
  usualDueDate, usualPeriod, type CardKey, type Declaration,
} from "@/lib/declarations";
import { askConfirm, notify } from "@/lib/dialogs";
import { apiError } from "@/lib/income";
import { useLanguage } from "@/lib/language-context";
import { useShopSettings } from "@/lib/shop-settings-context";

const BADGE = {
  current: "bg-ink-soft text-ink", late: "bg-warning-soft text-warning",
  unpaid: "bg-accent-soft text-accent-dark", paid: "bg-success-soft text-success",
};
type Tab = Exclude<CardKey, "types">;
const TABS = CARDS.filter((k): k is Tab => k !== "types");

export default function DeclarationsPage() {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const { currency } = useShopSettings();
  const canEdit = DECLARATION_WRITERS.has(user?.role ?? "");
  const thisYear = new Date().getFullYear();
  const [rows, setRows] = useState<Declaration[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab | "">("");
  const [year, setYear] = useState(thisYear);
  const [editing, setEditing] = useState<Declaration | "new" | null>(null);

  const load = useCallback(async () => {
    try { setRows(await getDeclarations()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { const id = setTimeout(() => void load(), 0); return () => clearTimeout(id); }, [load]);

  async function remove(d: Declaration) {
    const ok = await askConfirm({ message: `${t("decl.delete_q")} ${taxName(d.tax_type, t)} · ${periodLabel(d.period, lang)}`, danger: true });
    if (!ok) return;
    try { await deleteDeclaration(d.id); await load(); } catch (e) { notify(apiError(e, t("common.something_wrong"))); }
  }

  const mine = ofYear(rows ?? [], year);
  const shown = mine.filter((d) => !tab || inCard(d, tab));
  const years = [...new Set([thisYear, ...(rows ?? []).map((d) => Number(d.period.slice(0, 4)))])].sort((a, b) => b - a);
  const num = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${on ? "border-ink bg-ink text-white" : "border-border bg-white text-text-muted hover:text-text"}`;

  return (
    <div className="min-h-screen">
      <DeepLink keys={["status"]} onParams={(p) => { const s = TABS.find((k) => k === p.get("status")); if (s) setTab(s); }} />
      <main className="mx-auto max-w-7xl space-y-2 px-3 py-3 sm:px-5 sm:py-4 compact:max-w-[1480px] compact:py-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto flex items-center gap-2 text-base font-bold text-text"><FileText size={16} className="text-ink" /> {t("decl.title")}</h1>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label={t("decl.year")}
            className="h-7 rounded-lg border border-border bg-white px-2 text-xs text-text">
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {canEdit && (
            <button type="button" onClick={() => setEditing("new")} className="flex h-7 items-center gap-1.5 rounded-lg bg-ink px-3 text-xs font-semibold text-white hover:bg-ink-dark">
              <Plus size={13} /> {t("decl.add")}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={!tab} onClick={() => setTab("")} className={chip(!tab)}>{t("common.all")} {rows ? mine.length : ""}</button>
          {TABS.map((k) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={chip(tab === k)}>
              {t(`decl.card_${k}`)} {rows ? countOf(mine, k) : ""}
            </button>
          ))}
        </div>

        {failed && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent-dark">
            <AlertTriangle size={14} className="shrink-0" /><span className="flex-1">{t("decl.load_failed")}</span>
            <button type="button" onClick={() => void load()} className="font-semibold underline">{t("common.retry")}</button>
          </div>
        )}

        {!rows ? (!failed && <div className="overflow-hidden rounded-xl border border-border bg-white"><SlimTableSkeleton cols={[3, 2, 2, 2, 2, 2, 2, 2]} rows={10} /></div>) : (
          <div className="overflow-hidden rounded-xl border border-border bg-white">
            {shown.length === 0 ? (
              <p className="px-4 py-10 text-center text-xs text-text-muted">{t(mine.length ? "decl.none_here" : canEdit ? "decl.empty_manager" : "decl.empty")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-text-faint">
                    <tr>
                      <th data-primary className="px-3 py-2">{t("decl.tax")}</th><th className="px-3 py-2">{t("decl.period")}</th>
                      <th className="px-3 py-2">{t("decl.status")}</th><th className="px-3 py-2">{t("decl.due")}</th>
                      <th className="px-3 py-2">{t("decl.declared_on")}</th><th className="px-3 py-2 text-right">{t("decl.amount")} ({currency})</th>
                      <th className="px-3 py-2 text-right">{t("decl.left")}</th><th className="px-3 py-2">{t("decl.reference")}</th>
                      {canEdit && <th className="px-3 py-2"><span className="sr-only">{t("common.edit")}</span></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shown.map((d) => {
                      const s = statusOf(d);
                      const left = Math.max(0, d.amount - d.paid);
                      return (
                        <tr key={d.id} className="hover:bg-paper-dim/50">
                          <td className="px-3 py-2 font-semibold text-text" title={d.notes ?? undefined}>{taxName(d.tax_type, t)}</td>
                          <td className="px-3 py-2 capitalize">{periodLabel(d.period, lang)}</td>
                          <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${BADGE[s]}`}>{t(`decl.card_${s}`)}</span></td>
                          <td className="px-3 py-2 tabular-nums">{d.due_date}</td>
                          <td className="px-3 py-2 tabular-nums">{d.declared_on ?? "-"}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{d.amount ? num(d.amount) : "-"}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">{left ? num(left) : "-"}</td>
                          <td className="px-3 py-2">{d.reference ?? "-"}</td>
                          {canEdit && (
                            <td className="px-3 py-2">
                              <span className="flex justify-end gap-1">
                                <button type="button" onClick={() => setEditing(d)} aria-label={t("common.edit")} title={t("common.edit")} className="rounded p-1 text-ink hover:bg-ink-soft"><Pencil size={13} /></button>
                                <button type="button" onClick={() => void remove(d)} aria-label={t("common.delete")} title={t("common.delete")} className="rounded p-1 text-accent-dark hover:bg-accent-soft"><Trash2 size={13} /></button>
                              </span>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>
      {editing && <Form item={editing === "new" ? null : editing} currency={currency} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </div>
  );
}

const FIELD = "h-9 w-full rounded-lg border border-border bg-white px-2.5 text-sm text-text focus:border-ink focus:outline-none";

function Form({ item, currency, onClose, onSaved }: { item: Declaration | null; currency: string; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useLanguage();
  const listed = !item || isListedTax(item.tax_type);
  const [tax, setTax] = useState(item ? (listed ? item.tax_type : "other") : "vat");
  const [other, setOther] = useState(item && !listed ? item.tax_type : "");
  const [period, setPeriod] = useState(() => item?.period ?? usualPeriod("vat"));
  const [due, setDue] = useState(() => item?.due_date ?? usualDueDate(usualPeriod("vat")));
  const [declaredOn, setDeclaredOn] = useState(item?.declared_on ?? "");
  const [amount, setAmount] = useState(item?.amount ? String(item.amount) : "");
  const [paid, setPaid] = useState(item?.paid ? String(item.paid) : "");
  const [reference, setReference] = useState(item?.reference ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [y, part = ""] = period.split("-");
  const nowYear = new Date().getFullYear();
  const years = [...new Set([Number(y), nowYear + 1, nowYear, nowYear - 1, nowYear - 2, nowYear - 3])].sort((a, b) => b - a);
  function pickPeriod(p: string) { setPeriod(p); setDue(usualDueDate(p)); }
  function pickTax(code: string) { setTax(code); if (!item && code !== "other") pickPeriod(usualPeriod(code)); }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const name = tax === "other" ? other.trim() : tax;
    const a = Number(amount || 0), p = declaredOn ? Number(paid || 0) : 0;
    if (name.length < 2) { setError(t("decl.err_tax")); return; }
    if (!due) { setError(t("decl.err_due")); return; }
    if (!(a >= 0) || !(p >= 0) || p > a) { setError(t("decl.err_paid")); return; }
    setBusy(true); setError("");
    try {
      await saveDeclaration({
        tax_type: name, period, due_date: due, declared_on: declaredOn || null, amount: a, paid: p,
        reference: reference.trim() || null, notes: notes.trim() || null,
      }, item?.id);
      onSaved();
    } catch (err) {
      setError(/error: 409/.test(String(err)) ? t("decl.err_twice") : apiError(err, t("common.something_wrong")));
      setBusy(false);
    }
  }
  const label = (text: string, el: React.ReactNode, hint?: string) => (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold text-text-muted">{text}</span>{el}
      {hint && <span className="mt-1 block text-[11px] text-text-faint">{hint}</span>}
    </label>
  );

  return (
    <Modal open onClose={onClose} title={t(item ? "decl.edit" : "decl.add")}>
      <form onSubmit={save} className="space-y-3">
        {error && <p role="alert" className="rounded-lg bg-accent-soft px-3 py-2 text-xs text-accent-dark">{error}</p>}
        {label(t("decl.tax"), (
          <select value={tax} onChange={(e) => pickTax(e.target.value)} className={FIELD}>
            {TAX_TYPES.map((c) => <option key={c} value={c}>{taxName(c, t)}</option>)}
            <option value="other">{t("decl.other_tax")}</option>
          </select>
        ))}
        {tax === "other" && label(t("decl.other_name"), <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={60} className={FIELD} />)}
        <div className="grid grid-cols-2 gap-3">
          {label(t("decl.period"), (
            <select value={part} onChange={(e) => pickPeriod(e.target.value ? `${y}-${e.target.value}` : y)} className={`${FIELD} capitalize`}>
              <option value="">{t("decl.whole_year")}</option>
              {["Q1", "Q2", "Q3", "Q4"].map((q) => <option key={q} value={q}>{q}</option>)}
              {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).map((m) => <option key={m} value={m}>{periodLabel(`${y}-${m}`, lang)}</option>)}
            </select>
          ))}
          {label(t("decl.year"), (
            <select value={y} onChange={(e) => pickPeriod(part ? `${e.target.value}-${part}` : e.target.value)} className={FIELD}>
              {years.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          ))}
          {label(t("decl.due"), <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={FIELD} />, t("decl.due_hint"))}
          {label(t("decl.declared_on"), <input type="date" value={declaredOn} max={today()} onChange={(e) => setDeclaredOn(e.target.value)} className={FIELD} />, t("decl.declared_hint"))}
          {label(`${t("decl.amount")} (${currency})`, <input type="number" min={0} step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={FIELD} />)}
          <div>
            {label(`${t("decl.paid")} (${currency})`, <input type="number" min={0} step="any" inputMode="decimal" value={declaredOn ? paid : ""} disabled={!declaredOn} onChange={(e) => setPaid(e.target.value)} className={`${FIELD} disabled:opacity-50`} />)}
            {declaredOn && Number(amount) > 0 && paid !== amount && <button type="button" onClick={() => setPaid(amount)} className="mt-1 text-[11px] font-semibold text-ink">{t("decl.paid_full")}</button>}
          </div>
        </div>
        {label(t("decl.reference"), <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} className={FIELD} />)}
        {label(t("common.notes"), <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} className={FIELD} />)}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-xs font-semibold text-text-muted hover:bg-paper-dim">{t("common.cancel")}</button>
          <button type="submit" disabled={busy} className="rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink-dark disabled:opacity-50">{t(item ? "common.save" : "decl.add")}</button>
        </div>
      </form>
    </Modal>
  );
}
