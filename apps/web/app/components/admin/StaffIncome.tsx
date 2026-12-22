"use client";

// Income page for Higoverse's staff (and the admin): record what a tax client
// paid, and see the payments recorded. Staff never see the agreed fees: the
// server refuses a payment over what is owed without naming any figure, and
// lists a staff member only the payments they recorded. Correcting or
// deleting a payment stays with the admin (Tax clients > payments).

import { useEffect, useMemo, useState } from "react";
import { Check, Plus, RefreshCw, Wallet, X } from "lucide-react";
import { getRecentTaxPayments, getTaxClients, recordTaxPayment, type RecentTaxPayment, type TaxClient } from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import AmountInput from "@/app/components/ui/AmountInput";
import Spinner from "@/app/components/ui/Spinner";
import { SkeletonRows } from "@/app/components/ui/Skeleton";
import { usePageLoading } from "@/lib/page-load";

type T = (k: string) => string;
type Method = "" | "cash" | "mtn" | "bank";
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

const blank = () => ({ client_id: "", period: thisMonth(), amount: "", paid_on: today(), method: "mtn" as Method, reference: "", notes: "" });

export default function StaffIncome({ t, isAdmin }: { t: T; isAdmin: boolean }) {
  const [clients, setClients] = useState<TaxClient[] | null>(null);
  const [rows, setRows] = useState<RecentTaxPayment[] | null>(null);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  usePageLoading(clients === null || rows === null);

  async function load() {
    setLoading(true);
    try {
      const [c, r] = await Promise.all([getTaxClients(), getRecentTaxPayments()]);
      setClients([...c].sort((a, b) => a.name.localeCompare(b.name)));
      setRows(r);
    } catch (e) {
      setClients((c) => c ?? []); setRows((r) => r ?? []);
      setError(e instanceof Error ? e.message : t("admin.err_load"));
    } finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- loads once when the page opens; useAutoRefresh keeps it current
  useEffect(() => { void load(); }, []);
  useAutoRefresh(() => void load(), 5 * 60_000, ["auth"]);

  const monthTotal = useMemo(() => {
    const m = thisMonth();
    return (rows ?? []).filter((p) => (p.created_at ?? p.paid_on).startsWith(m)).reduce((s, p) => s + p.amount, 0);
  }, [rows]);

  async function save() {
    const amount = Number(form.amount);
    const client = clients?.find((c) => c.id === form.client_id);
    if (!client) { setError(t("sinc.err_client")); return; }
    if (!(amount > 0)) { setError(t("tinc.err_amount")); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      await recordTaxPayment({ client_id: client.id, period: form.period, amount, paid_on: form.paid_on,
        method: form.method || null, reference: form.reference || null, notes: form.notes || null });
      setNotice(t("sinc.saved").replace("{amount}", money(amount)).replace("{client}", client.name).replace("{month}", monthLabel(form.period)));
      setForm((f) => ({ ...blank(), period: f.period, paid_on: f.paid_on, method: f.method }));
      setRows(await getRecentTaxPayments());
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-2">
      <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-800">
            <Wallet size={14} className="text-[#057642]" /> {t("sinc.title")}
          </h2>
          <button onClick={() => void load()} disabled={loading} aria-label={t("common.refresh")} className={`${btn} ml-auto`}>
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
          </button>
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

        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="grid gap-2 px-3 py-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t("sinc.client")} wide>
            <select className={input} value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} disabled={!clients}>
              <option value="">{clients ? t("sinc.pick_client") : "…"}</option>
              {clients?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.tin ? ` · ${c.tin}` : ""}</option>)}
            </select>
          </Field>
          <Field label={t("tinc.month")}>
            <input type="month" className={input} value={form.period} onChange={(e) => e.target.value && setForm({ ...form, period: e.target.value })} />
          </Field>
          <Field label={t("tinc.amount")}>
            <AmountInput className={input} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label={t("tinc.paid_on")}>
            <input type="date" className={input} value={form.paid_on} max={today()} onChange={(e) => setForm({ ...form, paid_on: e.target.value })} />
          </Field>
          <Field label={t("tinc.method")}>
            <select className={input} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as Method })}>
              <option value="mtn">MTN MoMo</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="">-</option>
            </select>
          </Field>
          <Field label={t("tinc.reference")}>
            <input className={input} value={form.reference} maxLength={100} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </Field>
          <Field label={t("sinc.notes")}>
            <input className={input} value={form.notes} maxLength={1000} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <div className="flex items-end justify-between gap-2 sm:col-span-2 lg:col-span-4">
            <p className="text-[11px] text-slate-500">{t(isAdmin ? "sinc.hint_admin" : "sinc.hint_staff")}</p>
            <button type="submit" disabled={busy || !clients}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[#057642] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
              {busy ? <Spinner size={13} /> : <Plus size={13} />} {t("tinc.record")}
            </button>
          </div>
        </form>
      </div>

      <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5">
          <h2 className="text-sm font-semibold text-gray-800">{t(isAdmin ? "sinc.recent_all" : "sinc.recent_mine")}</h2>
          {rows && rows.length > 0 && (
            <span className="ml-auto text-xs text-slate-500">{t("sinc.this_month")}: <b className="tabular-nums text-[#057642]">Rwf {money(monthTotal)}</b></span>
          )}
        </div>
        {rows === null ? (
          <SkeletonRows rows={6} slim />
        ) : rows.length === 0 ? (
          <div className="py-10 text-center">
            <Wallet size={28} className="mx-auto mb-2 text-gray-200" />
            <p className="text-sm font-semibold text-gray-400">{t("tinc.none")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-700">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] uppercase text-slate-500">
                <tr className="[&>th]:whitespace-nowrap [&>th]:px-2 [&>th]:py-1.5 [&>th]:font-bold">
                  <th>{t("tinc.paid_on")}</th>
                  <th data-primary>{t("sinc.client")}</th>
                  <th>{t("tinc.month")}</th>
                  <th>{t("tinc.amount")}</th>
                  <th>{t("tinc.method")}</th>
                  <th>{t("tinc.reference")}</th>
                  {isAdmin && <th>{t("sinc.by")}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 [&>td]:px-2 [&>td]:py-1" title={p.notes ?? undefined}>
                    <td className="whitespace-nowrap tabular-nums">{p.paid_on}</td>
                    <td className="font-semibold text-slate-800">{p.client_name ?? "-"}</td>
                    <td className="whitespace-nowrap">{monthLabel(p.period)}</td>
                    <td className="whitespace-nowrap font-bold tabular-nums text-[#057642]">{money(p.amount)}</td>
                    <td className="whitespace-nowrap">{methodLabel(p.method)}</td>
                    <td>{p.reference || "-"}</td>
                    {isAdmin && <td className="whitespace-nowrap text-slate-500">{p.created_by ?? "-"}</td>}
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
