"use client";

// Point of sale, beside every page of the business: pick items, take the payment, record the sale
// and print its receipt without leaving the page. On wide screens it stays
// open on the right; on smaller computers and tablets the top bar's button
// opens it. It lives in the dashboard layout, so a sale that was started
// stays there while moving from page to page. Phones sell from Sales.
// Recording and printing are the Sales page's own (lib/checkout.ts).

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CheckCircle2, Minus, Plus, Printer, ShoppingCart, X } from "lucide-react";
import AmountInput from "@/app/components/ui/AmountInput";
import ProductPicker, { type PickerProduct } from "@/app/components/ui/ProductPicker";
import Spinner from "@/app/components/ui/Spinner";
import { parseAttributes } from "@/lib/business-layout";
import { printSaleReceipt, recordCheckout, type PaymentMethod, type SaleRow } from "@/lib/checkout";
import { notify } from "@/lib/dialogs";
import { ebmApi, type EbmConfig, type EbmInvoice } from "@/lib/ebm-api";
import { useLanguage } from "@/lib/language-context";
import { loadRentals } from "@/lib/rentals-now";
import { useAuth } from "@/lib/auth-context";
import { POS_SOLD_EVENT, POS_TOGGLE_EVENT, usePos } from "@/lib/pos";
import { PosSkeleton } from "@/app/components/dashboard/FrameSkeleton";
import { useIsPhone } from "@/lib/use-phone";
import { useShop } from "@/lib/shop-context";
import { useShopSettings } from "@/lib/shop-settings-context";
import { loadCustomers, type Customer } from "@/lib/supplier-api";

const METHODS: PaymentMethod[] = ["cash", "mtn", "airtel", "bank", "card", "debt"];

interface Line { product: PickerProduct; quantity: number; unit_price: number }
interface Done { sales: SaleRow[]; customer: string; total: number; invoice: EbmInvoice | null }

const field = "w-full rounded-lg border border-border bg-white px-2 py-1.5 text-xs text-text placeholder:text-text-faint focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20";
const label = "mb-1 block text-[11px] font-semibold text-text-muted";

export default function PosDock() {
  const { user } = useAuth();
  const has = usePos();
  const phone = useIsPhone();
  // Another person signing in starts with an empty basket.
  if (!has || phone) return null;
  return has === "loading" ? <PosSkeleton /> : <PosPanel key={user?.id} />;
}

function PosPanel() {
  const pathname = usePathname();
  const { t, lang, layout } = useLanguage();
  const isCar = layout === "car";
  const { shop } = useShop();
  const { currency, print } = useShopSettings();

  const [open, setOpen] = useState(false); // smaller screens only
  const [lines, setLines] = useState<Line[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  // Cars: what the buyer pays today (null = all of it). Others: cash received.
  const [paid, setPaid] = useState<string | null>(null);
  const [debtorName, setDebtorName] = useState("");
  const [debtorPhone, setDebtorPhone] = useState("");
  const [rented, setRented] = useState<Record<string, string>>({});
  const [ebmCfg, setEbmCfg] = useState<EbmConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false); // a double click must never record twice
  const [done, setDone] = useState<Done | null>(null);
  const printed = useRef(false);
  // Shown above the button: a pop-up would cover it.
  const [problem, setProblem] = useState("");

  const loadLists = useCallback(() => {
    loadCustomers().then(setCustomers).catch(() => {});
    if (isCar) loadRentals().then((r) => setRented(Object.fromEntries(Object.entries(r.now).map(([id, x]) => [id, x.end_date]))));
  }, [isCar]);
  // Reloaded on every page change: a customer added in Customers is there at once.
  useEffect(() => { loadLists(); }, [loadLists, pathname]);
  useEffect(() => {
    const toggle = () => setOpen((o) => !o);
    window.addEventListener(POS_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(POS_TOGGLE_EVENT, toggle);
  }, []);
  useEffect(() => {
    ebmApi.config().then((r) => setEbmCfg(r.data)).catch(() => {});
    // One added in another tab shows up on coming back.
    window.addEventListener("focus", loadLists);
    return () => window.removeEventListener("focus", loadLists);
  }, [loadLists]);

  const total = lines.reduce((s, l) => s + l.quantity * l.unit_price, 0);
  const customer = customers.find((c) => c.id === customerId);
  const incomplete = isCar && !!customer && ![customer.name, customer.phone, customer.id_number, customer.address].every((x) => x?.trim());
  const carPaid = payment === "debt" ? 0 : paid === null ? total : Math.max(0, Number(paid) || 0);
  const left = isCar ? Math.max(0, total - carPaid) : 0;
  const change = !isCar && payment !== "debt" && Number(paid) > total ? Number(paid) - total : 0;

  function reset() {
    setProblem(""); setLines([]); setCustomerId(""); setPayment("cash"); setPaid(null); setDebtorName(""); setDebtorPhone("");
  }

  // Picking something already on the sale adds one more of it.
  function add(p: PickerProduct) {
    setProblem("");
    setDone(null);
    setLines((prev) => prev.some((l) => l.product.id === p.id)
      ? prev.map((l) => (l.product.id === p.id ? { ...l, product: p, quantity: Math.min(l.quantity + 1, Math.max(1, p.quantity)) } : l))
      : [...prev, { product: p, quantity: 1, unit_price: Number(p.selling_price) || 0 }]);
    // A booked car: its buyer, when saved as a customer, is filled in.
    const phone = isCar && !customerId ? (parseAttributes(p.attributes).buyer_phone || "").replace(/\D/g, "") : "";
    const match = phone ? customers.find((c) => (c.phone || "").replace(/\D/g, "") === phone) : undefined;
    if (match) setCustomerId(match.id);
  }
  const update = (id: string, patch: Partial<Line>) => setLines((prev) => prev.map((l) => (l.product.id === id ? { ...l, ...patch } : l)));
  const setQty = (l: Line, q: number) => update(l.product.id, { quantity: Math.min(Math.max(1, l.product.quantity), Math.max(1, Math.floor(q) || 1)) });

  function pickCustomer(id: string) {
    setProblem("");
    setCustomerId(id);
    const c = customers.find((x) => x.id === id);
    if (c) { setDebtorName(c.name); setDebtorPhone(c.phone || ""); }
  }

  async function record() {
    if (busyRef.current || lines.length === 0) return;
    const debtor = isCar ? { name: customer?.name ?? "", phone: customer?.phone ?? "" } : { name: debtorName, phone: debtorPhone };
    setProblem("");
    if (isCar && !customer) { setProblem(t("buyer.pick_required")); return; }
    if (incomplete) { setProblem(t("buyer.incomplete_sale")); return; }
    if (isCar && carPaid > total) { setProblem(t("sales.paid_over")); return; }
    if (payment === "debt" && !debtor.name.trim()) { setProblem(t("sales.need_debtor_name")); return; }

    busyRef.current = true;
    setBusy(true);
    try {
      // The panel stays open for hours: RRA EBM may have been turned on since.
      const ebm = await ebmApi.config().then((r) => r.data).catch(() => ebmCfg);
      setEbmCfg(ebm);
      if (ebm?.enabled) {
        const st = await ebmApi.status().then((r) => r.data).catch(() => ({ ok: false, reason: null }));
        if (!ebm.ready || !st.ok) { setProblem(`${t("ebm.cannot_sell")}\n${st.reason || ""}`); return; }
      }
      const { created, errors } = await recordCheckout({
        lines: lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity, unit_price: l.unit_price })),
        isCar, customerId, debtor, payment, carPaid,
        amountSent: !isCar && payment !== "debt" ? paid ?? "" : "", notes: "", ebm: !!ebm?.enabled,
      }, t);

      let invoice: EbmInvoice | null = null;
      if (created.length > 0 && ebm?.enabled) {
        // One RRA receipt for the whole basket.
        try {
          invoice = (await ebmApi.issue(created.map((s) => s.id))).data;
          if (invoice.status !== "signed") notify(`${t("ebm.not_signed")}\n${invoice.error || ""}`, "warning");
        } catch (e) {
          notify(`${t("ebm.not_signed")}\n${e instanceof Error ? e.message : ""}`, "warning");
        }
      }
      if (created.length > 0) {
        printed.current = false;
        setDone({ sales: created, customer: customer?.name ?? "", total: created.reduce((s, x) => s + Number(x.total_amount), 0), invoice });
        window.dispatchEvent(new Event(POS_SOLD_EVENT));
      }
      // What couldn't be recorded stays in the basket; nothing is sold twice.
      const sold = new Set(created.map((s) => s.product_id));
      const why = errors.join("\n");
      if (lines.every((l) => sold.has(l.product.id))) { reset(); if (why) notify(why); }
      else if (why) setProblem(`${t("sales.some_items_failed")}\n${why}`);
      if (sold.size > 0 && sold.size < lines.length) { setLines((prev) => prev.filter((l) => !sold.has(l.product.id))); setPaid(null); }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function printDone() {
    if (!done) return;
    let ebm: { invoice: EbmInvoice; copy: boolean } | null = null;
    if (ebmCfg?.enabled) {
      // A receipt prints only once RRA signed it; printing again makes a COPY.
      const invoice = done.invoice?.status === "signed" ? done.invoice
        : await ebmApi.bySale(done.sales[0].id).then((r) => r.data).catch(() => null);
      if (!invoice || invoice.status !== "signed") { notify(t("ebm.print_needs_signature"), "warning"); return; }
      ebm = { invoice, copy: printed.current };
      printed.current = true;
    }
    await printSaleReceipt({ sales: done.sales, customerName: done.customer, isCar, shop, shopName: shop?.name ?? "", currency, print, t, lang, ebm });
  }

  return (
    <aside aria-label={t("pos.title")}
      className={`hgv-pos hgv-no-print fixed bottom-0 right-0 top-[calc(52px+env(safe-area-inset-top))] z-30 w-[272px] flex-col border-l border-border bg-paper 2xl:flex 2xl:shadow-none ${open ? "flex shadow-2xl" : "hidden"}`}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <ShoppingCart size={14} className="text-ink" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-text">{t("pos.title")}</h2>
        {lines.length > 0 && !busy && (
          <button type="button" onClick={reset} className="text-[11px] font-semibold text-text-muted hover:text-accent-dark">{t("common.clear")}</button>
        )}
        <button type="button" onClick={() => setOpen(false)} aria-label={t("common.close")}
          className="rounded-lg p-1 text-text-muted hover:bg-paper-dim 2xl:hidden"><X size={15} /></button>
      </div>

      <div className={`border-b border-border px-3 py-2 ${busy ? "pointer-events-none opacity-60" : ""}`}>
        <ProductPicker onSelect={add} disableOutOfStock rentedUntil={isCar ? rented : undefined} placeholder={t("pos.search")} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {lines.length === 0 && (done ? (
          <div className="px-3 py-6 text-center" aria-live="polite">
            <CheckCircle2 size={30} className="mx-auto text-success" />
            <p className="mt-2 text-sm font-semibold text-text">{t("pos.recorded")}</p>
            <p className="hgv-figure mt-0.5 text-lg font-bold text-text">{done.total.toLocaleString()} <span className="text-xs font-normal text-text-muted">{currency}</span></p>
            {done.customer && <p className="truncate text-xs text-text-muted">{done.customer}</p>}
            <button type="button" onClick={printDone}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-semibold text-text hover:bg-paper-dim">
              <Printer size={13} /> {t("payroll.print_receipt")}
            </button>
          </div>
        ) : (
          <p className="px-6 py-10 text-center text-xs text-text-muted">{t("pos.empty")}</p>
        ))}

        {lines.map((l) => {
          const plate = isCar ? parseAttributes(l.product.attributes).plate_no : "";
          return (
            <div key={l.product.id} className="border-b border-border px-3 py-2">
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 truncate text-xs font-semibold text-text" title={l.product.name}>
                  {l.product.name}{plate ? <span className="font-normal text-text-muted"> · {plate}</span> : null}
                </p>
                <button type="button" disabled={busy} onClick={() => setLines((prev) => prev.filter((x) => x.product.id !== l.product.id))}
                  aria-label={`${t("common.delete")} ${l.product.name}`} className="shrink-0 text-text-faint hover:text-accent-dark"><X size={13} /></button>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                {!(isCar && l.product.quantity <= 1) && (
                  <div className="flex shrink-0 items-center rounded-lg border border-border bg-white">
                    <button type="button" disabled={busy || l.quantity <= 1} onClick={() => setQty(l, l.quantity - 1)} aria-label="-" className="px-1.5 py-1.5 text-text-muted disabled:opacity-30"><Minus size={11} /></button>
                    <AmountInput value={l.quantity} disabled={busy} aria-label={t("sales.col_qty")} onFocus={(e) => e.target.select()}
                      onChange={(e) => setQty(l, Number(e.target.value))} className="w-8 bg-transparent text-center text-xs text-text focus:outline-none" />
                    <button type="button" disabled={busy || l.quantity >= l.product.quantity} onClick={() => setQty(l, l.quantity + 1)} aria-label="+" className="px-1.5 py-1.5 text-text-muted disabled:opacity-30"><Plus size={11} /></button>
                  </div>
                )}
                <AmountInput value={l.unit_price} min="0" disabled={busy} aria-label={t("sales.unit_price")} onFocus={(e) => e.target.select()}
                  onChange={(e) => update(l.product.id, { unit_price: Math.max(0, Number(e.target.value) || 0) })} className={`${field} min-w-0 text-right`} />
              </div>
              {l.quantity > 1 && <p className="hgv-figure mt-1 text-right text-[11px] text-text-muted">= {(l.quantity * l.unit_price).toLocaleString()} {currency}</p>}
            </div>
          );
        })}

        {lines.length > 0 && (
          <fieldset disabled={busy} className="space-y-2.5 px-3 py-2.5">
            <div>
              <label className={label} htmlFor="pos-customer">{t(isCar ? "buyer.customer" : "sales.customer")}{isCar && <span className="text-accent-dark"> *</span>}</label>
              <select id="pos-customer" className={field} value={customerId} onChange={(e) => pickCustomer(e.target.value)}>
                <option value="" disabled={isCar}>{t(!isCar ? "sales.walkin_customer" : customers.length ? "buyer.pick_placeholder" : "buyer.none")}</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
              </select>
              {incomplete && <p className="mt-1 text-[11px] font-semibold text-accent-dark">{t("buyer.incomplete_sale")}</p>}
              {isCar && (!customer || incomplete) && (
                <Link href="/partners" target="_blank" className="mt-1 inline-block text-[11px] font-semibold text-ink hover:underline">{t(incomplete ? "nav.partners" : "buyer.add_link")}</Link>
              )}
            </div>

            <div role="group" aria-label={t("sales.payment_method")}>
              <span className={label}>{t("sales.payment_method")}</span>
              <div className="grid grid-cols-3 gap-1">
                {METHODS.map((m) => (
                  <button key={m} type="button" aria-pressed={payment === m} onClick={() => { setPayment(m); setPaid(null); }}
                    className={`truncate rounded-lg border px-1 py-1.5 text-[11px] font-semibold transition ${payment === m ? "border-ink bg-ink text-white" : "border-border bg-white text-text-muted hover:border-border-strong"}`}>
                    {t(`sales.pm_${m}`)}
                  </button>
                ))}
              </div>
            </div>

            {payment !== "debt" && (
              <div>
                <label className={label} htmlFor="pos-paid">{t(isCar ? "sales.paid_now" : "sales.amount_sent")}</label>
                <AmountInput id="pos-paid" className={`${field} text-right`} placeholder="0" onFocus={(e) => e.target.select()}
                  value={paid ?? (isCar ? String(total) : "")} onChange={(e) => setPaid(e.target.value)} />
                {isCar && carPaid > total && <p className="mt-1 text-[11px] font-semibold text-accent-dark">{t("sales.paid_over")}</p>}
              </div>
            )}
            {payment === "debt" && !isCar && (
              <div className="grid grid-cols-2 gap-1.5">
                <input className={field} value={debtorName} onChange={(e) => setDebtorName(e.target.value)} placeholder={`${t("sales.debtor_name")} *`} aria-label={t("sales.debtor_name")} />
                <input className={field} value={debtorPhone} onChange={(e) => setDebtorPhone(e.target.value)} placeholder={t("sales.phone_optional")} aria-label={t("sales.phone_optional")} />
              </div>
            )}
          </fieldset>
        )}
      </div>

      {lines.length > 0 && (
        <div className="border-t border-border px-3 py-2.5">
          {problem && <p role="alert" className="mb-2 max-h-28 overflow-y-auto whitespace-pre-line rounded-lg bg-accent-soft px-2.5 py-1.5 text-[11px] font-semibold text-accent-dark">{problem}</p>}
          {(left > 0 || change > 0) && (
            <div className="mb-1 flex justify-between text-xs font-semibold text-warning">
              <span>{t(left > 0 ? "sales.remaining" : "sales.change_label")}</span>
              <span className="hgv-figure">{(left || change).toLocaleString()} {currency}</span>
            </div>
          )}
          <div className="mb-2 flex items-baseline justify-between">
            <span className="text-xs font-semibold text-text-muted">{t("common.total")}</span>
            <span className="hgv-figure text-lg font-bold text-text">{total.toLocaleString()} <span className="text-xs font-normal text-text-muted">{currency}</span></span>
          </div>
          <button type="button" onClick={record} disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white transition hover:bg-ink-dark disabled:opacity-60">
            {busy && <Spinner size={14} />} {busy ? t("common.saving") : t("sales.add")}
          </button>
        </div>
      )}
    </aside>
  );
}
