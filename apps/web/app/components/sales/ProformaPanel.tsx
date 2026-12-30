"use client";

import { useAutoRefresh } from "@/lib/hooks";
import AmountInput from "@/app/components/ui/AmountInput";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { printHtml, printLandscape } from "@/lib/print-frame";
import { useShopSettings } from "@/lib/shop-settings-context";
import { useLanguage } from "@/lib/language-context";
import { useAuth } from "@/lib/auth-context";
import { settingsRequest } from "@/lib/settings-api";
import { getMyShop } from "@/lib/shop-api";
import { loadCustomers, partnerRequest, type Customer } from "@/lib/supplier-api";
import { formatPublicAddress, decodeShopHumanInfo } from "@/lib/product-meta";
import { prettyPhone, shopTin, bankText, type BankAccount } from "@/lib/company";
import Link from "next/link";
import { CAR_TYPES, carTypeLabel, parseAttributes, parseDeposits } from "@/lib/business-layout";
import { itemRequest } from "@/lib/product-api";
import ProductPicker, { type PickerProduct } from "@/app/components/ui/ProductPicker";
import CustomerPicker from "@/app/components/ui/CustomerPicker";
import DepositForm from "@/app/components/sales/DepositForm";
import { bookedSignHtml } from "@/lib/booked-print";
import { proformaPrintHtml, PROFORMA_TEMPLATES, PROFORMA_TEMPLATE_COLORS, savedProformaTemplate, saveProformaTemplate, type ProformaTemplate } from "@/lib/proforma-print";
import {
  listProformas, createProforma, updateProforma, approveProforma, sellProforma, deleteProforma, addDeposit, setDepositRefundable, removeDeposit, depositTotals,
  proformaStage, PROFORMA_APPROVER_ROLES,
  type Proforma, type ProformaLine, type ProformaPayload, type Deposit,
} from "@/lib/proforma-api";
import { depositTerms, refundWord } from "@/lib/deposit-terms";
import { matchesAmount } from "@/lib/amount-search";
import {
  Plus, Trash2, Printer, X, FileText, User, Car, Wallet, ScrollText, Save, CheckCircle2,
  ShoppingBag, Search, ChevronLeft, Lock, AlertCircle, Pencil, RefreshCw, BookmarkCheck,
} from "lucide-react";
import { askConfirm, notify } from "@/lib/dialogs";
import { usePageLoading } from "@/lib/page-load";

type Stage = "draft" | "approved" | "sold" | "expired";
type Line = ProformaLine & { key: string };
type Form = Omit<ProformaPayload, "lines"> & { lines: Line[] };
type Cust = Customer & { email?: string | null };
interface ShopInfo { name: string; phone?: string; address?: string; email?: string; logo_url?: string; tin?: string; }

const PAY_METHODS = ["cash", "mtn", "airtel", "bank", "card", "debt"] as const;
const ENERGY_TYPES = ["Full electric", "Hybrid", "Plug-in hybrid", "Petrol", "Diesel"];
const STAGE_STYLE: Record<Stage, string> = {
  draft:    "bg-slate-100 text-slate-600 border-slate-200",
  approved: "bg-blue-50 text-blue-700 border-blue-200",
  sold:     "bg-green-50 text-green-700 border-green-200",
  expired:  "bg-red-50 text-red-600 border-red-200",
};

function key() { return Math.random().toString(36).slice(2, 9); }
function toDateStr(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function addDays(from: string, n: number) { const d = new Date(from + "T00:00:00"); d.setDate(d.getDate() + n); return toDateStr(d); }
function today() { return toDateStr(new Date()); }
/** 2026.10.05 — the way car dealers print dates. */
function dotDate(s: string) { return (s || "").replaceAll("-", "."); }
function money(n: number) { return Math.round(n || 0).toLocaleString(); }
/** The server's own message out of "Sale API error: 409 {"detail": "..."}". */
function apiDetail(err: unknown, fallback: string): string {
  const m = /error: \d+ ([\s\S]*)$/.exec(err instanceof Error ? err.message : "");
  try { const d = m && JSON.parse(m[1])?.detail; if (typeof d === "string") return d; } catch { /* not JSON */ }
  return fallback;
}
/** Shown as expired once the validity date has passed, unless it's sold. */
function stageOf(p: Pick<Proforma, "status" | "valid_until">): Stage {
  const s = proformaStage(p.status);
  if (s !== "sold" && p.valid_until && p.valid_until < today()) return "expired";
  return s;
}

type Errors = Record<string, string>;

/** Field → i18n key of what's wrong with it. Lines are keyed `line.<key>.<field>`. */
function validate(f: Form, isCar: boolean, total: number, accounts: BankAccount[]): Errors {
  const e: Errors = {};
  const txt = (v: unknown) => String(v ?? "").trim();
  if (!txt(f.invoice_no)) e.invoice_no = "proforma.err_required";
  if (!f.date) e.date = "proforma.err_required";
  if (!f.valid_until) e.valid_until = "proforma.err_required";
  else if (f.date && f.valid_until < f.date) e.valid_until = "proforma.err_dates";

  if (isCar) {
    // The customer is one of the saved customers, complete in Customers.
    if (!f.customer_id) e.customer = "proforma.err_pick_customer";
    else if (!txt(f.customer_phone) || !txt(f.customer_id_no) || !txt(f.customer_address)) e.customer = "proforma.err_customer_incomplete";
  } else if (!f.customer_id) {
    if (txt(f.customer).length < 2) e.customer = "proforma.err_required";
    validateTypedCustomer(f, e);
  }

  const filled = f.lines.filter((l) => txt(l.product_name) || l.product_id);
  if (filled.length === 0) e.lines = isCar ? "proforma.need_vehicle" : "proforma.no_lines";
  for (const l of filled) {
    const k = `line.${l.key}.`;
    if (isCar && !l.product_id) e[k + "product_name"] = "proforma.err_pick_vehicle";
    else if (!txt(l.product_name)) e[k + "product_name"] = "proforma.err_required";
    if (!(Number(l.unit_price) > 0)) e[k + "unit_price"] = "proforma.err_price";
    if (!Number.isInteger(Number(l.qty)) || Number(l.qty) < 1) e[k + "qty"] = "proforma.err_qty";
  }
  // Where to pay: one or more of the company's accounts (Settings).
  if (accounts.length && !(f.bank_account_ids ?? []).length) e.bank_details = "bank.err_pick";
  if (isCar && !accounts.length) e.bank_details = "bank.err_required_pf";
  return e;
}

/** A walk-in customer typed on a shop's proforma (car companies pick one). */
function validateTypedCustomer(f: Form, e: Errors) {
  const txt = (v: unknown) => String(v ?? "").trim();
  const digits = (v: string) => v.replace(/\D/g, "");
  const phone = txt(f.customer_phone);
  // 07XXXXXXXX in Rwanda, or an international number (+250…).
  if (phone && (!/^\+?[\d\s-]+$/.test(phone) || digits(phone).length < 9 || digits(phone).length > 15
    || (phone.startsWith("0") && !/^07\d{8}$/.test(digits(phone))))) e.customer_phone = "proforma.err_phone";
  if (txt(f.customer_tin) && !/^\d{9}$/.test(txt(f.customer_tin).replace(/\s/g, ""))) e.customer_tin = "proforma.err_tin";
  if (txt(f.customer_email) && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(txt(f.customer_email))) e.customer_email = "proforma.err_email";
}

/** Read-only detail copied from Customers / Vehicles / Settings. */
function Info({ label, value }: { label: string; value?: string | number | null }) {
  const v = String(value ?? "").trim();
  return (
    <div className="min-w-0">
      <dt className="block text-xs font-medium text-gray-500 mb-1">{label}</dt>
      <dd className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-gray-800 truncate min-h-[38px]">{v || <span className="text-slate-400">—</span>}</dd>
    </div>
  );
}

/** "BYD Yuan Up - LL31233343": the car and its chassis number. */
function carLabel(p: PickerProduct): string {
  const ch = parseAttributes(p.attributes).chassis_no;
  return ch ? `${p.name} - ${ch}` : p.name;
}

function emptyLine(): Line { return { key: key(), product_name: "", qty: 1, unit_price: 0 }; }

function Badge({ s }: { s: Stage }) {
  const { t } = useLanguage();
  return <span className={`inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full border ${STAGE_STYLE[s]}`}>{t(`proforma.stage_${s}`)}</span>;
}

/** pending → sold (a draft made before shows its step first), with the
 *  current step highlighted. */
function Steps({ s }: { s: Stage }) {
  const { t } = useLanguage();
  const order: Stage[] = s === "draft" ? ["draft", "approved", "sold"] : ["approved", "sold"];
  const at = s === "expired" ? 0 : order.indexOf(s);
  return (
    <div className="flex items-center gap-1.5 text-[11px] font-semibold">
      {order.map((o, i) => (
        <span key={o} className="flex items-center gap-1.5">
          <span className={`px-2 py-0.5 rounded-full border ${i <= at ? STAGE_STYLE[o] : "border-slate-200 text-slate-400"}`}>{i + 1}. {t(`proforma.stage_${o}`)}</span>
          {i < order.length - 1 && <span className="text-slate-300">→</span>}
        </span>
      ))}
    </div>
  );
}

export default function ProformaPanel({ onSold, startNew = false }: {
  onSold?: () => void;
  /** Open a new proforma as soon as the bank accounts are known (/sales?proforma=new). */
  startNew?: boolean;
}) {
  const { t, layout } = useLanguage();
  const { user } = useAuth();
  const { print: printPrefs } = useShopSettings();
  const isCar = layout === "car";
  // Owner, admin or manager: may remove a deposit recorded by mistake.
  const canRemoveDeposit = PROFORMA_APPROVER_ROLES.has(user?.role ?? "");

  const [shop, setShop] = useState<ShopInfo>({ name: "" });
  const [shopLoaded, setShopLoaded] = useState(false);
  // The company's bank accounts (Settings → Bank accounts); a proforma picks from them.
  const [accounts, setAccounts] = useState<BankAccount[] | null>(null);
  // Declared before the form state below: its first value (blankForm) reads them.
  const bankList = accounts ?? [];
  const defaultAccount = bankList.find((a) => a.is_default) ?? bankList[0];
  const [currency, setCurrency] = useState("RWF");
  const [taxRate, setTaxRate] = useState(0);
  const [customers, setCustomers] = useState<Cust[]>([]);

  const [view, setView] = useState<"list" | "editor">("list");
  const [items, setItems] = useState<Proforma[]>([]);
  const [listLoading, setListLoading] = useState(true);
  usePageLoading(listLoading);
  const [stageFilter, setStageFilter] = useState<"all" | Stage>("all");
  const [search, setSearch] = useState("");

  const [current, setCurrent] = useState<Proforma | null>(null);
  const [form, setForm] = useState<Form>(() => blankForm());
  const [busy, setBusy] = useState(false);
  // Errors show once a save has been tried, then update as fields change.
  const [tried, setTried] = useState(false);
  const [selling, setSelling] = useState<Proforma | null>(null);
  // Deposits: one given with a new proforma, or the form for a saved one.
  const [newDeposit, setNewDeposit] = useState<Omit<Deposit, "id" | "by" | "at"> | null>(null);
  const [depositOpen, setDepositOpen] = useState(false);

  function blankForm(prev?: Proforma): Form {
    const date = today();
    return {
      invoice_no: `PRO-${Date.now().toString().slice(-6)}`,
      date,
      valid_until: addDays(date, isCar ? 5 : 30),
      salesperson: prev?.salesperson || user?.name || "",
      customer_id: null, customer: "", customer_phone: "", customer_address: "",
      customer_id_no: "", customer_tin: "", customer_email: "",
      customer_country: prev?.customer_country || "Rwanda", customer_company: "",
      notes: "",
      lines: [emptyLine()],
      subtotal: 0, tax_rate: 0, tax_amount: 0, grand_total: 0,
      currency,
      // A new proforma carries the business's usual payment terms over.
      payment_method: prev?.payment_method || (defaultAccount ? `${t("bank.transfer")} · ${defaultAccount.bank_name}` : ""),
      // Where to pay: the default account from Settings (others can be ticked).
      bank_account_ids: defaultAccount?.id ? [defaultAccount.id] : [],
      bank_details: defaultAccount ? bankText(defaultAccount, t) : "",
      deposit_amount: 0,
      terms: prev?.terms || t("proforma.default_terms"),
    };
  }

  useEffect(() => {
    Promise.allSettled([settingsRequest("/settings"), getMyShop(), loadCustomers()]).then(([sett, sh, cust]) => {
      if (sett.status === "fulfilled" && sett.value?.data) {
        setCurrency(sett.value.data.currency || "RWF");
        setTaxRate(Number(sett.value.data.tax_rate) || 0);
        const d = sett.value.data;
        setAccounts(Array.isArray(d.bank_accounts) ? d.bank_accounts : []);
      }
      if (sh.status === "fulfilled" && sh.value) {
        const s = sh.value;
        setShop({
          name: s.name || "", phone: prettyPhone(s.phone), address: s.address, logo_url: s.logo_url,
          email: s.email || decodeShopHumanInfo(s.description).email,
          tin: shopTin(s),
        });
        setShopLoaded(true);
      }
      if (cust.status === "fulfilled") setCustomers(cust.value as Cust[]);
    });
  }, []);
  // A customer added in Customers (opened in another tab) is in the list on
  // coming back, at the top.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") loadCustomers().then((c) => setCustomers(c as Cust[])).catch(() => {}); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  const loadList = useCallback(async () => {
    try { setItems((await listProformas({ limit: 200 })).items || []); }
    catch { /* non-fatal: the list stays as it was */ }
    finally { setListLoading(false); }
  }, []);
  useEffect(() => {
    listProformas({ limit: 200 })
      .then((r) => setItems(r.items || []))
      .catch(() => {})
      .finally(() => setListLoading(false));
  }, []);
  useAutoRefresh(() => void loadList(), 60_000, ["sale", "product"]);
  useAutoRefresh(() => { loadCustomers().then((c) => setCustomers(c as Cust[])).catch(() => {}); }, 10 * 60_000, ["supplier"]);

  // ── Editor ────────────────────────────────────────────────────────────────
  const subtotal = form.lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0);
  // Car prices are quoted with taxes included (terms, point 4).
  const rate = isCar ? 0 : taxRate;
  const taxAmount = Math.round(subtotal * rate / 100);
  const grandTotal = subtotal + taxAmount;
  const deposits: Deposit[] = current?.deposits ?? (newDeposit ? [newDeposit] : []);
  const { paid: depositPaid, balance } = depositTotals({ grand_total: grandTotal, deposits, deposit_amount: current?.deposit_amount });
  const stage: Stage = current ? stageOf(current) : "draft";
  const locked = current?.status === "sold";
  // A pending car proforma's cars are booked for its customer at its prices:
  // saving a change there moves the booking to the new customer, cars or prices.
  const booked = isCar && !!current && proformaStage(current.status) === "approved";
  const filled = form.lines.filter((l) => l.product_name.trim());

  const input = "border border-slate-200 text-gray-800 placeholder:text-gray-400 rounded-lg px-3 py-2 w-full text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 transition disabled:bg-slate-50 disabled:text-slate-600";
  const label = "block text-xs font-medium text-gray-500 mb-1";
  const errors = validate(form, isCar, grandTotal, bankList);
  const bad = (k: string) => (tried ? errors[k] : undefined);
  const cls = (k: string) => (bad(k) ? `${input} !border-red-400 focus:!ring-red-500/20` : input);
  const msg = (k: string) => (bad(k) ? <p className="text-[11px] text-red-600 mt-0.5">{t(errors[k])}</p> : null);

  function set<K extends keyof Form>(k: K, v: Form[K]) { setForm((f) => ({ ...f, [k]: v })); }
  function setLine(k: string, patch: Partial<Line>) {
    setForm((f) => ({ ...f, lines: f.lines.map((l) => l.key === k ? { ...l, ...patch } : l) }));
  }
  function removeLine(k: string) {
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((l) => l.key !== k) : [emptyLine()] }));
  }
  function addLine() { setForm((f) => ({ ...f, lines: [...f.lines, emptyLine()] })); }

  function pickProduct(k: string, p: PickerProduct) {
    if (form.lines.some((l) => l.key !== k && l.product_id === p.id)) { notify(t("proforma.err_same_car")); return; }
    const a = parseAttributes(p.attributes);
    setLine(k, {
      product_id: p.id, product_name: p.name, unit_price: Number(p.selling_price) || 0, qty: 1,
      ...(isCar ? {
        car_type: a.car_type ? carTypeLabel(t, a.car_type) : "",
        year: a.year ?? "", color: a.color ?? "",
        chassis_no: a.chassis_no ?? "", plate_no: a.plate_no ?? "",
        energy: a.battery_range ? "Full electric" : "", battery_range: a.battery_range ?? "",
        mileage: (a as Record<string, string>).mileage ?? "", condition: (a as Record<string, string>).condition ?? "",
      } : {}),
    });
  }

  function pickCustomer(id: string) {
    const c = customers.find((x) => x.id === id);
    if (!c) { set("customer_id", null); return; }
    setForm((f) => ({
      ...f, customer_id: c.id, customer: c.name, customer_phone: c.phone || "",
      customer_address: c.address || "", customer_id_no: c.id_number || "", customer_email: c.email || "",
      customer_tin: c.tin || "", customer_company: c.company || "", customer_country: c.country || "",
    }));
  }

  function toggleAccount(id: string) {
    setForm((f) => {
      const ids = (f.bank_account_ids ?? []).includes(id)
        ? (f.bank_account_ids ?? []).filter((x) => x !== id)
        : [...(f.bank_account_ids ?? []), id];
      // Printed in the order they're listed in Settings.
      const chosen = bankList.filter((a) => a.id && ids.includes(a.id));
      return { ...f, bank_account_ids: chosen.map((a) => a.id!), bank_details: chosen.map((a) => bankText(a, t)).join("\n") };
    });
  }

  function newProforma() {
    setNewDeposit(null);
    setDepositOpen(false);
    setCurrent(null);
    setTried(false);
    setForm(blankForm(items[0]));
    setView("editor");
  }

  function openProforma(p: Proforma) {
    setNewDeposit(null);
    setDepositOpen(false);
    setCurrent(p);
    setTried(false);
    setForm({
      invoice_no: p.invoice_no, date: p.date, valid_until: p.valid_until, salesperson: p.salesperson,
      customer_id: p.customer_id ?? null, customer: p.customer, customer_phone: p.customer_phone,
      customer_address: p.customer_address, customer_id_no: p.customer_id_no, customer_tin: p.customer_tin,
      customer_email: p.customer_email, customer_country: p.customer_country, customer_company: p.customer_company,
      notes: p.notes,
      lines: (p.lines.length ? p.lines : [{ product_name: "", qty: 1, unit_price: 0 }]).map((l) => ({ ...l, key: key() })),
      subtotal: p.subtotal, tax_rate: p.tax_rate, tax_amount: p.tax_amount, grand_total: p.grand_total,
      currency: p.currency, payment_method: p.payment_method, bank_details: p.bank_details,
      bank_account_ids: p.bank_account_ids ?? [],
      deposit_amount: p.deposit_amount, terms: p.terms,
    });
    setView("editor");
  }

  function payload(): ProformaPayload {
    return {
      ...form,
      currency,
      // `key` is only for React; undefined drops out of the JSON.
      lines: filled.map((l) => ({ ...l, key: undefined, qty: Number(l.qty) || 1, unit_price: Number(l.unit_price) || 0 })),
      subtotal, tax_rate: rate, tax_amount: taxAmount, grand_total: grandTotal,
      deposit_amount: depositPaid,
    };
  }

  async function save(): Promise<Proforma | null> {
    setTried(true);
    const first = Object.keys(errors)[0];
    if (first) {
      notify(t(first === "lines" ? errors.lines : "proforma.fix_errors"));
      // Jump to the first field that needs fixing.
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
      return null;
    }
    // A car proforma puts its cars on pending: the customer's first deposit comes with it.
    if (isCar && !current && !newDeposit) {
      notify(t("proforma.need_deposit"));
      setDepositOpen(true);
      return null;
    }
    setBusy(true);
    try {
      const saved = current
        ? await updateProforma(current.id, payload())
        : await createProforma({ ...payload(), ...(newDeposit ? { deposits: [newDeposit] } : {}) });
      if (saved) { setCurrent(saved); await loadList(); }
      return saved;
    } catch (e) { notify(apiDetail(e, t("proforma.save_failed"))); return null; }
    finally { setBusy(false); }
  }

  async function saveOnly() {
    const isNew = !current;
    const p = await save();
    if (!p) return;
    notify(t(isNew && proformaStage(p.status) === "approved" ? "proforma.approved_ok" : "proforma.saved_success"), "success");
  }

  /** A draft made before: put it on pending (a car one needs a deposit). */
  async function approve(p?: Proforma | null) {
    const target = p ?? (await save());
    if (!target) return;
    setBusy(true);
    try {
      const done = await approveProforma(target.id);
      if (!p || current?.id === done.id) setCurrent(done);
      await loadList();
      notify(t("proforma.approved_ok"), "success");
    } catch (e) { notify(apiDetail(e, t("common.error"))); }
    finally { setBusy(false); }
  }

  async function recordDeposit(d: Omit<Deposit, "id" | "by" | "at">) {
    if (!current) { setNewDeposit(d); setDepositOpen(false); return; }
    setBusy(true);
    try {
      const updated = await addDeposit(current.id, d);
      setCurrent(updated);
      setDepositOpen(false);
      await loadList();
      notify(t("deposit.saved"), "success");
    } catch (e) { notify(apiDetail(e, t("common.error"))); }
    finally { setBusy(false); }
  }

  /** Marks a deposit refundable or not, e.g. one recorded before this was asked. */
  async function markRefundable(d: Deposit, refundable: boolean) {
    if (!current || !d.id) { setNewDeposit((n) => (n ? { ...n, refundable } : n)); return; }
    setBusy(true);
    try {
      setCurrent(await setDepositRefundable(current.id, d.id, refundable));
      await loadList();
      notify(t("deposit.refund_saved"), "success");
    } catch (e) { notify(apiDetail(e, t("common.error"))); }
    finally { setBusy(false); }
  }

  async function dropDeposit(d: Deposit) {
    if (!current || !d.id) { setNewDeposit(null); return; }
    if (!(await askConfirm({ message: t("deposit.remove_q"), danger: true }))) return;
    setBusy(true);
    try {
      setCurrent(await removeDeposit(current.id, d.id));
      await loadList();
    } catch (e) { notify(apiDetail(e, t("common.error"))); }
    finally { setBusy(false); }
  }

  async function remove(p: Proforma) {
    if (!(await askConfirm({ message: t("sales.confirm_delete_proforma"), danger: true }))) return;
    try {
      await deleteProforma(p.id);
      if (current?.id === p.id) { setCurrent(null); setView("list"); }
      await loadList();
    } catch (e) { notify(apiDetail(e, t("common.delete_failed"))); }
  }

  async function printNow() {
    if (!locked) { const p = await save(); if (!p) return; printProforma(p); }
    else if (current) printProforma(current);
  }

  // ── Print (A4 sheets, laid out like a dealer's proforma) ───────────────────
  // The look it prints in: remembered on this device.
  // (The picker only shows in the editor, after load, so no server/client mismatch.)
  const [template, setTemplate] = useState<ProformaTemplate>(savedProformaTemplate);
  function pickTemplate(v: ProformaTemplate) { setTemplate(v); saveProformaTemplate(v); }
  /** Proformas saved before the battery range was kept: taken from the car. */
  async function withBatteryRange(p: Proforma): Promise<Proforma> {
    if (!isCar) return p;
    const lines = await Promise.all(p.lines.map(async (l) => {
      if (l.battery_range || !l.product_id) return l;
      try {
        const a = parseAttributes((await itemRequest(`/products/${l.product_id}`))?.data?.attributes);
        return a.battery_range ? { ...l, battery_range: a.battery_range } : l;
      } catch { return l; }   // printed without it
    }));
    return { ...p, lines };
  }
  async function printProforma(p: Proforma) {
    const html = proformaPrintHtml(await withBatteryRange(p), { ...shop, address: formatPublicAddress(shop.address) }, t, isCar, { autoPrint: true, qr: printPrefs.showQr, template });
    // Only the browser's print preview shows; no extra window.
    printHtml(html);
  }

  // ── The "BOOKED" sign put on the car (one landscape A4 sheet) ─────────────
  function printBooked(p: Proforma) {
    printLandscape((autoPrint) => bookedSignHtml(p, { ...shop, address: formatPublicAddress(shop.address) }, t, { autoPrint }));
  }
  // Shown only before the sale, so it saves first (like "Save and Print PDF").
  async function bookedNow() { const p = await save(); if (p) printBooked(p); }

  // ── List ──────────────────────────────────────────────────────────────────
  const counts = useMemo(() => {
    const c: Record<Stage, number> = { draft: 0, approved: 0, sold: 0, expired: 0 };
    items.forEach((p) => { c[stageOf(p)]++; });
    return c;
  }, [items]);
  const shown = items.filter((p) => {
    if (stageFilter !== "all" && stageOf(p) !== stageFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    // A number also finds the customer's deposits: each one, or what they've paid in all.
    if (matchesAmount(q, [depositTotals(p).paid, ...(p.deposits ?? []).map((d) => d.amount)])) return true;
    return [p.invoice_no, p.customer, p.customer_phone, ...(p.deposits ?? []).map((d) => d.reference),
      ...p.lines.flatMap((l) => [l.product_name, l.plate_no, l.chassis_no])]
      .some((x) => (x || "").toLowerCase().includes(q));
  });


  // The company's TIN and phone go on every proforma: ask for them if missing.
  const missingTin = shopLoaded && !shop.tin;
  const missingBank = isCar && accounts !== null && accounts.length === 0;
  // Asked to start a new one (/sales?proforma=new): once, when the bank
  // accounts are known, and only if a proforma can be made.
  const started = useRef(false);
  useEffect(() => {
    if (!startNew || started.current || accounts === null || missingBank) return;
    started.current = true;
    const id = setTimeout(newProforma, 0);
    return () => clearTimeout(id);
  }, [startNew, accounts, missingBank]); // eslint-disable-line react-hooks/exhaustive-deps
  const tinBanner = missingTin && (
    <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg px-3 py-2 mb-2">
      <AlertCircle size={13} className="shrink-0" />
      <span className="flex-1">{t("company.tin_missing_banner")}</span>
      <Link href="/settings" className="font-semibold underline whitespace-nowrap">{t("nav.settings")}</Link>
    </div>
  );

  const bankBanner = missingBank && (
    <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg px-3 py-2 mb-2">
      <AlertCircle size={13} className="shrink-0" />
      <span className="flex-1">{t("bank.missing_banner")}</span>
      <Link href="/settings" className="font-semibold underline whitespace-nowrap">{t("nav.settings")}</Link>
    </div>
  );

  if (view === "list") {
    return (
      <div>
        {bankBanner}
        {tinBanner}
        <div className="bg-white rounded-xl border border-slate-200 p-4 mb-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2"><FileText size={15} className="text-blue-600" /> {t("proforma.title")}</h2>
              <p className="text-xs text-slate-500 mt-0.5">{t("proforma.flow_hint")}</p>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => { setListLoading(true); loadList(); }} title={t("common.refresh")} className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-blue-600">
                <RefreshCw size={13} className={listLoading ? "animate-spin" : ""} />
              </button>
              <button onClick={newProforma} disabled={missingBank} title={missingBank ? t("bank.missing_banner") : undefined}
                className="flex items-center gap-1.5 text-white text-xs font-bold px-3 py-2 rounded-lg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed" style={{ background: "#0a66c2" }}>
                <Plus size={13} strokeWidth={3} /> {t("sales.new_proforma")}
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-3 flex-wrap">
            {(["all", ...(counts.draft ? ["draft" as const] : []), "approved", "sold", "expired"] as const).map((s) => (
              <button key={s} onClick={() => setStageFilter(s)}
                className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition ${stageFilter === s ? "bg-slate-900 text-white border-slate-900" : "border-slate-200 text-slate-600 hover:border-slate-400"}`}>
                {s === "all" ? t("sales.all") : t(`proforma.stage_${s}`)}
                <span className="ml-1 opacity-70">{s === "all" ? items.length : counts[s]}</span>
              </button>
            ))}
            <div className="hgv-search hgv-search--sm hgv-page-search ml-auto w-full sm:w-72">
              <Search size={15} className="hgv-search-icon" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("proforma.search_hint")} className="hgv-search-input text-sm" />
              {search && <button type="button" onClick={() => setSearch("")} className="hgv-search-clear"><X size={13} /></button>}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          {listLoading && items.length === 0 ? (
            <div className="divide-y divide-slate-100">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3.5">
                  <div className="flex-1 space-y-1.5"><div className="hgv-shimmer h-3 w-1/3 rounded" /><div className="hgv-shimmer h-2.5 w-1/4 rounded" /></div>
                  <div className="hgv-shimmer h-3 w-20 rounded" />
                </div>
              ))}
            </div>
          ) : shown.length === 0 ? (
            <div className="flex flex-col items-center py-14 text-center px-4">
              <FileText size={30} className="text-slate-200 mb-2" />
              <p className="text-sm font-medium text-slate-500">{search || stageFilter !== "all" ? t("proforma.no_match_search") : t("sales.no_proformas")}</p>
              {!search && stageFilter === "all" && (
                <button onClick={newProforma} disabled={missingBank} className="mt-3 flex items-center gap-1.5 text-white text-xs font-semibold px-3 py-1.5 rounded-lg disabled:opacity-40" style={{ background: "#0a66c2" }}>
                  <Plus size={12} /> {t("sales.create_proforma")}
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {shown.map((p) => {
                const s = stageOf(p);
                const what = p.lines.map((l) => [l.product_name, l.chassis_no].filter(Boolean).join(" - ")).join(", ");
                return (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 transition">
                    <button onClick={() => openProforma(p)} className="flex-1 min-w-0 text-left">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-semibold text-sm text-blue-700">{p.invoice_no}</span>
                        <Badge s={s} />
                        <span className="text-sm font-semibold text-slate-800 truncate">{p.customer || <i className="font-normal text-slate-400">{t("proforma.no_customer")}</i>}</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">{what || "—"}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {dotDate(p.date)} · {t("proforma.valid_until_short")} {dotDate(p.valid_until)}
                      </p>
                    </button>
                    <div className="text-right shrink-0">
                      <p className="font-bold text-slate-800 tabular-nums text-sm">{money(p.grand_total)} <span className="text-[11px] font-normal text-slate-400">{p.currency}</span></p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {s === "draft" && (
                        <button onClick={() => approve(p)} disabled={busy} className="text-[11px] font-bold px-2 py-1 rounded-lg border border-blue-200 text-blue-700 hover:bg-blue-50 disabled:opacity-40">
                          {t("proforma.approve")}
                        </button>
                      )}
                      {(s === "approved" || (s === "expired" && proformaStage(p.status) === "approved")) && (
                        <button onClick={() => setSelling(p)} className="text-[11px] font-bold px-2 py-1 rounded-lg text-white bg-green-600 hover:bg-green-700">
                          {t("proforma.sell")}
                        </button>
                      )}
                      <button onClick={() => printProforma(p)} title={t("common.print")} className="p-1.5 rounded-lg hover:bg-blue-50 text-slate-400 hover:text-blue-600"><Printer size={14} /></button>
                      {isCar && p.status !== "sold" && (
                        <button onClick={() => printBooked(p)} title={t("proforma.print_booked")} aria-label={t("proforma.print_booked")} className="p-1.5 rounded-lg hover:bg-blue-50 text-slate-400 hover:text-blue-600"><BookmarkCheck size={14} /></button>
                      )}
                      {p.status !== "sold" && (
                        <button onClick={() => remove(p)} title={t("common.delete")} className="p-1.5 rounded-lg hover:bg-red-50 text-slate-300 hover:text-red-500"><Trash2 size={14} /></button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {selling && (
          <SellDialog p={selling} customers={customers} isCar={isCar}
            onClose={() => setSelling(null)}
            onCustomers={setCustomers}
            onDone={async (done) => { setSelling(null); if (current?.id === done.id) setCurrent(done); await loadList(); onSold?.(); }} />
        )}
      </div>
    );
  }

  // ── Editor view ───────────────────────────────────────────────────────────
  return (
    <div>
      {bankBanner}
      {tinBanner}
      <div className="bg-white rounded-xl border border-slate-200 p-3 mb-2 flex items-center gap-3 flex-wrap">
        <button onClick={() => { setView("list"); setCurrent(null); }} className="flex items-center gap-1 text-xs font-semibold text-slate-600 border border-slate-200 hover:border-blue-300 hover:text-blue-600 px-2.5 py-1.5 rounded-lg">
          <ChevronLeft size={13} /> {t("proforma.all_proformas")}
        </button>
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <span className="font-mono text-blue-700">{form.invoice_no}</span> {current && <Badge s={stage} />}
          </p>
        </div>
        <div className="ml-auto"><Steps s={current ? stage : "draft"} /></div>
      </div>

      {locked && (
        <div className="flex items-center gap-2 bg-green-50 border border-green-200 text-green-800 text-xs rounded-lg px-3 py-2 mb-2">
          <Lock size={13} /> {t("proforma.sold_locked")}
        </div>
      )}
      {!locked && booked && (
        <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 text-blue-800 text-xs rounded-lg px-3 py-2 mb-2">
          <AlertCircle size={13} /> {t("proforma.edit_unapproves")}
        </div>
      )}

      <div className="grid lg:grid-cols-[1fr_300px] gap-3">
        <fieldset disabled={locked || busy} className="space-y-3 min-w-0">
          {/* Proforma details */}
          <section className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1f3a68] mb-3 flex items-center gap-2"><FileText size={14} /> {t("proforma.details")}</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div><label className={label}>{t("proforma.number_short")} *</label><input className={cls("invoice_no")} aria-invalid={!!bad("invoice_no")} value={form.invoice_no} onChange={(e) => set("invoice_no", e.target.value)} />{msg("invoice_no")}</div>
              <div><label className={label}>{t("proforma.date_issued")}</label><input type="date" className={cls("date")} aria-invalid={!!bad("date")} value={form.date} onChange={(e) => set("date", e.target.value)} />{msg("date")}</div>
              <div>
                <label className={label}>{t("proforma.valid_until")} *</label>
                <input type="date" className={cls("valid_until")} aria-invalid={!!bad("valid_until")} value={form.valid_until} onChange={(e) => set("valid_until", e.target.value)} />{msg("valid_until")}
                <div className="flex gap-1 mt-1">
                  {[5, 7, 14, 30].map((d) => (
                    <button key={d} type="button" onClick={() => set("valid_until", addDays(form.date || today(), d))}
                      className="text-[10px] font-semibold px-1.5 py-0.5 rounded border border-slate-200 text-slate-500 hover:text-blue-600 hover:border-blue-300">{d}{t("proforma.days_unit")}</button>
                  ))}
                </div>
              </div>
              <div><label className={label}>{t("proforma.salesperson")}</label><input className={input} value={form.salesperson} placeholder={shop.name} onChange={(e) => set("salesperson", e.target.value)} /></div>
            </div>
          </section>

          <div className="space-y-3 min-w-0">
          {/* Customer information */}
          <section className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1f3a68] mb-3 flex items-center gap-2"><User size={14} /> {t("proforma.customer_info")}</h3>
            <div className="mb-3">
              <div className="flex items-center justify-between gap-2">
                <label className={label}>{t("proforma.pick_customer")}{isCar && " *"}</label>
                <Link href="/partners" target="_blank" className="text-[11px] font-semibold text-blue-600 hover:underline mb-1">{t("proforma.edit_in_customers")}</Link>
              </div>
              {/* Newest customers first, as the API lists them; searchable. */}
              <CustomerPicker customers={customers} value={form.customer_id} onChange={pickCustomer} invalid={!!bad("customer")}
                placeholder={isCar ? t("proforma.choose_customer") : t("proforma.new_customer_typed")}
                clearLabel={isCar ? undefined : t("proforma.new_customer_typed")} />
              {msg("customer")}
            </div>
            {form.customer_id || isCar ? (
              // A saved customer's details: changed only in Customers.
              form.customer_id ? (
                <dl className="grid md:grid-cols-2 gap-3">
                  <Info label={t("proforma.full_name")} value={form.customer} />
                  <Info label={t("proforma.id_passport")} value={form.customer_id_no} />
                  <Info label="TIN" value={form.customer_tin} />
                  <Info label={t("proforma.phone")} value={form.customer_phone} />
                  <Info label={t("proforma.address")} value={form.customer_address} />
                  <Info label={t("proforma.email")} value={form.customer_email} />
                  <Info label={t("proforma.country")} value={form.customer_country} />
                  <Info label={t("proforma.company")} value={form.customer_company} />
                </dl>
              ) : null
            ) : (
              <div className="grid md:grid-cols-2 gap-3">
                <div><label className={label}>{t("proforma.full_name")} *</label><input className={cls("customer")} value={form.customer} onChange={(e) => set("customer", e.target.value)} placeholder={t("partners.name_placeholder")} /></div>
                <div><label className={label}>{t("proforma.id_passport")}</label><input className={input} value={form.customer_id_no} onChange={(e) => set("customer_id_no", e.target.value)} /></div>
                <div><label className={label}>TIN</label><input className={cls("customer_tin")} aria-invalid={!!bad("customer_tin")} value={form.customer_tin} onChange={(e) => set("customer_tin", e.target.value)} />{msg("customer_tin")}</div>
                <div><label className={label}>{t("proforma.phone")}</label><input className={cls("customer_phone")} aria-invalid={!!bad("customer_phone")} value={form.customer_phone} onChange={(e) => set("customer_phone", e.target.value)} placeholder="07XXXXXXXX" />{msg("customer_phone")}</div>
                <div><label className={label}>{t("proforma.address")}</label><input className={input} value={form.customer_address} onChange={(e) => set("customer_address", e.target.value)} placeholder={t("proforma.address_placeholder")} /></div>
                <div><label className={label}>{t("proforma.email")}</label><input type="email" className={cls("customer_email")} aria-invalid={!!bad("customer_email")} value={form.customer_email} onChange={(e) => set("customer_email", e.target.value)} />{msg("customer_email")}</div>
                <div><label className={label}>{t("proforma.country")}</label><input className={input} value={form.customer_country} onChange={(e) => set("customer_country", e.target.value)} /></div>
                <div><label className={label}>{t("proforma.company")}</label><input className={input} value={form.customer_company} onChange={(e) => set("customer_company", e.target.value)} /></div>
              </div>
            )}
          </section>

          {/* Vehicles / items */}
          <section className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#1f3a68] flex items-center gap-2">
                {isCar ? <Car size={14} /> : <ShoppingBag size={14} />} {t(isCar ? "proforma.vehicle_details" : "proforma.items_services")}
              </h3>
              <button type="button" onClick={addLine} className="flex items-center gap-1 text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 rounded-lg">
                <Plus size={12} /> {t(isCar ? "proforma.add_vehicle" : "proforma.add_line")}
              </button>
            </div>
            <div className="space-y-3">
              {form.lines.map((l, i) => (
                <div key={l.key} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs font-bold text-slate-500">{isCar ? `${t("proforma.vehicle")} ${i + 1}` : `#${i + 1}`}</span>
                    {isCar ? null : l.product_id
                      ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-green-50 text-green-700 border border-green-200">{t("proforma.from_stock")}</span>
                      : <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">{t("proforma.typed_in")}</span>}
                    {!locked && (
                      <div className="flex-1 max-w-sm">
                        <ProductPicker
                          onSelect={(p) => pickProduct(l.key, p)}
                          selected={l.product_id ? { id: l.product_id, name: l.product_name, quantity: 1, selling_price: l.unit_price, cost_price: 0, attributes: JSON.stringify({ chassis_no: l.chassis_no }) } : null}
                          // Cars in stock that nobody has booked, as "BYD Yuan Up - LL31233343".
                          status={isCar ? "available" : undefined}
                          label={isCar ? carLabel : undefined}
                          placeholder={t(isCar ? "proforma.pick_vehicle" : "proforma.pick_from_inventory")}
                          className="text-xs"
                        />
                      </div>
                    )}
                    <button type="button" onClick={() => removeLine(l.key)} className="ml-auto p-1 rounded hover:bg-red-50 text-slate-300 hover:text-red-500"><X size={14} /></button>
                  </div>
                  {isCar ? (
                    l.product_id ? (
                      // The car's details: changed only in Vehicles.
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        <div className="col-span-2"><Info label={t("proforma.brand")} value={l.product_name} /></div>
                        <Info label={t("proforma.genre")} value={l.car_type} />
                        <Info label={t("vehicle.year")} value={l.year} />
                        <Info label={t("proforma.colour")} value={l.color} />
                        <Info label={t("proforma.energy")} value={l.energy} />
                        {l.battery_range && <Info label={t("vehicle.battery_range")} value={l.battery_range} />}
                        <Info label={t("proforma.mileage")} value={l.mileage} />
                        <Info label={t("proforma.condition")} value={l.condition ? t(`proforma.condition_${l.condition}`) : ""} />
                        <div className="col-span-2"><Info label={t("vehicle.chassis_no")} value={l.chassis_no} /></div>
                        <div className="col-span-2"><Info label={t("vehicle.plate_no")} value={l.plate_no} /></div>
                        <div className="col-span-2">
                          <label className={label}>{t("proforma.offer_price")} ({currency}) *</label>
                          <AmountInput min={0} className={cls(`line.${l.key}.unit_price`)} aria-invalid={!!bad(`line.${l.key}.unit_price`)} value={l.unit_price} onChange={(e) => setLine(l.key, { unit_price: Math.max(0, Number(e.target.value) || 0), qty: 1 })} />
                          {msg(`line.${l.key}.unit_price`)}
                        </div>
                        <div className="col-span-2 flex items-end justify-end">
                          <p className="text-sm text-slate-500">{t("proforma.total_price")}: <b className="text-slate-900 tabular-nums">{money(Number(l.unit_price) || 0)} {currency}</b></p>
                        </div>
                      </div>
                    ) : (
                      <p className={`text-xs rounded-lg px-3 py-2 ${bad(`line.${l.key}.product_name`) ? "bg-red-50 text-red-700 border border-red-200" : "bg-slate-50 text-slate-500"}`}>
                        {t("proforma.pick_vehicle_hint")}
                      </p>
                    )
                  ) : (
                  <div className="grid gap-2 grid-cols-[1fr_80px_120px]">
                    <div>
                      <label className={label}>{t("proforma.description_col")}</label>
                      <input className={cls(`line.${l.key}.product_name`)} aria-invalid={!!bad(`line.${l.key}.product_name`)} value={l.product_name} onChange={(e) => setLine(l.key, { product_name: e.target.value, product_id: null })} placeholder={t("proforma.product_placeholder")} />{msg(`line.${l.key}.product_name`)}
                    </div>
                    <div><label className={label}>{t("proforma.quantity")}</label><AmountInput min={1} className={cls(`line.${l.key}.qty`)} aria-invalid={!!bad(`line.${l.key}.qty`)} value={l.qty} onChange={(e) => setLine(l.key, { qty: Math.max(1, Number(e.target.value) || 1) })} />{msg(`line.${l.key}.qty`)}</div>
                    <div><label className={label}>{t("proforma.col_price")} ({currency}) *</label><AmountInput min={0} className={cls(`line.${l.key}.unit_price`)} aria-invalid={!!bad(`line.${l.key}.unit_price`)} value={l.unit_price} onChange={(e) => setLine(l.key, { unit_price: Math.max(0, Number(e.target.value) || 0) })} />{msg(`line.${l.key}.unit_price`)}</div>
                  </div>
                  )}
                </div>
              ))}
            </div>
            <datalist id="pf-genres">{CAR_TYPES.map((c) => <option key={c} value={carTypeLabel(t, c)} />)}</datalist>
            <datalist id="pf-energy">{ENERGY_TYPES.map((c) => <option key={c} value={c} />)}</datalist>
          </section>
          </div>

          {/* Payment & finance terms */}
          <section className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1f3a68] mb-3 flex items-center gap-2"><Wallet size={14} /> {t("proforma.payment_terms")}</h3>
            <div className="grid md:grid-cols-2 gap-3">
              <div><label className={label}>{t("proforma.payment_method")}</label><input className={input} value={form.payment_method} onChange={(e) => set("payment_method", e.target.value)} placeholder={t("proforma.payment_method_ph")} /></div>
              <div><label className={label}>{t("proforma.currency")}</label><input className={input} value={currency} disabled /></div>
              {/* Deposits / booking payments: count as paid when the car is sold */}
              <div className="md:col-span-2 rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t("deposit.title")}</p>
                  {current?.status !== "sold" && !depositOpen && balance > 0 && (current || !newDeposit) && (
                    <button type="button" onClick={() => setDepositOpen(true)} className="text-xs font-semibold text-blue-600 hover:underline">
                      + {t(current ? "deposit.record" : "deposit.customer_paid")}
                    </button>
                  )}
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: `${grandTotal ? Math.min(100, (depositPaid / grandTotal) * 100) : 0}%` }} />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                  <div><span className="text-slate-500">{t("deposit.paid_so_far")}: </span><b className="tabular-nums">{money(depositPaid)} {currency}</b></div>
                  <div className="text-right"><span className="text-slate-500">{t("proforma.balance_due")}: </span><b className="tabular-nums">{money(balance)} {currency}</b></div>
                </div>
                {deposits.length > 0 && (
                  <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
                    {deposits.map((d, i) => (
                      <li key={d.id ?? i} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                        <span className="font-semibold tabular-nums">{money(d.amount)}</span>
                        <span className="text-slate-600">· {t(`sales.pm_${d.method}`)} · {dotDate(d.date)}{d.reference ? ` · ${d.reference}` : ""}</span>
                        {d.by && <span className="text-xs text-slate-400">· {d.by}</span>}
                        {locked || (current && !d.id) ? (
                          refundWord(d, t) && <span className="text-xs font-semibold text-slate-600">· {refundWord(d, t)}</span>
                        ) : (
                          <select aria-label={t("deposit.refund_q")} value={d.refundable === undefined ? "" : d.refundable ? "yes" : "no"}
                            onChange={(e) => markRefundable(d, e.target.value === "yes")}
                            className={`rounded-lg border bg-white px-2 py-1 text-xs font-semibold ${d.refundable === undefined ? "border-amber-400 text-amber-700" : "border-slate-200 text-slate-700"}`}>
                            {d.refundable === undefined && <option value="" disabled>{t("deposit.refund_q")}</option>}
                            <option value="yes">{t("deposit.refundable")}</option>
                            <option value="no">{t("deposit.non_refundable")}</option>
                          </select>
                        )}
                        {current?.status !== "sold" && (!current || canRemoveDeposit) && (
                          <button type="button" onClick={() => dropDeposit(d)} title={t("deposit.remove")} aria-label={t("deposit.remove")}
                            className="ml-auto p-1 rounded text-slate-300 hover:text-red-500 hover:bg-red-50"><X size={13} /></button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {depositOpen && (
                  <div className="mt-2">
                    <DepositForm balance={balance} currency={currency} busy={busy} onSubmit={recordDeposit} onCancel={() => setDepositOpen(false)} />
                  </div>
                )}
              </div>
              <div className="md:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <label className={label}>{t("proforma.bank_details")}{isCar && " *"}</label>
                  <Link href="/settings" target="_blank" className="text-[11px] font-semibold text-blue-600 hover:underline mb-1">{t("bank.manage_in_settings")}</Link>
                </div>
                {bankList.length ? (
                  // The company's accounts: ticked here, changed only in Settings.
                  <div className={`space-y-1.5 ${bad("bank_details") ? "rounded-lg ring-2 ring-red-200 p-1" : ""}`}>
                    {bankList.map((a) => (
                      <label key={a.id} className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm cursor-pointer has-[:checked]:border-blue-300 has-[:checked]:bg-blue-50/60">
                        <input type="checkbox" checked={(form.bank_account_ids ?? []).includes(a.id!)} onChange={() => toggleAccount(a.id!)} />
                        <span className="font-semibold text-slate-800">{a.bank_name}</span>
                        <span className="tabular-nums text-slate-600">{a.bank_account}</span>
                        <span className="text-slate-500 truncate">· {a.bank_holder}</span>
                        {a.is_default && <span className="ml-auto text-[10px] font-semibold text-blue-700">{t("bank.default")}</span>}
                      </label>
                    ))}
                  </div>
                ) : isCar ? null : (
                  <textarea rows={2} className={input + " resize-y"} value={form.bank_details} onChange={(e) => set("bank_details", e.target.value)} placeholder={t("proforma.bank_details_ph")} />
                )}
                {msg("bank_details")}
              </div>
            </div>
          </section>

          {/* Terms & notes */}
          <section className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#1f3a68] mb-3 flex items-center gap-2"><ScrollText size={14} /> {t("proforma.terms")}</h3>
            <textarea rows={8} className={input + " resize-y text-xs leading-relaxed"} value={form.terms} onChange={(e) => set("terms", e.target.value)} />
            {depositTerms(form.terms, deposits) !== form.terms && <p className="mt-1 text-xs text-slate-500">{t("deposit.terms_note")}</p>}
            <label className={label + " mt-3"}>{t("proforma.notes")}</label>
            <textarea rows={2} className={input + " resize-y"} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </section>
        </fieldset>

        {/* Summary + actions */}
        <aside className="space-y-3">
          <div className="bg-white rounded-xl border border-slate-200 p-4 lg:sticky lg:top-3">
            <h3 className="text-xs font-semibold uppercase text-slate-400 tracking-wide mb-3">{t("proforma.invoice_summary")}</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between gap-2"><span className="text-slate-500">{t("proforma.full_name")}</span><span className="font-medium text-slate-800 truncate">{form.customer || "—"}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">{t(isCar ? "proforma.vehicles" : "proforma.line_items_label")}</span><span className="font-medium">{filled.length}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">{t("proforma.subtotal")}</span><span className="tabular-nums">{money(subtotal)}</span></div>
              {rate > 0 && <div className="flex justify-between"><span className="text-slate-500">{t("proforma.tax")} ({rate}%)</span><span className="tabular-nums">{money(taxAmount)}</span></div>}
              <div className="flex justify-between"><span className="text-slate-500">{t("deposit.paid_so_far")}</span><span className="tabular-nums">{money(depositPaid)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">{t("proforma.balance_due")}</span><span className="tabular-nums font-semibold">{money(balance)}</span></div>
              <div className="rounded-lg px-3 py-2.5 flex justify-between items-center text-white" style={{ background: "#1f3a68" }}>
                <span className="text-xs font-semibold uppercase">{t("proforma.grand_total")}</span>
                <span className="font-bold tabular-nums">{money(grandTotal)} {currency}</span>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {!locked && (
                <button onClick={saveOnly} disabled={busy} className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border-2 border-blue-600 text-blue-700 font-semibold hover:bg-blue-50 disabled:opacity-40 text-sm">
                  <Save size={15} /> {busy ? t("proforma.saving") : t(current ? "proforma.update_proforma" : "proforma.save_draft")}
                </button>
              )}
              {current && !locked && proformaStage(current.status) === "draft" && (
                <button onClick={() => approve()} disabled={busy} className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-40 text-sm">
                  <CheckCircle2 size={15} /> {t("proforma.approve")}
                </button>
              )}
              {current && proformaStage(current.status) === "approved" && (
                <button onClick={() => setSelling(current)} disabled={busy} className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-green-600 text-white font-semibold hover:bg-green-700 disabled:opacity-40 text-sm">
                  <ShoppingBag size={15} /> {t("proforma.sell")}
                </button>
              )}
              <div className="rounded-xl border border-slate-200 p-2.5">
                <p className="text-[11px] font-semibold text-slate-500 mb-1.5">{t("proforma.template")}</p>
                <div className="grid grid-cols-5 gap-1.5">
                  {PROFORMA_TEMPLATES.map((k) => (
                    <button key={k} type="button" onClick={() => pickTemplate(k)} title={t(`proforma.template_${k}`)} aria-pressed={template === k}
                      className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-1.5 text-[10px] font-semibold transition ${template === k ? "border-blue-600 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600 hover:border-slate-400"}`}>
                      <span className="w-full h-3 rounded" style={{ background: PROFORMA_TEMPLATE_COLORS[k] }} />
                      <span className="truncate w-full text-center">{t(`proforma.template_${k}`)}</span>
                    </button>
                  ))}
                </div>
              </div>
              <button onClick={printNow} disabled={busy} className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 text-sm">
                <Printer size={15} /> {t(locked ? "common.print" : "proforma.save_print_pdf")}
              </button>
              {isCar && current?.status !== "sold" && (
                <button onClick={bookedNow} disabled={busy} className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 text-sm">
                  <BookmarkCheck size={15} /> {t("proforma.print_booked")}
                </button>
              )}
              {current && !locked && (
                <button onClick={() => remove(current)} className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-red-600 hover:bg-red-50 text-xs font-semibold">
                  <Trash2 size={13} /> {t("common.delete")}
                </button>
              )}
              {locked && onSold && (
                <button onClick={onSold} className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-blue-700 hover:bg-blue-50 text-xs font-semibold">
                  <Pencil size={13} /> {t("proforma.see_in_sales")}
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>

      {selling && (
        <SellDialog p={selling} customers={customers} isCar={isCar}
          onClose={() => setSelling(null)}
          onCustomers={setCustomers}
          onDone={async (done) => { setSelling(null); setCurrent(done); openProforma(done); await loadList(); onSold?.(); }} />
      )}
    </div>
  );
}

// ── Record the sale ─────────────────────────────────────────────────────────
function SellDialog({ p, customers, isCar, onClose, onDone, onCustomers }: {
  p: Proforma; customers: Cust[]; isCar: boolean;
  onClose: () => void; onDone: (p: Proforma) => void; onCustomers: (c: Cust[]) => void;
}) {
  const { t } = useLanguage();
  const linked = customers.find((c) => c.id === p.customer_id);
  const [customerId, setCustomerId] = useState(linked?.id ?? "");
  const [method, setMethod] = useState<string>("bank");
  const [carPaid, setCarPaid] = useState<number | null>(null);
  // A car company's deposits are on its cars (the proforma's, plus any paid
  // on the Vehicles page): the server counts those at the sale.
  const dep = carPaid === null ? depositTotals(p) : { paid: carPaid, balance: Math.max(0, p.grand_total - carPaid) };
  // Paid now, on top of the deposits: the balance by default.
  const [paid, setPaid] = useState(String(Math.round(dep.balance)));
  useEffect(() => {
    if (!isCar) return;
    let alive = true;
    Promise.all(p.lines.filter((l) => l.product_id).map((l) => itemRequest(`/products/${l.product_id}`).catch(() => null)))
      .then((rows) => {
        let sum = 0, found = false;
        for (const r of rows) {
          const a = parseAttributes(r?.data?.attributes);
          if (a.sale_status === "pending" && a.buyer_customer_id === p.customer_id) {
            found = true;
            sum += parseDeposits(a).reduce((s, d) => s + d.amount, 0);
          }
        }
        if (alive && found) { setCarPaid(sum); setPaid(String(Math.round(Math.max(0, p.grand_total - sum)))); }
      });
    return () => { alive = false; };
  }, [isCar, p]);
  const [busy, setBusy] = useState(false);
  const typed = p.lines.filter((l) => !l.product_id);
  const expired = p.valid_until && p.valid_until < today();
  const owed = Math.max(0, dep.balance - (Number(paid) || 0));

  // The buyer's details a car sale needs (as in Sales → the buyer).
  const missing = isCar
    ? ([["proforma.phone", p.customer_phone], ["proforma.id_passport", p.customer_id_no], ["proforma.address", p.customer_address]] as const)
        .filter(([, v]) => !v.trim()).map(([k]) => t(k))
    : [];

  async function confirm() {
    if (typed.length) return;
    setBusy(true);
    try {
      let cid = customerId;
      // Not a saved customer yet: save them from the proforma's details.
      if (!cid && isCar) {
        if (missing.length) { notify(`${t("proforma.customer_missing")} ${missing.join(", ")}`); return; }
        const res = await partnerRequest("/suppliers", {
          method: "POST",
          body: JSON.stringify({
            name: p.customer.trim(), phone: p.customer_phone.trim() || null, email: p.customer_email.trim() || null,
            address: p.customer_address.trim() || null, ...(isCar ? { id_number: p.customer_id_no.trim() || null } : {}),
          }),
        });
        cid = res?.data?.id ?? "";
        if (cid) onCustomers([res.data, ...customers]);
      }
      const done = await sellProforma(p.id, {
        payment_method: method,
        amount_paid: method === "debt" && paid === "" ? 0 : Number(paid) || 0,
        ...(cid ? { customer_id: cid } : {}),
      });
      notify(t("proforma.sold_ok"), "success");
      onDone(done);
    } catch (e) { notify(apiDetail(e, t("common.error"))); }
    finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-slate-900">{t("proforma.sell_title")}</h3>
            <p className="text-xs text-slate-500">{p.invoice_no} · {p.customer}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400"><X size={16} /></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-sm space-y-1">
            {p.lines.map((l, i) => (
              <div key={i} className="flex justify-between gap-2">
                <span className="truncate">{l.product_name}{l.plate_no ? ` · ${l.plate_no}` : ""}{l.qty > 1 ? ` ×${l.qty}` : ""}</span>
                <span className="tabular-nums font-medium">{money(l.unit_price * l.qty)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-200 pt-1 mt-1 font-bold"><span>{t("proforma.grand_total")}</span><span className="tabular-nums">{money(p.grand_total)} {p.currency}</span></div>
          </div>

          {typed.length > 0 && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5">
              {t("proforma.typed_cant_sell")} {typed.map((l) => l.product_name).join(", ")}
            </p>
          )}
          {expired && <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">{t("proforma.sell_expired_warn")}</p>}

          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">{t("proforma.buyer")}</label>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2 w-full text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20">
              <option value="">{isCar ? t("proforma.save_as_customer").replace("{name}", p.customer || "—") : t("proforma.no_saved_customer")}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>
              ))}
            </select>
            {!customerId && missing.length > 0 && (
              <p className="text-[11px] text-amber-700 mt-1">{t("proforma.customer_missing")} {missing.join(", ")}</p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">{t("sales.payment_method")}</label>
            <div className="grid grid-cols-3 gap-1.5">
              {PAY_METHODS.map((m) => (
                <button key={m} type="button" onClick={() => { setMethod(m); if (m === "debt") setPaid("0"); }}
                  className={`text-xs font-semibold py-2 rounded-lg border transition ${method === m ? "bg-slate-900 text-white border-slate-900" : "border-slate-200 text-slate-600 hover:border-slate-400"}`}>
                  {t(`sales.pm_${m}`)}
                </button>
              ))}
            </div>
          </div>

          <div>
            {dep.paid > 0 && (
              <div className="mb-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm flex justify-between">
                <span className="text-emerald-800">{t("deposit.paid_before")}</span>
                <b className="tabular-nums text-emerald-900">{money(dep.paid)} {p.currency}</b>
              </div>
            )}
            <label className="block text-xs font-medium text-gray-500 mb-1">{t(dep.paid > 0 ? "deposit.paid_now_extra" : "proforma.paid_now")} ({p.currency})</label>
            <AmountInput min={0} value={paid} onChange={(e) => setPaid(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2 w-full text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20" />
            {owed > 0 && <p className="text-[11px] text-amber-700 mt-1">{t("proforma.rest_as_debt").replace("{amount}", `${money(owed)} ${p.currency}`)}</p>}
          </div>
        </div>
        <div className="px-5 py-4 border-t border-slate-100 flex gap-2">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold">{t("common.cancel")}</button>
          <button onClick={confirm} disabled={busy || typed.length > 0}
            className="flex-1 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-bold disabled:opacity-40">
            {busy ? t("proforma.saving") : t("proforma.confirm_sale")}
          </button>
        </div>
      </div>
    </div>
  );
}
