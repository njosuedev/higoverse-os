"use client";

// Income page for Higoverse's staff and the admin. Every employee records the
// day's income (a service, a sale, a one-off job…). Only employees the admin
// allowed (and the admin) also record what a tax client paid; they still never
// see the agreed fees: the server refuses a payment over what is owed without
// naming any figure. Staff list the whole team's daily income and correct
// what they recorded; tax payments and deleting stay with the admin. Looks like the accountant's pages: SmartCard.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, Landmark, Pencil, Plus, RefreshCw, Trash2, TrendingUp, Wallet, X } from "lucide-react";
import {
  deleteHvIncome, editHvIncome, getHvIncomes, getRecentTaxPayments, getTaxClients, recordHvIncome, recordTaxPayment,
  type HvIncome, type RecentTaxPayment, type TaxClient,
} from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import AmountInput from "@/app/components/ui/AmountInput";
import Spinner from "@/app/components/ui/Spinner";
import SmartCard, { SMART_GRID_SMALL, SMART_PANEL, SMART_TITLE, SmartCardBones } from "@/app/components/dashboard/SmartCard";
import { SkeletonRows } from "@/app/components/ui/Skeleton";
import { usePageLoading } from "@/lib/page-load";

type T = (k: string) => string;
type Method = "" | "cash" | "mtn" | "bank";
type Kind = "daily" | "tax";
/** The card whose income is listed. */
type Show = "all" | "today" | Kind;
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
  amount: number; method: string | null; reference: string | null; notes: string | null; by: string | null; at: string; mine: boolean;
};

const blankDaily = () => ({ received_on: today(), description: "", payer: "", amount: "", method: "cash" as Method, reference: "", notes: "" });
const blankTax = () => ({ client_id: "", period: thisMonth(), amount: "", paid_on: today(), method: "mtn" as Method, reference: "", notes: "" });

export default function StaffIncome({ t, isAdmin, canTax }: { t: T; isAdmin: boolean; canTax: boolean }) {
  const [month, setMonth] = useState(thisMonth);
  const [show, setShow] = useState<Show>("all");
  const [kind, setKind] = useState<Kind>("daily");
  const [daily, setDaily] = useState<HvIncome[] | null>(null);
  const [payments, setPayments] = useState<RecentTaxPayment[]>([]);
  const [clients, setClients] = useState<TaxClient[] | null>(null);
  const [dForm, setDForm] = useState(blankDaily);
  const [tForm, setTForm] = useState(blankTax);
  const [editing, setEditing] = useState<string | null>(null);   // the daily income being corrected
  const formRef = useRef<HTMLFormElement>(null);
  const whatRef = useRef<HTMLInputElement>(null);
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
  useAutoRefresh(() => {
    void load();
    // A client a colleague just added can be chosen at once.
    if (clients) getTaxClients().then((c) => setClients([...c].sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {});
  }, 5 * 60_000, ["auth"]);
  // The tax clients, once someone allowed opens the tax form.
  useEffect(() => {
    if (kind !== "tax" || !canTax || clients) return;
    getTaxClients().then((c) => setClients([...c].sort((a, b) => a.name.localeCompare(b.name)))).catch(() => setClients([]));
  }, [kind, canTax, clients]);

  const rows = useMemo<Row[]>(() => {
    const a: Row[] = (daily ?? []).map((x) => ({
      key: `d${x.id}`, kind: "daily", id: x.id, day: x.received_on, what: x.description, sub: null, payer: x.payer,
      amount: x.amount, method: x.method, reference: x.reference, notes: x.notes, by: x.created_by_name ?? x.created_by, at: x.created_at ?? x.received_on, mine: x.mine,
    }));
    const b: Row[] = payments.filter((p) => p.paid_on.startsWith(month)).map((p) => ({
      key: `t${p.id}`, kind: "tax", id: p.id, day: p.paid_on, what: p.client_name ?? "-", sub: `${t("sinc.tax_for")} ${monthLabel(p.period)}`, payer: null,
      amount: p.amount, method: p.method, reference: p.reference, notes: p.notes, by: p.created_by, at: p.created_at ?? p.paid_on, mine: false,
    }));
    return [...a, ...b].sort((x, y) => (y.day.localeCompare(x.day)) || y.at.localeCompare(x.at));
  }, [daily, payments, month, t]);
  // What the cards count, and what the list shows.
  const current = month === thisMonth();
  const todays = current ? rows.filter((r) => r.day === today()) : [];
  const ofKind = (k: Kind) => rows.filter((r) => r.kind === k);
  const sum = (list: Row[]) => list.reduce((s, r) => s + r.amount, 0);
  const count = (list: Row[]) => `${list.length} ${t("common.records")}`;
  const shown = show === "today" ? todays : show === "all" ? rows : ofKind(show);
  /** A second tap on a card lists everything again. */
  const pick = (s: Show) => setShow((now) => (now === s ? "all" : s));
  const cards = canTax ? SMART_GRID_SMALL : "grid grid-cols-2 gap-2";

  function edit(id: string) {
    const x = daily?.find((d) => d.id === id);
    if (!x) return;
    setKind("daily"); setEditing(id); setConfirmDel(null); setError(null); setNotice(null);
    setDForm({ received_on: x.received_on, description: x.description, payer: x.payer ?? "", amount: String(x.amount),
      method: x.method ?? "", reference: x.reference ?? "", notes: x.notes ?? "" });
    // After the daily form is on screen (the tax one may have been open).
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      whatRef.current?.focus({ preventScroll: true });
    });
  }
  function stopEditing() { setEditing(null); setDForm(blankDaily()); setError(null); }

  async function saveDaily() {
    const amount = Number(dForm.amount);
    if (!dForm.description.trim()) { setError(t("sinc.err_what")); return; }
    if (!(amount > 0)) { setError(t("tinc.err_amount")); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      const entry = { received_on: dForm.received_on, description: dForm.description, payer: dForm.payer || null, amount,
        method: dForm.method || null, reference: dForm.reference || null, notes: dForm.notes || null };
      if (editing) await editHvIncome(editing, entry); else await recordHvIncome(entry);
      setNotice(t(editing ? "sexp.changed" : "sinc.saved_daily").replace("{amount}", money(amount)).replace("{what}", dForm.description.trim()));
      setShow("all");   // so the new one is in the list
      setEditing(null);
      setDForm((f) => (editing ? blankDaily() : { ...blankDaily(), received_on: f.received_on, method: f.method }));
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
      setShow("all");
      setTForm((f) => ({ ...blankTax(), period: f.period, paid_on: f.paid_on, method: f.method }));
      if (!tForm.paid_on.startsWith(month)) setMonth(tForm.paid_on.slice(0, 7)); else await load();
    } catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true); setError(null);
    try { await deleteHvIncome(id); setConfirmDel(null); if (editing === id) stopEditing(); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(false); }
  }

  const tabBtn = (k: Kind, icon: React.ReactNode, label: string) => (
    <button type="button" onClick={() => { if (editing) stopEditing(); setKind(k); setError(null); }} aria-pressed={kind === k}
      className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-semibold ${kind === k ? "bg-white text-[#0a66c2] shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
      {icon} {label}
    </button>
  );
  const showTax = canTax && kind === "tax";
  const submit = (
    <span className="col-span-2 flex justify-end gap-1 lg:col-span-1">
    {editing && <button type="button" onClick={stopEditing} disabled={busy} className={btn}>{t("common.cancel")}</button>}
    <button type="submit" disabled={busy || (showTax && !clients)}
      title={t(showTax ? (isAdmin ? "sinc.hint_admin" : "sinc.hint_staff") : (isAdmin ? "sinc.hint_daily_admin" : "sinc.hint_daily_staff"))}
      className="flex-1 bg-[#0a66c2] flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11.5px] font-semibold text-white disabled:opacity-50 lg:h-[26px] lg:py-0">
      {busy ? <Spinner size={13} /> : editing ? <Check size={13} /> : <Plus size={13} />} {t(showTax ? "tinc.record" : editing ? "hvx.save" : "sinc.record_daily")}
    </button>
    </span>
  );

  return (
    <div className="space-y-2">
      {/* The figures; a tap lists what each one counts */}
      {daily === null ? <SmartCardBones n={canTax ? 4 : 2} small className={cards} /> : (
        <div className={`hgv-fade-in ${cards}`}>
          <SmartCard small title={t("sinc.today")} value={current ? `Rwf ${money(sum(todays))}` : "-"} note={current ? count(todays) : undefined} icon={CalendarDays}
            pressed={show === "today"} onClick={() => { if (!current) setMonth(thisMonth()); pick("today"); }} />
          <SmartCard small title={current ? t("sinc.month_total") : monthLabel(month)} value={`Rwf ${money(sum(rows))}`} note={count(rows)} icon={TrendingUp}
            pressed={show === "all"} onClick={() => setShow("all")} />
          {canTax && <>
            <SmartCard small title={t("sinc.kind_daily")} value={`Rwf ${money(sum(ofKind("daily")))}`} note={count(ofKind("daily"))} icon={Wallet}
              pressed={show === "daily"} onClick={() => pick("daily")} />
            <SmartCard small title={t("sinc.kind_tax")} value={`Rwf ${money(sum(ofKind("tax")))}`} note={count(ofKind("tax"))} icon={Landmark}
              pressed={show === "tax"} onClick={() => pick("tax")} />
          </>}
        </div>
      )}

      <div className={`${SMART_PANEL} hgv-grid-actions !px-2 !pb-2 !pt-1.5 ${editing ? "ring-1 ring-[#0a66c2]" : ""}`}>
        <div className="mb-1 flex flex-wrap items-center gap-1.5 lg:grid lg:grid-cols-[1fr_auto_1fr]">
          {canTax ? (
            <div className="flex gap-0.5 rounded-md bg-slate-100 p-0.5 max-lg:order-last lg:justify-self-start">
              {tabBtn("daily", <Wallet size={12} />, t("sinc.kind_daily"))}
              {tabBtn("tax", <Landmark size={12} />, t("sinc.kind_tax"))}
            </div>
          ) : <span className="max-lg:hidden" />}
          <h2 className={`${SMART_TITLE} !text-[16px]`}>{t(editing ? "sinc.edit" : "sinc.title")}</h2>
          <div className="ml-auto flex gap-1">
            <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t("tinc.month")}
              className="rounded-md border border-gray-200 px-1.5 text-[11.5px] lg:h-[26px]" />
            <button type="button" onClick={() => void load()} disabled={loading} aria-label={t("common.refresh")} className={btn}>
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {error && (
          <p className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-2 py-1 text-xs text-red-700">
            {error}
            <button onClick={() => setError(null)} aria-label={t("common.close")} className="ml-auto text-red-400"><X size={14} /></button>
          </p>
        )}
        {notice && (
          <p className="flex items-center gap-2 border-b border-emerald-100 bg-emerald-50 px-2 py-1 text-xs text-emerald-800">
            <Check size={14} /> {notice}
            <button onClick={() => setNotice(null)} aria-label={t("common.close")} className="ml-auto text-emerald-600"><X size={14} /></button>
          </p>
        )}

        {!showTax ? (
          <form ref={formRef} onSubmit={(e) => { e.preventDefault(); void saveDaily(); }}
            className={`${formRow} lg:grid-cols-[112px_minmax(0,1.4fr)_minmax(0,1fr)_100px_92px_100px_minmax(0,1fr)_auto]`}>
            <Field label={t("sinc.day")}>
              <input type="date" className={input} value={dForm.received_on} max={today()} onChange={(e) => e.target.value && setDForm({ ...dForm, received_on: e.target.value })} />
            </Field>
            <Field label={t("sinc.what")}>
              <input ref={whatRef} className={input} value={dForm.description} maxLength={255} placeholder={t("sinc.what_ph")} onChange={(e) => setDForm({ ...dForm, description: e.target.value })} />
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
            {submit}
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void saveTax(); }}
            className={`${formRow} lg:grid-cols-[minmax(0,1.6fr)_128px_100px_112px_92px_100px_minmax(0,1fr)_auto]`}>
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
            {submit}
          </form>
        )}
        {daily === null ? (
          <SkeletonRows rows={6} slim />
        ) : shown.length === 0 ? (
          <div className="py-6 text-center">
            <Wallet size={20} className="mx-auto mb-1 text-gray-200" />
            <p className="text-xs font-semibold text-gray-400">{t(rows.length ? "common.no_data" : "sinc.none")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-700 sm:text-[11.5px]">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[10.5px] uppercase text-slate-500">
                <tr className="[&>th]:whitespace-nowrap [&>th]:px-1.5 [&>th]:py-[3px] [&>th]:font-bold">
                  <th>{t("sinc.day")}</th>
                  <th data-primary>{t("sinc.what")}</th>
                  <th>{t("sinc.payer")}</th>
                  <th>{t("tinc.amount")}</th>
                  <th>{t("tinc.method")}</th>
                  <th>{t("tinc.reference")}</th>
                  <th>{t("sinc.by")}</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((r) => (
                  <tr key={r.key} className={`[&>td]:px-1.5 [&>td]:py-px ${editing === r.id ? "bg-blue-50" : "hover:bg-slate-50"}`} title={r.notes ?? undefined}>
                    <td className="whitespace-nowrap tabular-nums">{r.day}</td>
                    <td>
                      <span className="font-semibold text-slate-800">{r.what}</span>
                      {r.kind === "tax" && <span className="ml-1.5 whitespace-nowrap rounded bg-blue-50 px-1.5 py-px text-[10.5px] font-semibold text-[#0a66c2]">{r.sub}</span>}
                    </td>
                    <td>{r.payer || "-"}</td>
                    <td className="whitespace-nowrap font-bold tabular-nums text-[#0a66c2]">{money(r.amount)}</td>
                    <td className="whitespace-nowrap">{methodLabel(r.method)}</td>
                    <td>{r.reference || "-"}</td>
                    <td className="whitespace-nowrap text-slate-500">{r.by ?? "-"}</td>
                    <td className="whitespace-nowrap text-right">
                        {r.kind === "daily" && (isAdmin || r.mine) && (isAdmin && confirmDel === r.id ? (
                          <span className="flex items-center justify-end gap-1">
                            <button onClick={() => void remove(r.id)} disabled={busy} className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">{t("common.delete")}</button>
                            <button onClick={() => setConfirmDel(null)} aria-label={t("common.cancel")} className="rounded p-1 text-gray-400 hover:bg-gray-100"><X size={12} /></button>
                          </span>
                        ) : (
                          <span className="flex items-center justify-end gap-0.5">
                          <button onClick={() => edit(r.id)} disabled={busy} aria-label={`${t("common.edit")} ${r.what}`} title={t("common.edit")}
                            className="inline-flex items-center gap-1 rounded px-1 text-[11px] font-semibold text-[#0a66c2] hover:bg-blue-50 disabled:opacity-40">
                            <Pencil size={12} /> {t("common.edit")}
                          </button>
                          {isAdmin && <button onClick={() => setConfirmDel(r.id)} disabled={busy} aria-label={t("common.delete")} title={t("common.delete")}
                            className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>}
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
