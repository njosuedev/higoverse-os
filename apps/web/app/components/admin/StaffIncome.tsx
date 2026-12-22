"use client";

// Income page for Higoverse's staff and the admin. Every employee records the
// day's income (a service, a sale, a one-off job…). Only employees the admin
// allowed (and the admin) also record what a tax client paid; they still never
// see the agreed fees: the server refuses a payment over what is owed without
// naming any figure. Staff list only what they recorded; correcting and
// deleting stay with the admin.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Landmark, Plus, RefreshCw, Trash2, Wallet, X } from "lucide-react";
import {
  deleteHvIncome, getHvIncomes, getRecentTaxPayments, getTaxClients, recordHvIncome, recordTaxPayment,
  type HvIncome, type RecentTaxPayment, type TaxClient,
} from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import AmountInput from "@/app/components/ui/AmountInput";
import Spinner from "@/app/components/ui/Spinner";
import { SkeletonRows } from "@/app/components/ui/Skeleton";
import { usePageLoading } from "@/lib/page-load";

type T = (k: string) => string;
type Method = "" | "cash" | "mtn" | "bank";
type Kind = "daily" | "tax";
const money = (n: number) => Math.round(n || 0).toLocaleString("en-US");
const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthLabel = (p: string) => new Date(`${p}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const methodLabel = (m: string | null) => (m === "mtn" ? "MTN MoMo" : m === "bank" ? "Bank" : m === "cash" ? "Cash" : "-");

const input = "w-full h-8 rounded-lg border border-slate-200 px-2 text-xs focus:outline-none focus:border-[#057642]";
const btn = "flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40";

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={`block ${wide ? "sm:col-span-2" : ""}`}><span className="mb-0.5 block text-[11px] font-medium text-slate-500">{label}</span>{children}</label>;
}

function MethodSelect({ value, onChange }: { value: Method; onChange: (m: Method) => void }) {
  return (
    <select className={input} value={value} onChange={(e) => onChange(e.target.value as Method)}>
      <option value="cash">Cash</option><option value="mtn">MTN MoMo</option><option value="bank">Bank</option><option value="">-</option>
    </select>
  );
}

/** One line of the list: a day's income or a tax client's payment. */
type Row = {
  key: string; kind: Kind; id: string; day: string; what: string; sub: string | null; payer: string | null;
  amount: number; method: string | null; reference: string | null; notes: string | null; by: string | null; at: string;
};

const blankDaily = () => ({ received_on: today(), description: "", payer: "", amount: "", method: "cash" as Method, reference: "", notes: "" });
const blankTax = () => ({ client_id: "", period: thisMonth(), amount: "", paid_on: today(), method: "mtn" as Method, reference: "", notes: "" });

export default function StaffIncome({ t, isAdmin, canTax }: { t: T; isAdmin: boolean; canTax: boolean }) {
  const [month, setMonth] = useState(thisMonth);
  const [kind, setKind] = useState<Kind>("daily");
  const [daily, setDaily] = useState<HvIncome[] | null>(null);
  const [payments, setPayments] = useState<RecentTaxPayment[]>([]);
  const [clients, setClients] = useState<TaxClient[] | null>(null);
  const [dForm, setDForm] = useState(blankDaily);
  const [tForm, setTForm] = useState(blankTax);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  usePageLoading(daily === null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [d, p] = await Promise.all([getHvIncomes(month), canTax ? getRecentTaxPayments(500) : Promise.resolve([])]);
      setDaily(d); setPayments(p);
    } catch (e) {
      setDaily((d) => d ?? []);
      setError(e instanceof Error ? e.message : t("admin.err_load"));
    } finally { setLoading(false); }
  }, [month, canTax, t]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads when the page opens and when the month changes
  useEffect(() => { void load(); }, [load]);
  useAutoRefresh(() => void load(), 5 * 60_000, ["auth"]);
  // The tax clients, once someone allowed opens the tax form.
  useEffect(() => {
    if (kind !== "tax" || !canTax || clients) return;
    getTaxClients().then((c) => setClients([...c].sort((a, b) => a.name.localeCompare(b.name)))).catch(() => setClients([]));
  }, [kind, canTax, clients]);

  const rows = useMemo<Row[]>(() => {
    const a: Row[] = (daily ?? []).map((x) => ({
      key: `d${x.id}`, kind: "daily", id: x.id, day: x.received_on, what: x.description, sub: null, payer: x.payer,
      amount: x.amount, method: x.method, reference: x.reference, notes: x.notes, by: x.created_by_name ?? x.created_by, at: x.created_at ?? x.received_on,
    }));
    const b: Row[] = payments.filter((p) => p.paid_on.startsWith(month)).map((p) => ({
      key: `t${p.id}`, kind: "tax", id: p.id, day: p.paid_on, what: p.client_name ?? "-", sub: `${t("sinc.tax_for")} ${monthLabel(p.period)}`, payer: null,
      amount: p.amount, method: p.method, reference: p.reference, notes: p.notes, by: p.created_by, at: p.created_at ?? p.paid_on,
    }));
    return [...a, ...b].sort((x, y) => (y.day.localeCompare(x.day)) || y.at.localeCompare(x.at));
  }, [daily, payments, month, t]);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const todayTotal = rows.filter((r) => r.day === today()).reduce((s, r) => s + r.amount, 0);

  async function saveDaily() {
    const amount = Number(dForm.amount);
    if (!dForm.description.trim()) { setError(t("sinc.err_what")); return; }
    if (!(amount > 0)) { setError(t("tinc.err_amount")); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      await recordHvIncome({ received_on: dForm.received_on, description: dForm.description, payer: dForm.payer || null, amount,
        method: dForm.method || null, reference: dForm.reference || null, notes: dForm.notes || null });
      setNotice(t("sinc.saved_daily").replace("{amount}", money(amount)).replace("{what}", dForm.description.trim()));
      setDForm((f) => ({ ...blankDaily(), received_on: f.received_on, method: f.method }));
      if (!dForm.received_on.startsWith(month)) setMonth(dForm.received_on.slice(0, 7)); else await load();
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  async function saveTax() {
    const amount = Number(tForm.amount);
    const client = clients?.find((c) => c.id === tForm.client_id);
    if (!client) { setError(t("sinc.err_client")); return; }
    if (!(amount > 0)) { setError(t("tinc.err_amount")); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      await recordTaxPayment({ client_id: client.id, period: tForm.period, amount, paid_on: tForm.paid_on,
        method: tForm.method || null, reference: tForm.reference || null, notes: tForm.notes || null });
      setNotice(t("sinc.saved").replace("{amount}", money(amount)).replace("{client}", client.name).replace("{month}", monthLabel(tForm.period)));
      setTForm((f) => ({ ...blankTax(), period: f.period, paid_on: f.paid_on, method: f.method }));
      if (!tForm.paid_on.startsWith(month)) setMonth(tForm.paid_on.slice(0, 7)); else await load();
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true); setError(null);
    try { await deleteHvIncome(id); setConfirmDel(null); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  const tabBtn = (k: Kind, icon: React.ReactNode, label: string) => (
    <button type="button" onClick={() => { setKind(k); setError(null); }} aria-pressed={kind === k}
      className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${kind === k ? "bg-white text-[#057642] shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
      {icon} {label}
    </button>
  );
  const showTax = canTax && kind === "tax";
  const submit = (
    <button type="submit" disabled={busy || (showTax && !clients)}
      className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#057642] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
      {busy ? <Spinner size={13} /> : <Plus size={13} />} {t(showTax ? "tinc.record" : "sinc.record_daily")}
    </button>
  );

  return (
    <div className="space-y-2">
      <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-800">
            <Wallet size={14} className="text-[#057642]" /> {t("sinc.title")}
          </h2>
          {canTax && (
            <div className="flex gap-0.5 rounded-lg bg-slate-100 p-0.5 sm:ml-3">
              {tabBtn("daily", <Wallet size={12} />, t("sinc.kind_daily"))}
              {tabBtn("tax", <Landmark size={12} />, t("sinc.kind_tax"))}
            </div>
          )}
        </div>

        {error && (
          <p className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
            <button onClick={() => setError(null)} aria-label={t("common.close")} className="ml-auto text-red-400"><X size={14} /></button>
          </p>
        )}
        {notice && (
          <p className="flex items-center gap-2 border-b border-emerald-100 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            <Check size={14} /> {notice}
            <button onClick={() => setNotice(null)} aria-label={t("common.close")} className="ml-auto text-emerald-600"><X size={14} /></button>
          </p>
        )}

        {!showTax ? (
          <form onSubmit={(e) => { e.preventDefault(); void saveDaily(); }} className="grid gap-2 px-3 py-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t("sinc.day")}>
              <input type="date" className={input} value={dForm.received_on} max={today()} onChange={(e) => e.target.value && setDForm({ ...dForm, received_on: e.target.value })} />
            </Field>
            <Field label={t("sinc.what")}>
              <input className={input} value={dForm.description} maxLength={255} placeholder={t("sinc.what_ph")} onChange={(e) => setDForm({ ...dForm, description: e.target.value })} />
            </Field>
            <Field label={t("sinc.payer")}>
              <input className={input} value={dForm.payer} maxLength={255} onChange={(e) => setDForm({ ...dForm, payer: e.target.value })} />
            </Field>
            <Field label={t("tinc.amount")}>
              <AmountInput className={input} value={dForm.amount} onChange={(e) => setDForm({ ...dForm, amount: e.target.value })} />
            </Field>
            <Field label={t("tinc.method")}><MethodSelect value={dForm.method} onChange={(m) => setDForm({ ...dForm, method: m })} /></Field>
            <Field label={t("tinc.reference")}>
              <input className={input} value={dForm.reference} maxLength={100} onChange={(e) => setDForm({ ...dForm, reference: e.target.value })} />
            </Field>
            <Field label={t("sinc.notes")} wide>
              <input className={input} value={dForm.notes} maxLength={1000} onChange={(e) => setDForm({ ...dForm, notes: e.target.value })} />
            </Field>
            <div className="flex items-end justify-between gap-2 sm:col-span-2 lg:col-span-4">
              <p className="text-[11px] text-slate-500">{t(isAdmin ? "sinc.hint_daily_admin" : "sinc.hint_daily_staff")}</p>
              {submit}
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void saveTax(); }} className="grid gap-2 px-3 py-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t("sinc.client")} wide>
              <select className={input} value={tForm.client_id} onChange={(e) => setTForm({ ...tForm, client_id: e.target.value })} disabled={!clients}>
                <option value="">{clients ? t("sinc.pick_client") : "…"}</option>
                {clients?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.tin ? ` · ${c.tin}` : ""}</option>)}
              </select>
            </Field>
            <Field label={t("tinc.month")}>
              <input type="month" className={input} value={tForm.period} onChange={(e) => e.target.value && setTForm({ ...tForm, period: e.target.value })} />
            </Field>
            <Field label={t("tinc.amount")}>
              <AmountInput className={input} value={tForm.amount} onChange={(e) => setTForm({ ...tForm, amount: e.target.value })} />
            </Field>
            <Field label={t("tinc.paid_on")}>
              <input type="date" className={input} value={tForm.paid_on} max={today()} onChange={(e) => e.target.value && setTForm({ ...tForm, paid_on: e.target.value })} />
            </Field>
            <Field label={t("tinc.method")}><MethodSelect value={tForm.method} onChange={(m) => setTForm({ ...tForm, method: m })} /></Field>
            <Field label={t("tinc.reference")}>
              <input className={input} value={tForm.reference} maxLength={100} onChange={(e) => setTForm({ ...tForm, reference: e.target.value })} />
            </Field>
            <Field label={t("sinc.notes")}>
              <input className={input} value={tForm.notes} maxLength={1000} onChange={(e) => setTForm({ ...tForm, notes: e.target.value })} />
            </Field>
            <div className="flex items-end justify-between gap-2 sm:col-span-2 lg:col-span-4">
              <p className="text-[11px] text-slate-500">{t(isAdmin ? "sinc.hint_admin" : "sinc.hint_staff")}</p>
              {submit}
            </div>
          </form>
        )}
      </div>

      <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5">
          <h2 className="text-sm font-semibold text-gray-800">{t(isAdmin ? "sinc.recent_all" : "sinc.recent_mine")}</h2>
          <span className="text-xs text-slate-500">
            {month === thisMonth() && <>{t("sinc.today")}: <b className="tabular-nums text-slate-800">{money(todayTotal)}</b> · </>}
            {t("sinc.month_total")}: <b className="tabular-nums text-[#057642]">Rwf {money(total)}</b>
          </span>
          <div className="ml-auto flex gap-2">
            <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t("tinc.month")}
              className="rounded-lg border border-gray-200 px-2 py-1 text-xs" />
            <button onClick={() => void load()} disabled={loading} aria-label={t("common.refresh")} className={btn}>
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>
        {daily === null ? (
          <SkeletonRows rows={6} slim />
        ) : rows.length === 0 ? (
          <div className="py-10 text-center">
            <Wallet size={28} className="mx-auto mb-2 text-gray-200" />
            <p className="text-sm font-semibold text-gray-400">{t("sinc.none")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-700">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] uppercase text-slate-500">
                <tr className="[&>th]:whitespace-nowrap [&>th]:px-2 [&>th]:py-1.5 [&>th]:font-bold">
                  <th>{t("sinc.day")}</th>
                  <th data-primary>{t("sinc.what")}</th>
                  <th>{t("sinc.payer")}</th>
                  <th>{t("tinc.amount")}</th>
                  <th>{t("tinc.method")}</th>
                  <th>{t("tinc.reference")}</th>
                  {isAdmin && <th>{t("sinc.by")}</th>}
                  {isAdmin && <th className="w-px" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50 [&>td]:px-2 [&>td]:py-1" title={r.notes ?? undefined}>
                    <td className="whitespace-nowrap tabular-nums">{r.day}</td>
                    <td>
                      <span className="font-semibold text-slate-800">{r.what}</span>
                      {r.kind === "tax" && <span className="ml-1.5 whitespace-nowrap rounded bg-blue-50 px-1.5 py-px text-[10.5px] font-semibold text-[#0a66c2]">{r.sub}</span>}
                    </td>
                    <td>{r.payer || "-"}</td>
                    <td className="whitespace-nowrap font-bold tabular-nums text-[#057642]">{money(r.amount)}</td>
                    <td className="whitespace-nowrap">{methodLabel(r.method)}</td>
                    <td>{r.reference || "-"}</td>
                    {isAdmin && <td className="whitespace-nowrap text-slate-500">{r.by ?? "-"}</td>}
                    {isAdmin && (
                      <td className="whitespace-nowrap text-right">
                        {r.kind === "daily" && (confirmDel === r.id ? (
                          <span className="flex items-center justify-end gap-1">
                            <button onClick={() => void remove(r.id)} disabled={busy} className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">{t("common.delete")}</button>
                            <button onClick={() => setConfirmDel(null)} aria-label={t("common.cancel")} className="rounded p-1 text-gray-400 hover:bg-gray-100"><X size={12} /></button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmDel(r.id)} disabled={busy} aria-label={t("common.delete")} title={t("common.delete")}
                            className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                        ))}
                      </td>
                    )}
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
