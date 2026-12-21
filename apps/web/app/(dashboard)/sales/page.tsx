"use client";

import AmountInput from "@/app/components/ui/AmountInput";
import { stampPdf } from "@/lib/printed-doc";
import { useEffect, useMemo, useRef, useState } from "react";
import { isZero } from "@/lib/format";
import { printHtml } from "@/lib/print-frame";
import { receiptHtml, type ReceiptData } from "@/lib/receipt-print";
import { ebmApi, ebmLinesOf, ebmReceiptOf, type EbmCodes, type EbmConfig, type EbmInvoice, type EbmSaleStatus } from "@/lib/ebm-api";
import { shopTin } from "@/lib/company";
import { receiptPaper } from "@/lib/print-settings";
import { useSearchParams } from "next/navigation";
import PhoneOr from "@/app/components/mobile/PhoneOr";
import MobileSales from "@/app/components/mobile/MobileSales";
import MobileDebts from "@/app/components/mobile/MobileDebts";
import Link from "next/link";
import { itemRequest } from "@/lib/product-api";
import { loadCustomers, partnerRequest } from "@/lib/supplier-api";
import { saleRequest } from "@/lib/sale-api";
import { printSaleReceipt, receiptMoney as checkoutMoney, recordCheckout, type PaymentMethod, type SaleRow } from "@/lib/checkout";
import { settingsRequest } from "@/lib/settings-api";
import RentalPanel from "@/app/components/sales/RentalPanel";
import { loadRentals } from "@/lib/rentals-now";
import ProformaPanel from "@/app/components/sales/ProformaPanel";
import EbmReportsPanel from "@/app/components/ebm/EbmReportsPanel";
import EbmStatusBar from "@/app/components/ebm/EbmStatusBar";
import { useAutoRefresh, useDebounce } from "@/lib/hooks";
import { useLanguage } from "@/lib/language-context";
import { useShopSettings } from "@/lib/shop-settings-context";
import { useShop } from "@/lib/shop-context";
import { formatPublicAddress } from "@/lib/product-meta";
import LiveDot from "@/app/components/ui/LiveDot";
import Pagination from "@/app/components/ui/Pagination";
import ProductPicker, { type PickerProduct } from "@/app/components/ui/ProductPicker";
import { depositSummary, parseAttributes, parseDeposits } from "@/lib/business-layout";
import ChangeBuyerForm from "@/app/components/items/ChangeBuyerForm";
import { DepositForm } from "@/app/components/items/VehicleGrid";
import { printVehiclePartialInvoice, printVehicleProforma } from "@/lib/vehicle-proforma";
import { useAuth } from "@/lib/auth-context";
import RefundDialog from "@/app/components/sales/RefundDialog";
import { leftToRefund, refundBadge, refundWhy, REFUND_ROLES } from "@/lib/refund";
import { useCanSeeFinancials, useShowsProfit } from "@/lib/permissions";
import DeepLink from "@/app/components/DeepLink";
import DateRangeFilter from "@/app/components/ui/DateRangeFilter";
import { companySheet, getPrintShop, imageForPdf, pdfCompanyHeader, periodText } from "@/lib/print-shop";
import { pdfDate, pdfInLanguage, pt } from "@/lib/pdf-i18n";
import {
  ShoppingBag, Filter, Plus, Trash2, Pencil, X, ReceiptText, Printer, Wallet, AlertCircle, CheckCircle2, ChevronDown, Download, Upload, FileSpreadsheet, FileText, RefreshCw, Search, Info,
  Landmark, Undo2,
  Lock, CarFront, UserPen } from "lucide-react";
import { SalesSkeleton } from "@/app/components/dashboard/PageSkeletons";
import { useKnownLayout } from "@/lib/layout-hint";
import { askConfirm, notify } from "@/lib/dialogs";
import { pageZoom } from "@/lib/page-zoom";
import Spinner from "@/app/components/ui/Spinner";
import { usePageLoading } from "@/lib/page-load";

type Sale = SaleRow;
interface Product { id: string; name: string; selling_price: number; cost_price: number; quantity: number; attributes?: string | null; }
interface Partner { id: string; name: string; phone?: string | null; address?: string | null; id_number?: string | null; }
/** A car booked by a buyer (deposits paid, not sold yet), as a row of the table. */
interface BookedCar { id: string; name: string; selling_price: number; attributes?: string | null; }
interface LineItem { id: string; product_id: string; quantity: number; unit_price: number; }
interface Debt {
  id: string; debtor_name: string; phone?: string;
  amount_owed: number; amount_paid: number; balance: number;
  notes?: string; is_paid: boolean; sale_id?: string; created_at?: string;
}



const PAGE_SIZES = [25, 50, 100, 250];
const PAYMENT_METHODS: { value: PaymentMethod; labelKey: string; color: string }[] = [
  { value: "cash",   labelKey: "sales.pm_cash",   color: "bg-slate-100 text-slate-700 border-slate-200" },
  { value: "mtn",    labelKey: "sales.pm_mtn",    color: "bg-slate-100 text-slate-700 border-slate-200" },
  { value: "airtel", labelKey: "sales.pm_airtel", color: "bg-slate-100 text-slate-700 border-slate-200" },
  { value: "bank",   labelKey: "sales.pm_bank",   color: "bg-slate-100 text-slate-700 border-slate-200" },
  { value: "card",   labelKey: "sales.pm_card",   color: "bg-slate-100 text-slate-700 border-slate-200" },
  { value: "debt",   labelKey: "sales.pm_debt",   color: "bg-amber-100 text-amber-700 border-amber-200" },
];

function paymentBadge(method: string | undefined, t: (key: string) => string) {
  const m = PAYMENT_METHODS.find((p) => p.value === method) || PAYMENT_METHODS[0];
  return <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded border ${m.color}`}>{t(m.labelKey)}</span>;
}

/** A car sale's money at a glance: the agreed price, what the buyer pays
 *  today, and what is left (recorded as owed by the buyer; the car shows
 *  under "Balance due" on Home until it is paid). Same as the mobile app. */
function CarPaySummary({ total, paid, left, currency, t }: {
  total: number; paid: number; left: number; currency: string; t: (key: string) => string;
}) {
  const pct = total > 0 ? Math.round((paid / total) * 100) : 0;
  return (
    <div className={`mt-3 rounded-xl border bg-white px-4 py-3 ${left > 0 ? "border-[#7c3aed]/40" : "border-slate-200"}`} aria-live="polite">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t("sales.agreed_price")}</span>
        <span className="text-lg font-bold tabular-nums text-slate-900">{total.toLocaleString()} <span className="text-xs font-normal text-slate-400">{currency}</span></span>
      </div>
      {left > 0 ? (
        <>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-2 flex justify-between text-sm">
            <span className="font-medium text-emerald-700">{t("sales.paid_now")}</span>
            <span className="font-semibold tabular-nums text-emerald-700">{paid.toLocaleString()} {currency}</span>
          </div>
          <div className="mt-1 flex justify-between text-sm">
            <span className="font-bold text-[#7c3aed]">{t("sales.remaining")}</span>
            <span className="text-base font-extrabold tabular-nums text-[#7c3aed]">{left.toLocaleString()} {currency}</span>
          </div>
          <p className="mt-2 flex gap-1.5 text-xs leading-snug text-slate-500">
            <Info size={14} className="mt-px flex-none text-[#7c3aed]" aria-hidden="true" />
            {t("sales.remaining_hint")}
          </p>
        </>
      ) : (
        <p className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
          <CheckCircle2 size={16} aria-hidden="true" /> {t("sales.paid_full")}
        </p>
      )}
    </div>
  );
}

function genId() { return Math.random().toString(36).slice(2, 9); }
function emptyLine(): LineItem { return { id: genId(), product_id: "", quantity: 1, unit_price: 0 }; }
function toDateStr(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Phones get the Android app's Sales tab (or its Debts screen); wider
// screens, and the phone's "+ New sale" and payment links (full=1), this page.
export default function SalesPage() {
  return <PhoneOr phone={<SalesPhone />}><SaleManagementPage /></PhoneOr>;
}

function SalesPhone() {
  const params = useSearchParams();
  if (params.get("view") === "debts") return <MobileDebts />;
  return <MobileSales proforma={params.get("tab") === "proforma"} />;
}

function SaleManagementPage() {
  // Car companies keep profit, costs and revenue totals from their staff.
  const fin = useCanSeeFinancials();
  // Car companies never show profit, loss or margins (owners included).
  const prof = useShowsProfit();
  const { user } = useAuth();
  const mayRefund = REFUND_ROLES.has(user?.role ?? "");
  const { t, lang, layout } = useLanguage();
  // Car companies sell every vehicle to a named customer.
  const isCar = layout === "car";
  const { lowStock, print: printPrefs } = useShopSettings();
  const { shop } = useShop();

  const [sales, setSales] = useState<Sale[]>([]);
  const [salesTotal, setSalesTotal] = useState(0);
  const [refundsTotal, setRefundsTotal] = useState(0); // how many of those are refunds
  const [depositFor, setDepositFor] = useState<BookedCar | null>(null);
  const [buyerFor, setBuyerFor] = useState<BookedCar | null>(null);
  const [bookedCars, setBookedCars] = useState<BookedCar[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Partner[]>([]);
  const knownLayout = useKnownLayout(); // the skeleton's shape
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  // Opens on this month (the date picker's "This month" preset).
  const [dateFrom, setDateFrom] = useState(() => { const d = new Date(); d.setDate(1); return toDateStr(d); });
  const [dateTo, setDateTo] = useState(() => toDateStr(new Date()));
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // The dashboard's "Record sale" button links here with ?new=1.
  const [showModal, setShowModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Recorded sales are never changed or deleted: this one is being refunded.
  const [refundSale, setRefundSale] = useState<Sale | null>(null);
  // The row whose print menu (Receipt / A4) is open, and where to show it:
  // pinned to the screen, so the table's scrolling box can't cut it off.
  // Any click elsewhere, Escape or scrolling closes it.
  const [printMenu, setPrintMenu] = useState<string | null>(null);
  const [printAt, setPrintAt] = useState<{ top: number; right: number }>({ top: 0, right: 0 });
  useEffect(() => {
    if (!printMenu) return;
    const close = (e: MouseEvent) => { if (!(e.target as Element)?.closest?.('[role="menu"], [aria-haspopup="menu"]')) setPrintMenu(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setPrintMenu(null); };
    const off = () => setPrintMenu(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", off, true);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); window.removeEventListener("scroll", off, true); };
  }, [printMenu]);


  const [lineItems, setLineItems] = useState<LineItem[]>([emptyLine()]);
  const [saleCustomer, setSaleCustomer] = useState("");
  const [saleNotes, setSaleNotes] = useState("");

  // Payment method state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  // Car sales: the buyer is always one of the saved customers (added in
  // Customers, never typed in here); these are their details.
  const [buyerTried, setBuyerTried] = useState(false);
  const buyerCustomer = customers.find((c) => c.id === saleCustomer);
  const buyer = {
    name: buyerCustomer?.name ?? "", phone: buyerCustomer?.phone ?? "",
    id_number: buyerCustomer?.id_number ?? "", address: buyerCustomer?.address ?? "",
  };
  const buyerIncomplete = !!buyerCustomer && ![buyer.name, buyer.phone, buyer.id_number, buyer.address].every((x) => x.trim());
  // Car companies: rented cars can't be sold until their rental is over.
  const [rentedCars, setRentedCars] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!isCar || !showModal) return;
    loadRentals(true).then((r) => setRentedCars(Object.fromEntries(Object.entries(r.now).map(([id, x]) => [id, x.end_date]))));
  }, [isCar, showModal]);
  // A customer just added in Customers (another tab) shows up on coming back.
  useEffect(() => {
    if (!isCar || !showModal) return;
    const reload = () => loadCustomers().then(setCustomers).catch(() => {});
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [isCar, showModal]);
  // New sale opens with the product search already open — just start typing.
  const [autoPick, setAutoPick] = useState(true);
  const [amountSent, setAmountSent] = useState("");
  // Car sales: what the buyer pays today out of the agreed price; the rest
  // is recorded as owed (a debt tied to the sale). Until typed into, it
  // follows the price: paid in full.
  const [paidNow, setPaidNow] = useState("");
  const [paidTouched, setPaidTouched] = useState(false);
  const [debtorName, setDebtorName] = useState("");
  const [debtorPhone, setDebtorPhone] = useState("");

  const [shopName, setShopName] = useState("");
  const [currency, setCurrency] = useState("RWF");

  const [receipts, setReceipts] = useState<Sale[]>([]);

  // RRA EBM (Settings → RRA EBM): each sale is signed by RRA and its receipt
  // printed with RRA's data. ebmBySale: the listed sales' receipts.
  const [ebmCfg, setEbmCfg] = useState<EbmConfig | null>(null);
  const [ebmCodes, setEbmCodes] = useState<EbmCodes | null>(null);
  const [ebmBySale, setEbmBySale] = useState<Record<string, EbmSaleStatus>>({});
  // The receipt of the sale just recorded (shown in the receipt pop-up).
  const [receiptEbm, setReceiptEbm] = useState<EbmInvoice | null>(null);
  const [ebmBusy, setEbmBusy] = useState(false);
  const [refundFor, setRefundFor] = useState<string | null>(null);
  const [refundReason, setRefundReason] = useState("06");
  const [refundNote, setRefundNote] = useState("");
  const [refundRecipient, setRefundRecipient] = useState("");
  const [showReports, setShowReports] = useState(false);
  // Receipts already printed once here: printing again makes a COPY.
  const printedEbm = useRef<Set<string>>(new Set());

  // Debts state
  const [debts, setDebts] = useState<Debt[]>([]);
  const [debtsLoading, setDebtsLoading] = useState(false);
  const [debtsTotalOutstanding, setDebtsTotalOutstanding] = useState(0);
  const [showDebtModal, setShowDebtModal] = useState(false);
  const [editingDebt, setEditingDebt] = useState<Debt | null>(null);
  const [debtForm, setDebtForm] = useState({ debtor_name: "", phone: "", amount_owed: "", amount_paid: "0", notes: "" });
  const [debtSubmitting, setDebtSubmitting] = useState(false);
  const [payingDebtId, setPayingDebtId] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [showPayModal, setShowPayModal] = useState<Debt | null>(null);
  const [deletingDebtId, setDeletingDebtId] = useState("");

  // Sales | Proforma. A proforma (vehicles + customer) is approved first and
  // becomes sales once the customer decides to buy. /sales?tab=proforma
  // Car companies also have Rentals (/sales?tab=rentals).
  // One customer's cars and sales, whatever the dates (/sales?customer=<id>).
  const [customerId, setCustomerId] = useState("");
  const [tab, setTab] = useState<"sales" | "proforma" | "rentals">("sales");
  const [rentCarId, setRentCarId] = useState<string | null>(null);
  const [proformaNew, setProformaNew] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  // Keep figures current without polling hidden tabs.
  useAutoRefresh(() => { void loadData(true); void loadDebts(true); });

  const debouncedSearch = useDebounce(search, 350);

  useEffect(() => {
    loadData(); loadDebts();
    ebmApi.config().then((r) => { setEbmCfg(r.data); setEbmCodes(r.codes); }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Which listed sales are on an RRA receipt (and how it stands).
  useEffect(() => {
    if (!ebmCfg?.enabled || sales.length === 0) return;
    ebmApi.lookup(sales.map((s) => s.id)).then((r) => setEbmBySale(r.data)).catch(() => {});
  }, [sales, ebmCfg?.enabled]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!loading) loadData(true); }, [dateFrom, dateTo, page, pageSize, customerId]);

  async function loadData(soft = false) {
    try {
      if (!soft) setLoading(true); else setRefreshing(true);
      const params = new URLSearchParams({
        page: String(page), limit: String(pageSize),
        ...(customerId ? { customer_id: customerId } : {
          ...(dateFrom && { from_date: dateFrom }),
          ...(dateTo && { to_date: dateTo }),
        }),
      });
      const [salesRes, productsRes, partnersRes, settingsRes] = await Promise.all([
        saleRequest(`/sales?${params}`),
        itemRequest("/products?limit=500"),
        partnerRequest("/suppliers"),
        settingsRequest("/settings").catch(() => null),
      ]);
      setSales(salesRes?.data?.items || []);
      setSalesTotal(salesRes?.data?.total || 0);
      setRefundsTotal(salesRes?.data?.refunds || 0);
      setProducts(productsRes?.data?.items || []);
      const all: Partner[] = partnersRes?.data?.items || partnersRes?.data || [];
      setCustomers(all.filter((p) => !p.address?.startsWith("TIN:")));
      if (settingsRes?.data) {
        if (settingsRes.data.shop_name) setShopName(settingsRes.data.shop_name);
        if (settingsRes.data.currency) setCurrency(settingsRes.data.currency);
      }
      setLastUpdated(new Date());
    } catch (err) { console.error(err); }
    finally { setLoading(false); setRefreshing(false); }
  }

  async function loadDebts(quiet = false) {
    try {
      if (!quiet) setDebtsLoading(true);
      const res = await saleRequest("/debts");
      setDebts(res?.data?.items || []);
      setDebtsTotalOutstanding(res?.data?.total_outstanding || 0);
    } catch { /* non-fatal */ }
    finally { setDebtsLoading(false); }
  }

  function openCreateModal(autoSearch = true) {
    setAutoPick(autoSearch);
    setLineItems([emptyLine()]); setSaleCustomer(""); setSaleNotes("");
    setPaymentMethod("cash"); setAmountSent(""); setPaidNow(""); setPaidTouched(false); setDebtorName(""); setDebtorPhone("");
    setBuyerTried(false);
    setShowModal(true);
  }
  // Dashboard "Record sale" and vehicle-card "Sell" links: /sales?new=1[&product=<id>]
  function handleDeepLink(params: URLSearchParams) {
    if (params.get("tab") === "proforma") { setTab("proforma"); return; }
    // A vehicle card's "Rent" → /sales?tab=rentals&rent=<car id>
    if (params.get("tab") === "rentals" && isCar) { setTab("rentals"); setRentCarId(params.get("rent")); return; }
    // The "+" at the top → New proforma: /sales?proforma=new
    if (params.get("proforma") === "new") { setTab("proforma"); setProformaNew(true); return; }
    setTab("sales");
    // Home's "Balance due" story → "Record payment": /sales?pay=<debt id>
    const pay = params.get("pay");
    if (pay) {
      saleRequest(`/debts/${encodeURIComponent(pay)}`)
        .then((res) => {
          const d = res?.data as Debt | undefined;
          if (d && !d.is_paid) { setShowPayModal(d); setPaymentAmount(""); }
        })
        .catch(() => {});
      return;
    }
    // The phone's Debts screen → "+ New debt": /sales?debt=new
    if (params.get("debt") === "new") {
      setEditingDebt(null);
      setDebtForm({ debtor_name: "", phone: "", amount_owed: "", amount_paid: "0", notes: "" });
      setShowDebtModal(true);
      return;
    }
    const who = params.get("customer");
    if (params.get("new") !== "1") {
      if (who) { setCustomerId(who); setSearch(""); setFilter("all"); setPage(1); }
      return;
    }
    const id = params.get("product");
    openCreateModal(!id);
    if (who) setSaleCustomerAndDebtor(who);
    if (!id) return;
    itemRequest(`/products/${id}`)
      .then((res) => {
        const prod = res?.data as PickerProduct | undefined;
        if (!prod) return;
        rememberProduct(prod);
        setLineItems((prev) => {
          const next = prev.map((l, i) => (i === 0 ? { ...l, product_id: prod.id, unit_price: prod.selling_price } : l));
          return next.every((l) => l.product_id) ? [...next, emptyLine()] : next;
        });
        const a = parseAttributes(prod.attributes);
        if (a.buyer_name || a.buyer_phone) {
          const digits = (x?: string | null) => (x || "").replace(/\D/g, "");
          const match = a.buyer_phone ? customers.find((c) => digits(c.phone) && digits(c.phone) === digits(a.buyer_phone)) : undefined;
          setSaleCustomer(match?.id ?? "");
        }
      })
      .catch(() => {});
  }
  function closeModal() {
    setShowModal(false);
    setLineItems([emptyLine()]); setSaleCustomer(""); setSaleNotes("");
    setPaymentMethod("cash"); setAmountSent(""); setPaidNow(""); setPaidTouched(false); setDebtorName(""); setDebtorPhone("");
    setBuyerTried(false);
  }

  function addLine() { setLineItems((prev) => [...prev, emptyLine()]); }
  function removeLine(id: string) { setLineItems((prev) => prev.filter((l) => l.id !== id)); }
  // The picker searches the whole catalogue; keep anything picked in the local
  // list so name/price/stock lookups below find it.
  function rememberProduct(p: PickerProduct) {
    setProducts((prev) => prev.some((x) => x.id === p.id) ? prev.map((x) => x.id === p.id ? p : x) : [...prev, p]);
  }
  // Picking a product fills the line and opens a fresh empty line below, so
  // items go in one after another without pressing "Add". Picking a product
  // that's already on the sale adds one to that line instead of a duplicate.
  function setLineProduct(id: string, p: PickerProduct) {
    rememberProduct(p);
    setLineItems((prev) => {
      const dup = prev.find((l) => l.product_id === p.id && l.id !== id);
      let next = dup
        ? prev.map((l) => l.id === dup.id ? { ...l, quantity: Math.min(l.quantity + 1, Math.max(1, p.quantity)) } : l)
        : prev.map((l) => l.id === id ? { ...l, product_id: p.id, unit_price: p.selling_price } : l);
      if (next.every((l) => l.product_id)) next = [...next, emptyLine()];
      return next;
    });
  }
  function setLineQty(id: string, qty: number, stock?: number) {
    const max = stock && stock > 0 ? stock : Infinity;
    setLineItems((prev) => prev.map((l) => l.id === id ? { ...l, quantity: Math.min(max, Math.max(1, qty || 1)) } : l));
  }
  function setSaleCustomerAndDebtor(id: string) {
    setSaleCustomer(id);
    const c = customers.find((x) => x.id === id);
    if (c) { setDebtorName(c.name); setDebtorPhone(c.phone || ""); }
  }
  function setLinePrice(id: string, price: number) {
    setLineItems((prev) => prev.map((l) => l.id === id ? { ...l, unit_price: Math.max(0, price) } : l));
  }

  async function submitForm() {
    const validLines = lineItems.filter((l) => l.product_id && l.quantity > 0 && l.unit_price >= 0);
    if (ebmCfg?.enabled) {
      const st = await ebmApi.status().then((r) => r.data).catch(() => ({ ok: false, reason: null }));
      if (!ebmCfg.ready || !st.ok) { notify(`${t("ebm.cannot_sell")}\n${st.reason || ""}`, "warning"); return; }
    }
    if (validLines.length === 0) { notify(t("sales.need_one_item")); return; }
    if (isCar) {
      setBuyerTried(true);
      if (!buyerCustomer) { notify(t("buyer.pick_required")); return; }
      if (buyerIncomplete) { notify(t("buyer.incomplete_sale")); return; }
    }
    const debtor = isCar ? buyer.name.trim() : debtorName.trim();
    if (paymentMethod === "debt" && !debtor) { notify(t("sales.need_debtor_name")); return; }

    const grandTotal = validLines.reduce((s, l) => s + l.quantity * l.unit_price, 0);
    if (isCar && carPaid > grandTotal) { notify(t("sales.paid_over")); return; }

    try {
      setSubmitting(true);
      const { created, errors } = await recordCheckout({
        lines: validLines, isCar, customerId: saleCustomer,
        debtor: { name: debtor, phone: isCar ? buyer.phone : debtorPhone },
        payment: paymentMethod, carPaid, amountSent, notes: saleNotes, ebm: !!ebmCfg?.enabled,
      }, t);
      if (isCar || paymentMethod === "debt") await loadDebts();

      closeModal();
      if (created.length > 0) setReceipts(created);
      setReceiptEbm(null);
      // One RRA receipt for the whole checkout (a sale row per product).
      if (created.length > 0 && ebmCfg?.enabled) void sendToRra(created.map((c) => c.id));
      if (errors.length > 0) notify(`${t("sales.some_items_failed")}\n${errors.join("\n")}`);
      await loadData(true);
    } finally { setSubmitting(false); }
  }

  function rememberEbm(inv: EbmInvoice) {
    if (inv.receipt_type !== "S") return;
    setEbmBySale((m) => {
      const next = { ...m };
      for (const id of inv.sale_ids) next[id] = { id: inv.id, invoice_no: inv.invoice_no, status: inv.status, refunded: inv.refunded };
      return next;
    });
  }

  /** Signs these sales with RRA as one receipt (or sends a failed one again). */
  async function sendToRra(saleIds: string[], invoiceId?: string): Promise<EbmInvoice | null> {
    setEbmBusy(true);
    try {
      const r = invoiceId ? await ebmApi.retry(invoiceId) : await ebmApi.issue(saleIds);
      rememberEbm(r.data);
      if (receipts.length === 0 || saleIds.includes(receipts[0]?.id) || r.data.sale_ids.includes(receipts[0]?.id)) setReceiptEbm(r.data);
      if (r.data.status !== "signed") notify(`${t("ebm.not_signed")}\n${r.data.error || ""}`, "warning");
      return r.data;
    } catch (e) {
      notify(`${t("ebm.not_signed")}\n${e instanceof Error ? e.message : ""}`, "warning");
      return null;
    } finally { setEbmBusy(false); }
  }

  /** A listed sale's RRA receipt: send it (again), or discard one RRA refused. */
  async function ebmAction(s: Sale, action: "send" | "refund" | "discard") {
    const known = ebmBySale[s.id];
    if (action === "send") { await sendToRra([s.id], known && known.status !== "signed" ? known.id : undefined); return; }
    if (!known) return;
    if (action === "refund") { setRefundReason("06"); setRefundNote(""); setRefundRecipient(""); setRefundFor(known.id); return; }
    if (!(await askConfirm({ message: t("ebm.discard_confirm"), danger: true }))) return;
    try {
      const r = await ebmApi.discard(known.id);
      setEbmBySale((m) => { const n = { ...m }; for (const id of r.data.sale_ids) delete n[id]; return n; });
    } catch (e) { notify(e instanceof Error ? e.message : t("common.error")); }
  }

  async function confirmRefund() {
    if (!refundFor) return;
    setEbmBusy(true);
    try {
      if (refundNote.trim().length < 3 || refundRecipient.trim().length < 2) { notify(t("ebm.refund_log_required")); return; }
      const r = await ebmApi.refund(refundFor, refundReason, refundNote.trim(), refundRecipient.trim());
      setRefundFor(null);
      if (r.data.status !== "signed") { notify(`${t("ebm.not_signed")}\n${r.data.error || ""}`, "warning"); return; }
      setEbmBySale((m) => { const n = { ...m }; for (const id of r.data.sale_ids) if (n[id]) n[id] = { ...n[id], refunded: true }; return n; });
      notify(t("ebm.refund_done"), "success");
      void loadData(true); void loadDebts();   // the sales were refunded with it
      await printEbmInvoice(r.data, "receipt");
    } catch (e) { notify(e instanceof Error ? e.message : t("common.error")); }
    finally { setEbmBusy(false); }
  }

  /** Prints an RRA receipt on its own (a refund, NR). */
  async function printEbmInvoice(inv: EbmInvoice, format: "receipt" | "a4") {
    const data: ReceiptData = {
      shop: { name: shop?.name || shopName, address: formatPublicAddress(shop?.address), phone: shop?.phone, logoUrl: shop?.logo_url,
        email: shop?.email, tin: shop ? shopTin(shop) : null },
      receiptNo: String(inv.invoice_no), date: new Date(inv.signed_at || inv.created_at || Date.now()).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }),
      customer: inv.customer_name, currency, lines: ebmLinesOf(inv), payment: inv.payment_label,
      ebm: ebmReceiptOf(inv, shop ? shopTin(shop) : null, printedEbm.current.has(inv.id)),
    };
    if (printedEbm.current.has(inv.id)) void ebmApi.logCopy(inv.id).catch(() => {});
    printedEbm.current.add(inv.id);
    printHtml(receiptHtml(data, t, lang, format === "a4" ? "a4" : receiptPaper(), printPrefs, { autoPrint: true }));
  }

  async function submitDebt() {
    if (!debtForm.debtor_name.trim() || !debtForm.amount_owed) { notify(t("sales.debt_fields_required")); return; }
    try {
      setDebtSubmitting(true);
      if (editingDebt) {
        await saleRequest(`/debts/${editingDebt.id}`, {
          method: "PUT",
          body: JSON.stringify({
            debtor_name: debtForm.debtor_name.trim(),
            phone: debtForm.phone.trim() || undefined,
            amount_owed: Number(debtForm.amount_owed),
            amount_paid: Number(debtForm.amount_paid),
            notes: debtForm.notes.trim() || undefined,
          }),
        });
      } else {
        await saleRequest("/debts", {
          method: "POST",
          body: JSON.stringify({
            debtor_name: debtForm.debtor_name.trim(),
            phone: debtForm.phone.trim() || undefined,
            amount_owed: Number(debtForm.amount_owed),
            amount_paid: Number(debtForm.amount_paid),
            notes: debtForm.notes.trim() || undefined,
          }),
        });
      }
      setShowDebtModal(false); setEditingDebt(null);
      setDebtForm({ debtor_name: "", phone: "", amount_owed: "", amount_paid: "0", notes: "" });
      await loadDebts();
    } catch (err: unknown) { notify(err instanceof Error ? err.message : t("common.error")); }
    finally { setDebtSubmitting(false); }
  }

  async function recordPayment() {
    if (!showPayModal || !paymentAmount) return;
    const newPaid = showPayModal.amount_paid + Number(paymentAmount);
    try {
      setPayingDebtId(showPayModal.id);
      await saleRequest(`/debts/${showPayModal.id}`, {
        method: "PUT",
        body: JSON.stringify({ amount_paid: newPaid }),
      });
      setShowPayModal(null); setPaymentAmount("");
      await loadDebts();
    } catch (err: unknown) { notify(err instanceof Error ? err.message : t("common.error")); }
    finally { setPayingDebtId(""); }
  }

  async function deleteDebt(id: string) {
    if (!(await askConfirm({ message: t("sales.confirm_delete_debt"), danger: true }))) return;
    try {
      setDeletingDebtId(id);
      await saleRequest(`/debts/${id}`, { method: "DELETE" });
      await loadDebts();
    } catch { notify(t("common.delete_failed")); }
    finally { setDeletingDebtId(""); }
  }

  async function downloadTemplate() {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet([
      ["product_name", "quantity", "unit_price", "payment_method", "notes"],
      ["Sugar 1kg", "5", "1000", "cash", ""],
      ["Rice 5kg", "2", "4500", "mtn", ""],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sales");
    XLSX.writeFile(wb, "sales_template.xlsx");
  }

  async function handleImportSales(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const XLSX = await import("xlsx");
      const data = await file.arrayBuffer();
      const wb = XLSX.read(data);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows: Record<string, string>[] = XLSX.utils.sheet_to_json(ws);
      let imported = 0, failed = 0;
      for (const row of rows) {
        try {
          const productName = (row.product_name || row["Product Name"] || "").trim();
          const product = products.find((p) => p.name.toLowerCase() === productName.toLowerCase());
          if (!product) { failed++; continue; }
          await saleRequest("/sales", {
            method: "POST",
            body: JSON.stringify({
              product_id: product.id,
              quantity: Number(row.quantity || row.Quantity || 1),
              unit_price: Number(row.unit_price || row["Unit Price"] || product.selling_price),
              payment_method: (row.payment_method || row["Payment Method"] || "cash").toLowerCase(),
              notes: (row.notes || row.Notes || "").trim() || undefined,
            }),
          });
          imported++;
        } catch { failed++; }
      }
      e.target.value = "";
      notify(`${imported} ${t("sales.import_success")}${failed ? `, ${failed} ${t("sales.import_partial_fail")}` : ""}`, failed ? "warning" : "success");
      await loadData(true);
    } catch { notify(t("common.parse_failed")); }
  }

  /** In a printed list, a refund says so beside its name. */
  const exportName = (s: Sale) =>
    [s.product_name || productMap[s.product_id]?.name, s.refund_of && `(${t("refund.badge")})`].filter(Boolean).join(" ");

  /** A booked car's deposits in words: "2026-10-08 5,000,000 Cash". */
  const depositLines = (b: (typeof booked)[number], word: (k: string) => string) =>
    b.deposits.map((d) => `${d.date} ${d.amount.toLocaleString()} ${word(`sales.pm_${d.method}`)}`);

  const period = () => customerId ? customerMap[customerId]?.name ?? "" : periodText(dateFrom, dateTo);

  async function exportSalesExcel() {
    const XLSX = await import("xlsx");
    const data: Record<string, unknown>[] = filtered.map((s) => ({
      Date: s.created_at ? new Date(s.created_at).toLocaleDateString() : "",
      Product: exportName(s),
      ...(isCar ? { Plate: plateOf[s.product_id] || "" } : {}),
      Customer: customerMap[s.customer_id || ""]?.name || "",
      Payment: s.payment_method || "cash",
      Qty: s.quantity,
      "Unit Price": s.unit_price,
      Total: s.total_amount,
      ...(isCar ? { Paid: salePaid(s).paid ?? "", Balance: salePaid(s).balance ?? "", Notes: s.notes || "" } : {}),
      ...(prof ? { Profit: s.profit || 0 } : {}),
    }));
    data.unshift(...booked.map((b) => ({
      Date: b.date ? new Date(b.date + "T00:00:00").toLocaleDateString() : "", Product: b.car.name, Plate: (b.a.plate_no || "").toUpperCase(), Customer: b.customer,
      Payment: "Booked", Qty: 1, "Unit Price": b.price, Total: b.price, Paid: b.paid, Balance: b.balance,
      Notes: [...depositLines(b, t), b.a.pending_note].filter(Boolean).join("; "),
    })));
    const ws = companySheet(XLSX, await getPrintShop(), "Sales report", period(), data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sales");
    XLSX.writeFile(wb, "sales.xlsx");
  }

  async function exportSalesPDF() {
    const { jsPDF } = await import("jspdf");
    const { default: autoTable } = await import("jspdf-autotable");
    const doc = await pdfInLanguage(new jsPDF({ orientation: "landscape" }));
    const shop = await getPrintShop();
    const startY = pdfCompanyHeader(doc, shop, await imageForPdf(shop.logo_url), pt("pdf.sales_report"), period());
    autoTable(doc, {
      startY,
      head: [[pt("pdf.date"), pt("pdf.product"), ...(isCar ? [pt("vehicle.plate_no")] : []), pt("pdf.customer"), pt("pdf.payment"), pt("pdf.qty"), pt("pdf.unit_price"), pt("pdf.total"), ...(isCar ? [pt("vehicle.paid"), pt("vehicle.balance"), pt("vehicle.deposits_title")] : []), ...(prof ? [pt("pdf.profit")] : [])]],
      body: [...booked.map((b) => [
        b.date ? pdfDate(new Date(b.date + "T00:00:00")) : "-", b.car.name, b.a.plate_no?.toUpperCase() || "-", b.customer || "-", pt("vehicle.status_pending"), "1",
        b.price.toLocaleString(), b.price.toLocaleString(), b.paid.toLocaleString(), b.balance.toLocaleString(),
        depositLines(b, pt).join("\n") || "-", ...(prof ? ["-"] : []),
      ]), ...filtered.map((s) => [
        s.created_at ? pdfDate(new Date(s.created_at)) : "-",
        exportName(s) || "-",
        ...(isCar ? [plateOf[s.product_id] || "-"] : []),
        customerMap[s.customer_id || ""]?.name || "-",
        pt(`sales.pm_${s.payment_method || "cash"}`),
        String(s.quantity),
        s.unit_price.toLocaleString(),
        s.total_amount.toLocaleString(),
        ...(isCar ? [salePaid(s).paid?.toLocaleString() ?? "-", salePaid(s).balance?.toLocaleString() ?? "-", "-"] : []),
        ...(prof ? [(s.profit || 0).toLocaleString()] : []),
      ])],
      styles: { fontSize: 7 },
      headStyles: { fillColor: [19, 114, 230] },
    });
    await stampPdf(doc, {
      kind: "sales", title: pt("pdf.sales_report"), period_from: dateFrom || null, period_to: dateTo || null,
      records: filtered.length, total: filtered.reduce((s, x) => s + (x.total_amount || 0), 0),
    });
    doc.save("sales.pdf");
  }

  /** What a receipt says about money. Shops: the cash handed over (sent on
   *  every line) and the change. Car companies: what was paid today across
   *  the cars and what is left to pay (older sales without an amount: none). */
  const receiptMoney = (list: Sale[]) => checkoutMoney(list, isCar);

  /** Prints the sale(s): "receipt" on this device's roll (Settings → Printing), or "a4". */
  async function printReceiptPopup(salesToPrint: Sale[], format: "receipt" | "a4" = "receipt", fromList = false) {
    const first = salesToPrint[0];
    // RRA EBM: a receipt prints only once RRA signed it (CIS spec §10).
    let ebm: { invoice: EbmInvoice; copy: boolean } | null = null;
    if (ebmCfg?.enabled && first?.id) {
      const inv = receiptEbm?.sale_ids.includes(first.id) && receiptEbm.status === "signed" ? receiptEbm
        : await ebmApi.bySale(first.id).then((r) => r.data).catch(() => null);
      if (!inv || inv.status !== "signed") { notify(t("ebm.print_needs_signature"), "warning"); return; }
      ebm = { invoice: inv, copy: fromList || printedEbm.current.has(inv.id) };
      printedEbm.current.add(inv.id);
    }
    await printSaleReceipt({
      sales: salesToPrint, customerName: first?.customer_id ? customerMap[first.customer_id]?.name : "",
      isCar, shop, shopName, currency, print: printPrefs, t, lang, format, ebm,
    });
  }

  // Car companies: the cars booked now. Their deposits are kept on the car
  // until it is sold, so they come from the stock, not from the sales.
  useEffect(() => {
    if (!isCar || !lastUpdated) return;
    let live = true;
    itemRequest("/products?status=pending&limit=1000")
      .then((res) => { if (live) setBookedCars(res?.data?.items || []); })
      .catch(() => { /* keeps the ones already listed */ });
    return () => { live = false; };
  }, [isCar, lastUpdated]);

  const productMap = useMemo(() => {
    const m: Record<string, Product> = {};
    products.forEach((p) => { m[p.id] = p; });
    return m;
  }, [products]);

  // Car companies: each car's plate number, from its record in Vehicles.
  const plateOf = useMemo(() => {
    const m: Record<string, string> = {};
    if (isCar) products.forEach((p) => { const plate = parseAttributes(p.attributes).plate_no; if (plate) m[p.id] = plate.toUpperCase(); });
    return m;
  }, [isCar, products]);

  const customerMap = useMemo(() => {
    const m: Record<string, Partner> = {};
    customers.forEach((c) => { m[c.id] = c; });
    return m;
  }, [customers]);

  const filtered = useMemo(() => {
    const words = debouncedSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sales.filter((s) => {
      const buyer = customerMap[s.customer_id || ""];
      const text = [s.product_name || productMap[s.product_id]?.name, buyer?.name, buyer?.phone, plateOf[s.product_id], s.notes].join(" ").toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
      if (customerId && s.customer_id !== customerId) return false;
      if (filter === "booked") return false;
      if (filter === "ebm:unsigned") return !s.refund_of && !s.refunded_quantity && ebmBySale[s.id]?.status !== "signed";
      if (filter === "ebm:signed") return ebmBySale[s.id]?.status === "signed" && !ebmBySale[s.id]?.refunded;
      if (filter === "ebm:refunded") return !!ebmBySale[s.id]?.refunded;
      if (filter === "profit") return (s.profit || 0) > 0;
      if (filter === "refunds") return !!s.refund_of || !!s.refunded_quantity;
      if (filter === "loss") return !s.refund_of && (s.profit || 0) <= 0;
      if (filter.startsWith("pay:")) return (s.payment_method || "cash") === filter.slice(4);
      return true;
    });
  }, [sales, debouncedSearch, filter, productMap, plateOf, customerMap, ebmBySale, customerId]);

  // The booked cars listed above the sales (first page): booked, or with a
  // deposit paid, in the chosen period, and matching the search and filter.
  // A search (a customer's name, say) lists every booked car it finds,
  // whatever the period: they are all still open.
  const booked = useMemo(() => {
    const byPayment = filter.startsWith("pay:") ? filter.slice(4) : "";
    if (!isCar || page !== 1 || !(filter === "all" || filter === "booked" || byPayment)) return [];
    const words = debouncedSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const inPeriod = (d: string) => !!d && (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo);
    return bookedCars.map((c) => {
      const a = parseAttributes(c.attributes);
      const deposits = parseDeposits(a).sort((x, y) => (x.date || "").localeCompare(y.date || ""));
      const buyer = customerMap[a.buyer_customer_id || ""];
      return {
        car: c, a, deposits, ...depositSummary(a, c.selling_price),
        date: a.pending_since || deposits[0]?.date || "",
        customer: buyer?.name || a.buyer_name || "", phone: buyer?.phone || a.buyer_phone || "",
      };
    }).filter((b) => {
      if (byPayment && !b.deposits.some((d) => d.method === byPayment)) return false;
      if (customerId && b.a.buyer_customer_id !== customerId) return false;
      if (!customerId && !words.length && (dateFrom || dateTo) && ![b.date, ...b.deposits.map((d) => d.date)].some(inPeriod)) return false;
      // Not the buyers it had before (kept in its note): the car is no longer theirs.
      const note = (b.a.pending_note ?? "").split("Changed from")[0];
      const text = [b.car.name, b.customer, b.phone, b.a.buyer_id_no, b.a.color, b.a.chassis_no, b.a.plate_no, note].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    }).sort((x, y) => y.date.localeCompare(x.date));
  }, [isCar, page, filter, debouncedSearch, dateFrom, dateTo, bookedCars, customerMap, customerId]);

  // What was paid on a car sale and what is still owed: the debt tied to the
  // sale has the payments made since. null when it can't be told per car.
  const debtBySale = useMemo(() => {
    const m: Record<string, Debt> = {};
    debts.forEach((d) => { if (d.sale_id) m[d.sale_id] = d; });
    return m;
  }, [debts]);
  function salePaid(s: Sale): { paid: number | null; balance: number | null } {
    if (s.refund_of || s.refunded_quantity) return { paid: s.amount_paid ?? null, balance: null };
    const d = debtBySale[s.id];
    if (d) {
      if (d.amount_owed > s.total_amount) return { paid: null, balance: null };   // one debt for several cars
      const balance = d.is_paid ? 0 : Math.max(0, d.balance);
      return { paid: s.total_amount - balance, balance };
    }
    if (s.payment_method === "debt" || (s.amount_paid && s.amount_paid < s.total_amount)) return { paid: null, balance: null };
    return { paid: s.total_amount, balance: 0 };
  }

  // How many of the loaded sales RRA signed, still has to sign, or refunded.
  const ebmCounts = useMemo(() => {
    let signed = 0, unsigned = 0, refunded = 0;
    for (const s of sales) {
      if (s.refund_of) continue;
      const e = ebmBySale[s.id];
      if (e?.refunded || s.refunded_quantity) refunded++;
      else if (e?.status === "signed") signed++;
      else unsigned++;
    }
    return { signed, unsigned, refunded };
  }, [sales, ebmBySale]);

  const stats = useMemo(() => {
    const revenue = sales.reduce((s, x) => s + x.total_amount, 0);
    const profit = sales.reduce((s, x) => s + (x.profit || 0), 0);
    const itemsSold = sales.reduce((s, x) => s + x.quantity, 0);
    const uniqueCustomers = new Set(sales.map((x) => x.customer_id).filter(Boolean)).size;
    const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
    const sold = sales.filter((s) => !s.refund_of).length;
    const avgSale = sold > 0 ? revenue / sold : 0;
    const payBreakdown = PAYMENT_METHODS.reduce((acc, m) => {
      const grp = sales.filter((s) => (s.payment_method || "cash") === m.value);
      acc[m.value] = { count: grp.filter((s) => !s.refund_of).length, revenue: grp.reduce((s, x) => s + x.total_amount, 0) };
      return acc;
    }, {} as Record<string, { count: number; revenue: number }>);
    return { total: salesTotal - refundsTotal, revenue, profit, itemsSold, uniqueCustomers, margin, avgSale, payBreakdown };
  }, [sales, salesTotal, refundsTotal]);

  const createGrandTotal = lineItems.reduce((s, l) => s + l.quantity * l.unit_price, 0);
  const createGrandProfit = lineItems.reduce((s, l) => {
    const p = productMap[l.product_id];
    return s + (p && p.cost_price != null ? (l.unit_price - p.cost_price) * l.quantity : 0);
  }, 0);
  const changeAmount = amountSent && Number(amountSent) > createGrandTotal ? Number(amountSent) - createGrandTotal : 0;
  // Car sales: paid today (nothing on credit) and what is left to pay.
  const carPaid = paymentMethod === "debt" ? 0 : (paidTouched ? Math.max(0, Number(paidNow) || 0) : createGrandTotal);
  const carRemaining = Math.max(0, createGrandTotal - carPaid);

  const totalPages = Math.ceil(salesTotal / pageSize);

  const hasDateFilter = dateFrom || dateTo;

  const inputCls = "border border-slate-200 text-gray-800 placeholder:text-gray-400 rounded-lg px-3 py-2 w-full text-sm focus:outline-none focus:ring-2 focus:ring-[#0a66c2]/30 focus:border-[#0a66c2] transition";

  const pendingDebts = debts.filter((d) => !d.is_paid);

  usePageLoading(loading);
  if (loading) return <SalesSkeleton isCar={knownLayout === "car"} />;

  return (
    <div className="min-h-screen">
      <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3 sm:py-4 compact:max-w-[1480px] compact:py-1.5 hgv-mini">

        {buyerFor && (
          <ChangeBuyerForm car={buyerFor} currency={currency} onClose={() => setBuyerFor(null)}
            onSaved={(car) => { setBuyerFor(null); setDepositFor(car); void loadData(true); }} />
        )}
        {depositFor && (
          <DepositForm v={depositFor} currency={currency} onClose={() => setDepositFor(null)}
            onSaved={() => { setDepositFor(null); void loadData(true); }} onRefresh={() => void loadData(true)}
            onSellByHand={() => { setDepositFor(null); handleDeepLink(new URLSearchParams({ new: "1", product: depositFor.id })); }} />
        )}
        <DeepLink keys={["new", "product", "tab", "pay", "debt", "proforma", "customer"]} onParams={handleDeepLink} />

        <div role="tablist" className="flex gap-1 mb-2 compact:mb-1.5 bg-white border border-slate-200 rounded-xl p-1 compact:p-0.5 w-full sm:w-fit">
          {([["sales", ShoppingBag, t("nav.sales")], ["proforma", FileText, t("nav.proforma")], ...(isCar ? [["rentals", CarFront, t("rental.title")]] as const : [])] as const).map(([k, Icon, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-4 py-1.5 compact:px-3 compact:py-0.5 rounded-lg text-sm font-semibold transition ${tab === k ? "text-white" : "text-slate-600 hover:bg-slate-50"}`}
              style={tab === k ? { background: "#0a66c2" } : undefined}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>

        <div className={tab === "proforma" ? "" : "hidden"}>
          <ProformaPanel startNew={proformaNew} onSold={() => { setTab("sales"); loadData(true); loadDebts(); }} />
        </div>

        {isCar && tab === "rentals" && <RentalPanel rentCarId={rentCarId} />}

        <div className={tab === "sales" ? "" : "hidden"}>

        {/* HEADER */}
        <div className="hgv-surface hgv-mini-head relative rounded-2xl mb-2 overflow-hidden">

          {/* Row 1: icon + title + actions */}
          <div className="hgv-mini-row relative flex items-center gap-3 px-4 pt-3 pb-2">
            <div className="flex items-center gap-2.5 min-w-0 mr-auto">
              <div className="w-8 h-8 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                <ShoppingBag size={15} className="text-white" strokeWidth={2} />
              </div>
              <div>
                <p className="compact:hidden text-[11px] font-semibold text-blue-200 uppercase tracking-widest leading-none">{t("nav.sales")}</p>
                <h1 className="text-base font-extrabold text-white leading-tight tracking-tight">{t("sales.title")}</h1>
              </div>
              <LiveDot updated={lastUpdated} />
            </div>
            <div className="hgv-mini-actions flex items-center gap-1.5 shrink-0">
              <button onClick={() => loadData(true)} disabled={refreshing} title={t("common.refresh")} aria-label={t("common.refresh")}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center text-white transition-all disabled:opacity-40">
                <RefreshCw size={12} className={refreshing ? "animate-spin" : ""} />
              </button>
              <button onClick={() => openCreateModal()}
                className="flex items-center gap-1.5 bg-white text-[#0a66c2] px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-blue-50 active:scale-95 transition-all shadow-lg shadow-black/20">
                <Plus size={12} strokeWidth={3} /> {t("sales.add")}
              </button>
            </div>
          </div>

          {/* Row 2: live indicator */}
          <div className="compact:hidden relative flex items-center gap-1.5 px-4 pb-2">
            <p className="text-[11px] text-blue-100/70 flex-1">
              {t("sales.live_label")} · <span className="font-semibold text-white/80">{salesTotal.toLocaleString()} {t("sales.sales_word")}</span>
              {lastUpdated && <span className="ml-1 text-blue-200/50">· {t("common.updated")} {lastUpdated.toLocaleTimeString()}</span>}
            </p>
          </div>

          {/* Row 3: search + filter + date range */}
          <div className="hgv-mini-row relative px-4 pb-3 space-y-2">
            <div className="hgv-mini-row flex gap-2">
              <div className="hgv-search hgv-page-search">
                <Search size={16} className="hgv-search-icon" />
                <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                  placeholder={t(isCar ? "sales.search_car" : "items.search")}
                  className="hgv-search-input" />
                {search && (
                  <button onClick={() => setSearch("")} className="hgv-search-clear">
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="hgv-filter">
                <Filter size={14} className="shrink-0" />
                <select value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }}
                  >
                  <option value="all" className="text-gray-800">{t("sales.all")}</option>
                  {isCar && <option value="booked" className="text-gray-800">{t("vehicle.status_pending")}</option>}
                  <option value="refunds" className="text-gray-800">{t("refund.filter")}</option>
                  {prof && <option value="profit" className="text-gray-800">{t("sales.profit")}</option>}
                  {prof && <option value="loss" className="text-gray-800">{t("sales.loss")}</option>}
                  {ebmCfg?.enabled && (
                    <optgroup label="RRA EBM" className="text-gray-600">
                      <option value="ebm:unsigned" className="text-gray-800">{t("ebmbar.filter_unsigned")}</option>
                      <option value="ebm:signed" className="text-gray-800">{t("ebm.badge_signed")}</option>
                      <option value="ebm:refunded" className="text-gray-800">{t("ebm.badge_refunded")}</option>
                    </optgroup>
                  )}
                  <optgroup label={t("sales.by_payment")} className="text-gray-600">
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={`pay:${m.value}`} className="text-gray-800">{t(m.labelKey)} {t("sales.only_suffix")}</option>
                    ))}
                  </optgroup>
                </select>
                <ChevronDown size={14} className="shrink-0" />
              </div>
            </div>
            <div className="hgv-mini-line"><DateRangeFilter
              from={dateFrom} to={dateTo}
              onFrom={(v) => { setDateFrom(v); setPage(1); }}
              onTo={(v) => { setDateTo(v); setPage(1); }}
              onClear={() => { setDateFrom(""); setDateTo(""); setPage(1); }}
              accentClass="focus:ring-[#0a66c2]/30 focus:border-[#0a66c2]"
            /></div>
          </div>
        </div>

        {customerId && (
          <div className="mb-2 flex items-center justify-between gap-3 rounded-data border border-ink/30 bg-ink-soft px-3 py-1 text-xs">
            <span className="font-semibold text-ink">{t("sales.of_customer").replace("{name}", customerMap[customerId]?.name ?? "…")}</span>
            <span className="flex shrink-0 items-center gap-2">
              <Link href={`/partners?open=${customerId}`} className="font-semibold text-ink hover:underline">{t("partners.open_one")}</Link>
              <button onClick={() => { setCustomerId(""); setPage(1); }} className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-ink-dark">{t("items.show_all")}</button>
            </span>
          </div>
        )}

        {/* RRA EBM: can RRA sign now, what still waits for its signature, reports */}
        {ebmCfg?.enabled && ebmCfg.connected && (
          <EbmStatusBar cfg={ebmCfg} refreshKey={sales} onReports={() => setShowReports(true)} onSigned={() => void loadData(true)} />
        )}

        {/* RRA EBM: one-click filters by RRA status */}
        {ebmCfg?.enabled && sales.length > 0 && (
          <div role="group" aria-label="RRA EBM" className="mb-2 flex flex-wrap items-center gap-1.5">
            {([
              ["all", t("sales.all"), sales.length, "border-slate-300 bg-slate-800 text-white", "text-slate-600"],
              ["ebm:signed", t("ebm.badge_signed"), ebmCounts.signed, "border-green-600 bg-green-600 text-white", "text-green-700"],
              ["ebm:unsigned", t("ebmbar.filter_unsigned"), ebmCounts.unsigned, "border-amber-500 bg-amber-500 text-white", "text-amber-700"],
              ["ebm:refunded", t("ebm.badge_refunded"), ebmCounts.refunded, "border-slate-500 bg-slate-500 text-white", "text-slate-600"],
            ] as const).map(([value, label, n, on, off]) => (
              <button key={value} aria-pressed={filter === value}
                onClick={() => { setFilter(filter === value && value !== "all" ? "all" : value); setPage(1); }}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${filter === value ? on : `border-slate-200 bg-white hover:bg-slate-50 ${off}`}`}>
                {label}
                <span className={`rounded-full px-1.5 tabular-nums ${filter === value ? "bg-white/25" : "bg-slate-100"}`}>{n.toLocaleString()}</span>
              </button>
            ))}
          </div>
        )}

        {/* STAT CARDS */}
        <div className="hgv-stat-row grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5 mb-2">
          {[
            { label: t("sales.count"),        value: stats.total,                                                            color: "text-slate-900"  },
            ...(!fin ? [] : [{ label: t("sales.revenue"),       value: stats.revenue.toLocaleString(),                                         color: "text-slate-900"  },
            ...(prof ? [{ label: t("sales.profit"),        value: `${stats.profit >= 0 ? "+" : ""}${stats.profit.toLocaleString()}`,      color: stats.profit >= 0 ? "text-slate-900" : "text-red-600" }] : [])]),
            { label: t("reports.customers"),   value: stats.uniqueCustomers,                                                  color: "text-slate-900"   },
            { label: t("sales.outstanding"),   value: debtsTotalOutstanding.toLocaleString(),                                  color: "text-amber-600" },
          ].map((card) => (
            <div key={card.label} className={`bg-white rounded-lg border border-slate-200 px-2.5 py-2 ${!isZero(card.value) && /amber|red/.test(card.color) ? "hgv-warn" : ""}`}>
              <div className="flex items-center gap-1 mb-1">
                <p className="text-[11px] font-medium text-slate-500 leading-none truncate">{card.label}</p>
              </div>
              <p className={`text-xl font-bold leading-none tabular-nums ${isZero(card.value) ? "text-slate-900" : card.color}`}>{card.value}</p>
            </div>
          ))}
        </div>

        {/* PAYMENT BREAKDOWN */}
        {fin && sales.length > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 px-3 py-1.5 mb-2 flex flex-wrap gap-2 items-center compact:mb-1.5 compact:gap-1 compact:px-2 compact:py-0.5">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide mr-1">{t("sales.payments_label")}</span>
            {PAYMENT_METHODS.filter((m) => (stats.payBreakdown[m.value]?.count ?? 0) > 0 || stats.payBreakdown[m.value]?.revenue).map((m) => {
              const b = stats.payBreakdown[m.value];
              return (
                <div key={m.value} className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] ${m.color}`}>
                  <span className="font-semibold">{t(m.labelKey)}</span>
                  <span className="opacity-60">·</span>
                  <span>{b.count} {b.count === 1 ? t("sales.sale_singular") : t("sales.sale_plural")}</span>
                  <span className="opacity-60">·</span>
                  <span className="font-semibold tabular-nums">{b.revenue.toLocaleString()}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* TABLE */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden mb-6">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5 border-b border-slate-100 bg-slate-50/60">
            <p className="text-[11px] text-slate-500">
              <span className="font-semibold text-slate-700">{filtered.length.toLocaleString()}</span> {t("common.of")} <span className="font-semibold text-slate-700">{salesTotal.toLocaleString()}</span> {t("sales.sales_word")}
              {booked.length > 0 && <> · <span className="font-semibold text-slate-700">{booked.length.toLocaleString()}</span> {t("vehicle.status_pending")}</>}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {!ebmCfg?.enabled && <>
              <button onClick={downloadTemplate} title={t("sales.download_template_tooltip")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <Download size={10} /> {t("common.template")}
              </button>
              <button onClick={() => fileInputRef.current?.click()} title={t("sales.import_tooltip")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <Upload size={10} /> {t("common.import")}
              </button>
              </>}
              <button onClick={exportSalesExcel} title={t("sales.export_excel_tooltip")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <FileSpreadsheet size={10} /> Excel
              </button>
              <button onClick={exportSalesPDF} title={t("sales.export_pdf_tooltip")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <FileText size={10} /> PDF
              </button>
            </div>
          </div>
          <input ref={fileInputRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleImportSales} />
          <div className="hgv-rows"><div className="overflow-x-auto">
          {(debouncedSearch || filter !== "all") && (
            <div className="px-4 py-2.5 border-b border-slate-100 text-xs text-slate-500 bg-slate-50">
              <span className="font-semibold text-slate-700">{(filtered.length + booked.length).toLocaleString()}</span> {t("common.results")}
              {debouncedSearch && <> {t("common.search_for")} &ldquo;<span className="font-medium">{debouncedSearch}</span>&rdquo;</>}
              {debouncedSearch && booked.length > 0 && <> · {t("sales.booked_all_dates")}</>}
            </div>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                {[t("sales.col_date"), t("sales.col_product"), ...(isCar ? [t("sales.col_plate")] : []), t("sales.col_customer"), t("sales.payment"), t("sales.col_qty"), t("sales.col_price"), t("sales.col_total"), ...(isCar ? [t("vehicle.paid"), t("vehicle.balance")] : []), ...(ebmCfg?.enabled ? ["RRA"] : []), ...(prof ? [t("sales.profit_margin_col")] : []), t("common.notes"), ""].map((h) => (
                  <th key={h} data-primary={h === t("sales.col_product") || undefined} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-400 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {booked.map((b) => (
                <tr key={`booked-${b.car.id}`} className="hover:bg-slate-50/60 transition-colors">
                  <td className="px-3 py-2 whitespace-nowrap text-xs font-medium text-slate-700">{b.date || "-"}</td>
                  <td className="px-3 py-2">
                    <Link href={`/items?open=${b.car.id}`} title={[b.car.name, b.a.plate_no, b.a.chassis_no].filter(Boolean).join(" · ")}
                      className="block font-semibold text-slate-800 hover:underline compact:max-w-[17rem] compact:truncate">{b.car.name}</Link>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-xs font-medium text-slate-700">{b.a.plate_no?.toUpperCase() || <span className="text-slate-300">-</span>}</td>
                  <td className="px-3 py-2">
                    {b.customer
                      ? <div className="compact:flex compact:items-baseline compact:gap-1.5" title={b.customer}>
                          {b.a.buyer_customer_id
                            ? <Link href={`/partners?open=${b.a.buyer_customer_id}`} className="block font-medium text-slate-700 hover:underline compact:max-w-[9rem] compact:truncate">{b.customer}</Link>
                            : <p className="font-medium text-slate-700 compact:max-w-[9rem] compact:truncate">{b.customer}</p>}
                          {b.phone && <p className="text-xs text-slate-400 whitespace-nowrap">{b.phone}</p>}
                        </div>
                      : <span className="text-slate-400 text-xs italic">-</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded border bg-amber-100 text-amber-700 border-amber-200">{t("vehicle.status_pending")}</span>
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-700 tabular-nums">1</td>
                  <td className="px-3 py-2 text-slate-600 tabular-nums">{b.price.toLocaleString()}</td>
                  <td className="px-3 py-2 font-semibold tabular-nums text-slate-800">{b.price.toLocaleString()}</td>
                  <td className="px-3 py-2 font-semibold tabular-nums text-green-700">{b.paid.toLocaleString()}</td>
                  <td className={`px-3 py-2 font-semibold tabular-nums ${b.balance > 0 ? "text-amber-600" : "text-slate-500"}`}>{b.balance.toLocaleString()}</td>
                  {ebmCfg?.enabled && <td className="px-3 py-2 text-slate-300">-</td>}
                  {prof && <td className="px-3 py-2 text-slate-300">-</td>}
                  <td className="px-3 py-2 text-xs text-slate-500">
                    {/* Every deposit: when, how much, how. */}
                    {b.deposits.map((d, i) => (
                      <p key={i} className="whitespace-nowrap tabular-nums">{d.date} · <span className="font-semibold text-slate-700">{d.amount.toLocaleString()}</span> · {t(`sales.pm_${d.method}`)}</p>
                    ))}
                    {b.a.pending_note && <p className="max-w-44 truncate text-slate-400" title={b.a.pending_note}>{b.a.pending_note}</p>}
                    {!b.deposits.length && !b.a.pending_note && <span className="text-slate-200">-</span>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                    <button onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect(), z = pageZoom(), id = `booked-${b.car.id}`;
                        setPrintAt({ top: (r.bottom + 4) / z, right: (window.innerWidth - r.right) / z });
                        setPrintMenu(printMenu === id ? null : id);
                      }} title={t("common.print")} aria-label={t("common.print")}
                      aria-haspopup="menu" aria-expanded={printMenu === `booked-${b.car.id}`}
                      className="p-1.5 compact:p-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-500 transition">
                      <Printer size={14} />
                    </button>
                    {printMenu === `booked-${b.car.id}` && (
                      <span role="menu" style={{ top: printAt.top, right: printAt.right }}
                        className="fixed z-[90] flex w-56 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-left shadow-lg">
                        <button role="menuitem" onClick={() => { setPrintMenu(null); void printVehicleProforma(b.car, b.a, t, { salesperson: user?.name, qr: printPrefs.showQr }).catch(() => notify(t("common.error"))); }}
                          className="flex !justify-start items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                          <FileText size={13} /> {t("nav.proforma")}
                        </button>
                        {b.paid > 0 && (
                          <button role="menuitem" onClick={() => { setPrintMenu(null); void printVehiclePartialInvoice(b.car, b.a, t, { salesperson: user?.name }).catch(() => notify(t("common.error"))); }}
                            className="flex !justify-start items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                            <ReceiptText size={13} /> {t("invoice.partial_button")}
                          </button>
                        )}
                      </span>
                    )}
                    <button onClick={() => setDepositFor(b.car)} title={t("vehicle.deposits_and_proforma")} aria-label={t("vehicle.deposits_and_proforma")}
                      className="p-1.5 compact:p-1 rounded-lg text-amber-600 hover:bg-amber-50 transition">
                      <Wallet size={14} />
                    </button>
                    <button onClick={() => setBuyerFor(b.car)} title={t("vehicle.change_buyer")} aria-label={t("vehicle.change_buyer")}
                      className="p-1.5 compact:p-1 rounded-lg text-slate-500 hover:bg-slate-100 transition">
                      <UserPen size={14} />
                    </button>
                    </div>
                  </td>
                </tr>
              ))}
              {booked.length > 1 && (
                <tr className="bg-slate-50 border-y-2 border-slate-200 text-xs font-semibold text-slate-500">
                  <td className="px-4 py-2" colSpan={7}>{t("sales.subtotal_label")} · {booked.length} {t("vehicle.status_pending")}</td>
                  <td className="px-4 py-2 tabular-nums text-slate-700">{booked.reduce((n, b) => n + b.price, 0).toLocaleString()}</td>
                  <td className="px-4 py-2 tabular-nums text-green-700">{booked.reduce((n, b) => n + b.paid, 0).toLocaleString()}</td>
                  <td className="px-4 py-2 tabular-nums text-amber-600">{booked.reduce((n, b) => n + b.balance, 0).toLocaleString()}</td>
                  <td colSpan={2 + (ebmCfg?.enabled ? 1 : 0) + (prof ? 1 : 0)} />
                </tr>
              )}
              {filtered.map((s) => {
                const product = productMap[s.product_id];
                const customer = customerMap[s.customer_id || ""];
                const isProfit = (s.profit || 0) > 0;
                const saleDate = s.created_at ? new Date(s.created_at) : null;
                return (
                  <tr key={s.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-3 py-2 whitespace-nowrap">
                      {saleDate ? (
                        <div title={saleDate.toLocaleString()}>
                          <p className="text-xs font-medium text-slate-700">{toDateStr(saleDate)}</p>
                          <p className="text-xs text-slate-400 compact:hidden">{saleDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</p>
                        </div>
                      ) : <span className="text-slate-300 text-xs">-</span>}
                    </td>
                    <td className="px-3 py-2">
                      {(() => {
                        const name = s.product_name || product?.name;
                        const costPrice = product?.cost_price;
                        return name
                          ? <div title={fin && costPrice != null ? `${name} · cost ${costPrice.toLocaleString()} · sell ${s.unit_price.toLocaleString()}` : name}>
                              <p className="font-semibold text-slate-800 compact:max-w-[17rem] compact:truncate">
                                <Link href={`/items?open=${s.product_id}`} className="hover:underline">{name}</Link>
                                {refundBadge(s, t) && (
                                  <span className={`ml-1.5 whitespace-nowrap rounded-full border px-1.5 py-px align-middle text-[11px] font-semibold ${s.refund_of ? "border-red-200 bg-red-50 text-red-600" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                                    {refundBadge(s, t)}
                                  </span>
                                )}
                              </p>
                              {fin && costPrice != null && (
                                <p className="text-[11px] text-slate-400 mt-0.5 compact:hidden">
                                  cost {costPrice.toLocaleString()} · sell {s.unit_price.toLocaleString()}
                                </p>
                              )}
                            </div>
                          : <span className="text-slate-400 text-xs">{t("sales.unknown_product")}</span>;
                      })()}
                    </td>
                    {isCar && <td className="px-3 py-2 whitespace-nowrap text-xs font-medium text-slate-700">{plateOf[s.product_id] || <span className="text-slate-300">-</span>}</td>}
                    <td className="px-3 py-2">
                      {customer
                        ? <div className="compact:flex compact:items-baseline compact:gap-1.5" title={customer.name}><Link href={`/partners?open=${customer.id}`} className="block font-medium text-slate-700 hover:underline compact:max-w-[9rem] compact:truncate">{customer.name}</Link>{customer.phone && <p className="text-xs text-slate-400 whitespace-nowrap">{customer.phone}</p>}</div>
                        : <span className="text-slate-400 text-xs italic">-</span>}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {paymentBadge(s.payment_method, t)}
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-700 tabular-nums">{s.quantity}</td>
                    <td className="px-3 py-2 text-slate-600 tabular-nums">{s.unit_price.toLocaleString()}</td>
                    <td className={`px-3 py-2 font-semibold tabular-nums ${s.refund_of ? "text-red-600" : "text-slate-800"}`}>{s.total_amount.toLocaleString()}</td>
                    {isCar && (() => {
                      const { paid, balance } = salePaid(s);
                      return <>
                        <td className={`px-3 py-2 font-semibold tabular-nums ${(paid ?? 0) < 0 ? "text-red-600" : "text-green-700"}`}>{paid?.toLocaleString() ?? <span className="text-slate-300">-</span>}</td>
                        <td className={`px-3 py-2 font-semibold tabular-nums ${balance ? "text-amber-600" : "text-slate-500"}`}>{balance?.toLocaleString() ?? <span className="text-slate-300">-</span>}</td>
                      </>;
                    })()}
                    {ebmCfg?.enabled && (() => {
                      const e = ebmBySale[s.id];
                      // Refunds, and sales refunded before RRA had them, aren't sent to RRA.
                      if (!e && (s.refund_of || s.refunded_quantity)) return <td className="px-3 py-2 text-slate-300">-</td>;
                      const [label, cls] = !e ? [t("ebmbar.chip_unsigned"), "border-amber-200 bg-amber-50 text-amber-700"]
                        : e.refunded ? [t("ebmbar.chip_refunded"), "border-slate-200 bg-slate-50 text-slate-500"]
                        : e.status === "signed" ? [`NS ${e.invoice_no}`, "border-green-200 bg-green-50 text-green-700"]
                        : [t("ebmbar.chip_unsigned"), "border-red-200 bg-red-50 text-red-600"];
                      // Signed: print an RRA copy. Not signed: send it to RRA now.
                      const signed = e?.status === "signed" && !e.refunded;
                      const canSend = !signed && !e?.refunded && ebmCfg.ready;
                      const tip = signed ? t("ebm.print_copy") : canSend ? t(e ? "ebm.send_again" : "ebm.send") : undefined;
                      return (
                        <td className="px-3 py-2">
                          {tip ? (
                            <button title={tip} aria-label={`${label} · ${tip}`} disabled={ebmBusy}
                              onClick={() => signed ? void printReceiptPopup([s], "receipt", true) : void ebmAction(s, "send")}
                              className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold transition hover:shadow-sm hover:brightness-95 disabled:opacity-50 ${cls}`}>
                              {label}
                            </button>
                          ) : <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{label}</span>}
                        </td>
                      );
                    })()}
                    {prof && <td className={`px-3 py-2 tabular-nums whitespace-nowrap ${isProfit ? "text-slate-900" : "text-red-600"}`}>
                      <span className="font-semibold">{isProfit ? "+" : ""}{(s.profit || 0).toLocaleString()}</span>
                      {s.total_amount > 0 && (
                        <span className="block text-[11px] font-normal opacity-60 compact:ml-1 compact:inline">
                          {Math.round(((s.profit || 0) / s.total_amount) * 100)}% {t("sales.margin_suffix")}
                        </span>
                      )}
                    </td>}
                    <td className="px-3 py-2 text-slate-400 text-xs max-w-28 truncate" title={(s.refund_of ? refundWhy(s, t) : s.notes) || undefined}>{(s.refund_of ? refundWhy(s, t) : s.notes) || <span className="text-slate-200">-</span>}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="relative">
                          <button onClick={(e) => {
                              const r = e.currentTarget.getBoundingClientRect(), z = pageZoom();
                              setPrintAt({ top: (r.bottom + 4) / z, right: (window.innerWidth - r.right) / z });
                              setPrintMenu(printMenu === s.id ? null : s.id);
                            }} title={t("common.print")}
                            aria-haspopup="menu" aria-expanded={printMenu === s.id}
                            className="relative p-1.5 compact:p-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-500 transition">
                            <Printer size={14} />
                            {ebmCfg?.enabled && ebmBySale[s.id] && (
                              <span title={t(`ebm.badge_${ebmBySale[s.id].refunded ? "refunded" : ebmBySale[s.id].status}`)}
                                className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-white ${ebmBySale[s.id].refunded ? "bg-slate-400" : ebmBySale[s.id].status === "signed" ? "bg-green-500" : "bg-amber-500"}`} />
                            )}
                          </button>
                          {printMenu === s.id && (
                            <span role="menu" style={{ top: printAt.top, right: printAt.right }}
                              className="fixed z-[90] flex w-36 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-left shadow-lg">
                              <button role="menuitem" onClick={() => { setPrintMenu(null); printReceiptPopup([s], "receipt", true); }}
                                className="flex !justify-start items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                                <ReceiptText size={13} /> {t("print.receipt")}
                              </button>
                              <button role="menuitem" onClick={() => { setPrintMenu(null); printReceiptPopup([s], "a4", true); }}
                                className="flex !justify-start items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                                <FileText size={13} /> {t("print.a4")}
                              </button>
                              {ebmCfg?.enabled && (() => {
                                const e = ebmBySale[s.id];
                                const item = (label: string, icon: React.ReactNode, act: "send" | "refund" | "discard", danger = false) => (
                                  <button role="menuitem" disabled={ebmBusy} onClick={() => { setPrintMenu(null); void ebmAction(s, act); }}
                                    className={`flex !justify-start items-center gap-2 px-3 py-2 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 ${danger ? "text-red-600" : "text-slate-700"}`}>
                                    {icon} {label}
                                  </button>
                                );
                                return (
                                  <span className="border-t border-slate-100">
                                    {(!e || e.status !== "signed") && !s.refund_of && !s.refunded_quantity && ebmCfg.ready && item(t(e ? "ebm.send_again" : "ebm.send"), <Landmark size={13} />, "send")}
                                    {e && e.status === "failed" && item(t("ebm.discard"), <Trash2 size={13} />, "discard", true)}
                                    {e && e.status === "signed" && !e.refunded && item(t("ebm.refund"), <Undo2 size={13} />, "refund", true)}
                                  </span>
                                );
                              })()}
                            </span>
                          )}
                        </span>
                        {(() => {
                          // A sale RRA has (signed, waiting or refused) can't change until it's
                          // refunded or the refused receipt is discarded — the server says 409.
                          const e = ebmCfg?.enabled ? ebmBySale[s.id] : undefined;
                          if (e && !e.refunded) return (
                            <span title={t(e.status === "failed" ? "ebm.locked_failed" : "ebm.locked_hint")}
                              aria-label={t(e.status === "failed" ? "ebm.locked_failed" : "ebm.locked_hint")}
                              className="p-1.5 compact:p-1 rounded-lg text-slate-400 bg-slate-50 cursor-help">
                              <Lock size={14} />
                            </span>
                          );
                          // A recorded sale is never changed or deleted, only refunded.
                          return <>
                            {mayRefund && leftToRefund(s) > 0 && (
                              <button onClick={() => setRefundSale(s)} title={t("refund.title")} aria-label={t("refund.title")}
                                className="p-1.5 compact:p-1 rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 transition">
                                <Undo2 size={14} />
                              </button>
                            )}
                          </>;
                        })()}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length > 1 && (() => {
                const fRev = filtered.reduce((s, x) => s + x.total_amount, 0);
                const fProfit = filtered.reduce((s, x) => s + (x.profit || 0), 0);
                const fMargin = fRev > 0 ? (fProfit / fRev) * 100 : 0;
                return (
                  <tr className="bg-slate-50 border-t-2 border-slate-200 text-xs font-semibold text-slate-500">
                    <td className="px-4 py-2" colSpan={isCar ? 7 : 6}>{t("sales.subtotal_label")} · {filtered.length} {t("sales.sales_word")}</td>
                    <td className="px-4 py-2 tabular-nums text-slate-700">{fRev.toLocaleString()}</td>
                    {isCar && <>
                      <td className="px-4 py-2 tabular-nums text-green-700">{filtered.reduce((n, x) => n + (salePaid(x).paid ?? 0), 0).toLocaleString()}</td>
                      <td className="px-4 py-2 tabular-nums text-amber-600">{filtered.reduce((n, x) => n + (salePaid(x).balance ?? 0), 0).toLocaleString()}</td>
                    </>}
                    {ebmCfg?.enabled && <td />}
                    {prof &&<td className={`px-4 py-2 tabular-nums ${fProfit >= 0 ? "text-slate-900" : "text-red-600"}`}>
                      {fProfit >= 0 ? "+" : ""}{fProfit.toLocaleString()}
                      <span className="block text-[11px] font-normal opacity-70">{fMargin.toFixed(1)}% {t("sales.margin_suffix")}</span>
                    </td>}
                    <td colSpan={2} />
                  </tr>
                );
              })()}
            </tbody>
          </table>
          </div></div>

          {filtered.length === 0 && booked.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400">
              <div className="p-4 bg-slate-100 rounded-2xl mb-3"><ShoppingBag size={32} className="opacity-40" /></div>
              <p className="font-medium text-slate-500 text-sm">{t("sales.no_sales")}</p>
              {!search && filter === "all" && !hasDateFilter && (
                <button onClick={() => openCreateModal()} className="mt-4 flex items-center gap-1.5 text-white text-sm font-semibold px-4 py-2 rounded-lg transition hover:opacity-90" style={{ background: "#0a66c2" }}>
                  <Plus size={14} /> {t("sales.add")}
                </button>
              )}
            </div>
          )}

          <Pagination page={page} totalPages={totalPages} total={salesTotal}
            pageSize={pageSize} pageSizes={PAGE_SIZES} onPage={setPage} onPageSize={setPageSize} />
        </div>

        {/* DEBTS SECTION */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="flex justify-between items-center px-5 py-4 compact:px-3 compact:py-1.5 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="p-2 compact:p-1 bg-amber-50 rounded-lg"><AlertCircle size={17} className="text-amber-500" /></div>
              <div>
                <h2 className="text-sm font-semibold text-slate-800">{t("sales.debts_tracker")}</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {pendingDebts.length} {t("common.pending")} ·{" "}
                  <span className="text-amber-600 font-semibold">{debtsTotalOutstanding.toLocaleString()} {currency}</span> {t("sales.outstanding").toLowerCase()}
                </p>
              </div>
            </div>
            <button
              onClick={() => { setEditingDebt(null); setDebtForm({ debtor_name: "", phone: "", amount_owed: "", amount_paid: "0", notes: "" }); setShowDebtModal(true); }}
              className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg text-white transition hover:opacity-90"
              style={{ background: "#0a66c2" }}
            >
              <Plus size={13} /> {t("sales.add_debt")}
            </button>
          </div>

          {debtsLoading ? (
            <div className="px-5 py-8 text-center text-xs text-slate-400">{t("sales.loading_debts")}</div>
          ) : debts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-400">
              <CheckCircle2 size={32} className="mb-2 text-slate-300" />
              <p className="text-sm font-medium text-slate-500">{t("sales.no_debts")}</p>
            </div>
          ) : (
            <div className="hgv-rows"><div className="overflow-x-auto"><table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  {[t("sales.col_date"), t("sales.col_customer"), t("common.phone"), t("sales.owed_label"), t("sales.paid_label"), t("sales.balance_label"), t("common.notes"), ""].map((h, n) => (
                    <th key={n} data-primary={n === 1 || undefined} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-400 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {debts.map((d) => (
                  <tr key={d.id} className={`hover:bg-slate-50/60 ${d.is_paid ? "opacity-60" : ""}`}>
                    <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-600">{d.created_at ? toDateStr(new Date(d.created_at)) : "-"}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800">{d.debtor_name}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-500">{d.phone || "-"}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-700">{d.amount_owed.toLocaleString()}</td>
                    <td className="px-3 py-2 tabular-nums text-green-700">{d.amount_paid.toLocaleString()}</td>
                    <td className="px-3 py-2 tabular-nums font-semibold">
                      {d.is_paid ? <span className="text-slate-500">{t("sales.paid_badge")}</span> : <span className="text-amber-600">{(d.amount_owed - d.amount_paid).toLocaleString()}</span>}
                    </td>
                    <td className="px-3 py-2 max-w-44 truncate text-xs text-slate-400" title={d.notes || undefined}>{d.notes || "-"}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1">
                        {!d.is_paid && (
                          <button onClick={() => { setShowPayModal(d); setPaymentAmount(""); }} disabled={payingDebtId === d.id}
                            className="flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#EBF2FD] px-2 py-1 text-xs font-semibold text-[#0a66c2] transition hover:bg-[#D5E8FB] disabled:opacity-40">
                            <Wallet size={12} /> {t("sales.record_payment")}
                          </button>
                        )}
                        <button title={t("common.edit")} aria-label={t("common.edit")}
                          onClick={() => { setEditingDebt(d); setDebtForm({ debtor_name: d.debtor_name, phone: d.phone || "", amount_owed: String(d.amount_owed), amount_paid: String(d.amount_paid), notes: d.notes || "" }); setShowDebtModal(true); }}
                          className="p-1.5 compact:p-1 rounded-lg text-slate-500 hover:bg-slate-100 transition"><Pencil size={13} /></button>
                        <button title={t("common.delete")} aria-label={t("common.delete")} onClick={() => deleteDebt(d.id)} disabled={deletingDebtId === d.id}
                          className="p-1.5 compact:p-1 rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 transition disabled:opacity-40"><Trash2 size={13} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div></div>
          )}
        </div>

        </div>

        {/* CREATE MODAL */}
        {showModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col max-h-[90dvh]"
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !submitting) { e.preventDefault(); submitForm(); } }}>
              <div className="flex justify-between items-center px-6 py-4 border-b border-slate-100 shrink-0">
                <div>
                  <h2 className="text-base font-semibold text-slate-800">{t("sales.add_title")}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">{t("sales.add_items_subtitle")}</p>
                </div>
                <button onClick={closeModal} className="p-2 rounded-lg hover:bg-slate-100 text-slate-400 transition"><X size={17} /></button>
              </div>

              <div className="px-6 py-4 overflow-y-auto flex-1">

                {/* Line items */}
                <div className="border border-slate-200 rounded-xl overflow-hidden mb-4">
                  <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex justify-between items-center">
                    <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">{t("nav.items")}</span>
                    <button onClick={addLine}
                      className="flex items-center gap-1 text-xs font-semibold text-[#0a66c2] bg-[#EBF2FD] hover:bg-[#D5E8FB] px-2.5 py-1 rounded-lg transition">
                      <Plus size={12} /> {t("items.add")}
                    </button>
                  </div>

                  <div className="hidden sm:grid grid-cols-[2fr_80px_100px_90px_32px] gap-2 px-4 py-2 bg-slate-50 border-b border-slate-100 text-[11px] font-semibold uppercase text-slate-400 tracking-wide">
                    <span>{t("sales.product")}</span><span className="text-center">{t("sales.col_qty")}</span><span className="text-center">{t("sales.unit_price")}</span><span className="text-right">{t("proforma.subtotal")}</span><span />
                  </div>

                  <div className="divide-y divide-slate-100">
                    {lineItems.map((line, idx) => {
                      const p = productMap[line.product_id];
                      const subtotal = line.quantity * line.unit_price;
                      const profit = prof && p && p.cost_price != null ? (line.unit_price - p.cost_price) * line.quantity : 0;
                      return (
                        <div key={line.id} className="px-3 py-2">
                          {/* Phone: product on its own row, then qty · price · total. */}
                          <div className="grid grid-cols-[64px_1fr_1fr_32px] sm:grid-cols-[2fr_80px_100px_90px_32px] gap-2 items-center">
                            <ProductPicker
                              className={line.product_id ? "col-span-4 sm:col-span-1" : "col-span-4 sm:col-span-5"}
                              selected={p}
                              onSelect={(prod) => setLineProduct(line.id, prod)}
                              disableOutOfStock
                              rentedUntil={isCar ? rentedCars : undefined}
                              autoOpen={idx === 0 && autoPick}
                            />
                            {/* An empty line is just the search box until a product is picked. */}
                            {line.product_id && <>
                            <AmountInput min="1" max={p?.quantity} value={line.quantity} aria-label={t("sales.col_qty")}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => setLineQty(line.id, Number(e.target.value), p?.quantity)}
                              className="border border-slate-200 text-gray-800 rounded-lg px-2 py-1.5 text-sm text-center focus:outline-none focus:ring-2 focus:ring-[#0a66c2]/30 focus:border-[#0a66c2] transition w-full" />
                            <AmountInput min="0" value={line.unit_price} aria-label={t("sales.unit_price")}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => setLinePrice(line.id, Number(e.target.value))}
                              className="border border-slate-200 text-gray-800 rounded-lg px-2 py-1.5 text-sm text-center focus:outline-none focus:ring-2 focus:ring-[#0a66c2]/30 focus:border-[#0a66c2] transition w-full" />
                            <div className="text-right">
                              <p className="font-semibold text-slate-800 text-sm tabular-nums">{subtotal.toLocaleString()}</p>
                              {prof && p && <p className={`text-xs tabular-nums ${profit >= 0 ? "text-slate-900" : "text-red-600"}`}>
                                {profit >= 0 ? "+" : ""}{profit.toLocaleString()}
                              </p>}
                            </div>
                            <button onClick={() => removeLine(line.id)} disabled={lineItems.length === 1 || !line.product_id} aria-label={t("common.delete")}
                              className="p-1 rounded-lg hover:bg-red-50 text-slate-300 hover:text-red-400 transition disabled:opacity-20">
                              <X size={14} />
                            </button>
                            </>}
                          </div>
                          {p && (
                            <div className="flex gap-3 mt-1.5 text-[11px] text-slate-400">
                              {fin && p.cost_price != null && <span>{t("items.col_cost")}: <span className="font-medium">{p.cost_price.toLocaleString()}</span></span>}
                              <span>{t("items.col_selling")}: <span className="font-medium text-slate-900">{p.selling_price.toLocaleString()}</span></span>
                              <span className={p.quantity <= lowStock ? "text-amber-500 font-medium" : ""}>{t("sales.stock_label")}: {p.quantity}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex justify-end gap-6">
                    <div className="text-right">
                      <p className="text-[11px] text-slate-400 uppercase tracking-wide">{t("proforma.grand_total")}</p>
                      <p className="font-bold text-lg text-slate-800 tabular-nums">{createGrandTotal.toLocaleString()} <span className="text-xs font-normal text-slate-400">{currency}</span></p>
                    </div>
                    {prof && <div className="text-right">
                      <p className="text-[11px] text-slate-400 uppercase tracking-wide">{t("sales.est_profit")}</p>
                      <p className={`font-bold text-lg tabular-nums ${createGrandProfit >= 0 ? "text-slate-900" : "text-red-600"}`}>
                        {createGrandProfit >= 0 ? "+" : ""}{createGrandProfit.toLocaleString()}
                      </p>
                    </div>}
                  </div>
                </div>
                {/* Car companies: the buyer, all four details required */}
                {isCar && (
                  <div className="mb-4 rounded-xl border border-slate-200 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">{t("sales.buyer_title")} <span className="text-red-500">*</span></p>
                        <p className="text-xs text-slate-500">{t("sales.buyer_hint")}</p>
                      </div>
                      <select className={`${inputCls} sm:max-w-[280px] ${buyerTried && !buyerCustomer ? "border-red-400 ring-2 ring-red-200" : ""}`}
                        value={saleCustomer} onChange={(e) => setSaleCustomerAndDebtor(e.target.value)} aria-label={t("buyer.customer")}>
                        <option value="" disabled>{t(customers.length ? "buyer.pick_placeholder" : "buyer.none")}</option>
                        {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
                      </select>
                    </div>
                    <p className="mb-3 text-xs text-slate-500">
                      {t("buyer.only_saved")}{" "}
                      <Link href="/partners" target="_blank" className="font-semibold text-[#0a66c2] hover:underline">{t("buyer.add_link")}</Link>
                    </p>
                    {buyerCustomer && (
                      <dl className="grid gap-3 sm:grid-cols-2">
                        {([
                          ["name", t("sales.buyer_full_name")],
                          ["phone", t("sales.buyer_phone")],
                          ["id_number", t("sales.buyer_id")],
                          ["address", t("sales.buyer_address")],
                        ] as const).map(([key, label]) => (
                          <div key={key}>
                            <dt className="block text-xs font-medium text-gray-600 mb-1">{label}</dt>
                            <dd className={`truncate rounded-lg border px-3 py-2 text-sm ${buyer[key].trim() ? "border-slate-200 bg-slate-50 text-gray-800" : "border-red-300 bg-red-50 text-red-600"}`}>
                              {buyer[key].trim() || t("buyer.missing")}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {buyerIncomplete && <p className="mt-2 text-xs font-semibold text-red-600">{t("buyer.incomplete_sale")}</p>}
                  </div>
                )}

                {/* Payment Method */}
                <div className="mb-4 p-4 bg-slate-50 rounded-xl border border-slate-200">
                  <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide mb-2.5">
                    {t("sales.payment_method")}
                  </label>
                  <div className="flex flex-wrap gap-2 mb-3">
                    {PAYMENT_METHODS.map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() => {
                          setPaymentMethod(m.value); setAmountSent("");
                          // On credit, the chosen customer is the debtor — no retyping.
                          const c = customers.find((x) => x.id === saleCustomer);
                          setDebtorName(m.value === "debt" && c ? c.name : "");
                          setDebtorPhone(m.value === "debt" && c ? c.phone || "" : "");
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                          paymentMethod === m.value
                            ? m.color + " ring-2 ring-offset-1 ring-current"
                            : "bg-white text-slate-500 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        {t(m.labelKey)}
                      </button>
                    ))}
                  </div>

                  {/* Car companies: part of the agreed price may be paid today, the rest later. */}
                  {isCar && paymentMethod !== "debt" && (
                    <div>
                      <label htmlFor="paid-now" className="block text-xs font-medium text-gray-600 mb-1">
                        {t("sales.paid_now")} <span className="text-slate-400 font-normal">{t("sales.paid_now_hint")}</span>
                      </label>
                      <div className="flex items-center gap-3">
                        <AmountInput
                          id="paid-now" min="0" max={createGrandTotal} placeholder="0" inputMode="numeric"
                          className={`${inputCls} ${carPaid > createGrandTotal ? "border-red-400 ring-2 ring-red-200" : ""}`}
                          value={paidTouched ? paidNow : String(createGrandTotal || "")}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => { setPaidTouched(true); setPaidNow(e.target.value); }}
                        />
                        {createGrandTotal > 0 && (
                          <button type="button" onClick={() => { setPaidTouched(false); setPaidNow(""); }}
                            className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50 transition whitespace-nowrap">
                            {t("sales.full_amount")}
                          </button>
                        )}
                      </div>
                      {carPaid > createGrandTotal && <p className="mt-1 text-xs font-semibold text-red-600">{t("sales.paid_over")}</p>}
                    </div>
                  )}
                  {isCar && createGrandTotal > 0 && (
                    <CarPaySummary total={createGrandTotal} paid={Math.min(carPaid, createGrandTotal)} left={carRemaining} currency={currency} t={t} />
                  )}

                  {!isCar && paymentMethod !== "debt" && (
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">
                        {t("sales.amount_sent")} <span className="text-slate-400 font-normal">{t("sales.amount_sent_hint")}</span>
                      </label>
                      <div className="flex items-center gap-3">
                        <AmountInput
                          min="0" placeholder="0"
                          className={inputCls}
                          value={amountSent}
                          onChange={(e) => setAmountSent(e.target.value)}
                        />
                        {createGrandTotal > 0 && (
                          <button type="button" onClick={() => setAmountSent(String(createGrandTotal))}
                            className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50 transition whitespace-nowrap">
                            {t("sales.exact_amount")}
                          </button>
                        )}
                        {changeAmount > 0 && (
                          <div className="shrink-0 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm whitespace-nowrap">
                            {t("sales.change_label")}: <span className="font-bold text-slate-900">{changeAmount.toLocaleString()} {currency}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {!isCar && paymentMethod === "debt" && (
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-gray-600 mb-1">
                          {t("sales.debtor_name")} <span className="text-red-400">*</span>
                        </label>
                        {/* Car companies: the debtor is the buyer, as saved in Customers. */}
                        <input
                          className={`${inputCls} ${isCar ? "bg-slate-50 text-slate-600" : ""}`} placeholder={t("sales.debtor_name_placeholder")}
                          value={isCar ? buyer.name : debtorName} readOnly={isCar} onChange={(e) => setDebtorName(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-600 mb-1">{t("sales.phone_optional")}</label>
                        <input
                          className={`${inputCls} ${isCar ? "bg-slate-50 text-slate-600" : ""}`} placeholder="+250 7XX XXX XXX"
                          value={isCar ? buyer.phone : debtorPhone} readOnly={isCar} onChange={(e) => setDebtorPhone(e.target.value)}
                        />
                      </div>
                      <div className="sm:col-span-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-700">
                        &#9888; {t("sales.debt_warning")}
                      </div>
                    </div>
                  )}
                </div>

                {/* Customer + Notes */}
                <div className={`grid gap-4 mb-4 ${isCar ? "" : "md:grid-cols-2"}`}>
                  {!isCar && <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1.5">{t("sales.customer")}</label>
                    <select className={inputCls} value={saleCustomer} onChange={(e) => setSaleCustomerAndDebtor(e.target.value)}>
                      <option value="">{t("sales.walkin_customer")}</option>
                      {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
                    </select>
                  </div>}
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1.5">{t("common.notes")}</label>
                    <input className={inputCls} placeholder={t("sales.note_placeholder")}
                      value={saleNotes} onChange={(e) => setSaleNotes(e.target.value)} />
                  </div>
                </div>

              </div>

              <div className="flex justify-between items-center gap-2.5 px-6 py-4 border-t border-slate-100 shrink-0">
                <span className="hidden text-xs text-slate-400 sm:inline">{t("sales.shortcut_hint")}</span>
                <div className="flex gap-2.5">
                  <button onClick={closeModal} className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition">{t("common.cancel")}</button>
                  <button onClick={submitForm} disabled={submitting}
                    className="px-5 py-2 rounded-lg text-white text-sm font-semibold transition disabled:opacity-60 hover:opacity-90" style={{ background: "#0a66c2" }}>
                    {submitting ? t("common.saving") : `${t("sales.add")}${createGrandTotal > 0 ? ` · ${createGrandTotal.toLocaleString()} ${currency}` : ""}`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* DEBT ADD/EDIT MODAL */}
        {showDebtModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl">
              <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100">
                <h2 className="text-sm font-semibold text-slate-800">{editingDebt ? t("sales.edit_debt") : t("sales.add_debt")}</h2>
                <button onClick={() => { setShowDebtModal(false); setEditingDebt(null); }} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 transition"><X size={16} /></button>
              </div>
              <div className="px-5 py-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">{t("sales.debtor_name")} <span className="text-red-400">*</span></label>
                  <input className={inputCls} placeholder={t("sales.debtor_name_placeholder")}
                    value={debtForm.debtor_name} onChange={(e) => setDebtForm({ ...debtForm, debtor_name: e.target.value })} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">{t("common.phone")}</label>
                  <input className={inputCls} placeholder="+250 7XX XXX XXX"
                    value={debtForm.phone} onChange={(e) => setDebtForm({ ...debtForm, phone: e.target.value })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t("sales.amount_owed")} <span className="text-red-400">*</span></label>
                    <AmountInput min="0" className={inputCls} placeholder="0"
                      value={debtForm.amount_owed} onChange={(e) => setDebtForm({ ...debtForm, amount_owed: e.target.value })} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t("sales.amount_paid_so_far")}</label>
                    <AmountInput min="0" className={inputCls} placeholder="0"
                      value={debtForm.amount_paid} onChange={(e) => setDebtForm({ ...debtForm, amount_paid: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">{t("common.notes")}</label>
                  <input className={inputCls} placeholder={t("common.optional")}
                    value={debtForm.notes} onChange={(e) => setDebtForm({ ...debtForm, notes: e.target.value })} />
                </div>
              </div>
              <div className="flex justify-end gap-2.5 px-5 py-4 border-t border-slate-100">
                <button onClick={() => { setShowDebtModal(false); setEditingDebt(null); }} className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition">{t("common.cancel")}</button>
                <button onClick={submitDebt} disabled={debtSubmitting}
                  className="px-5 py-2 rounded-lg text-white text-sm font-semibold transition disabled:opacity-60 hover:opacity-90" style={{ background: "#0a66c2" }}>
                  {debtSubmitting ? t("common.saving") : (editingDebt ? t("common.save") : t("sales.add_debt"))}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* RECORD PAYMENT MODAL */}
        {showPayModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl">
              <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100">
                <h2 className="text-sm font-semibold text-slate-800">{t("sales.record_payment")}</h2>
                <button onClick={() => setShowPayModal(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 transition"><X size={16} /></button>
              </div>
              <div className="px-5 py-4">
                <p className="text-xs text-slate-500 mb-3">
                  <span className="font-semibold text-slate-700">{showPayModal.debtor_name}</span> {t("sales.owes_word")}{" "}
                  <span className="font-bold text-amber-600">{showPayModal.balance.toLocaleString()} {currency}</span>
                </p>
                <label className="block text-xs font-medium text-gray-600 mb-1">{t("sales.amount_paying_now")} <span className="text-red-400">*</span></label>
                <AmountInput
                  min="0" max={showPayModal.balance}
                  className={inputCls} placeholder="0" autoFocus
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                />
                {paymentAmount && Number(paymentAmount) >= showPayModal.balance && (
                  <p className="mt-2 text-xs text-green-600 font-medium">{t("sales.fully_settle")}</p>
                )}
              </div>
              <div className="flex justify-end gap-2.5 px-5 py-4 border-t border-slate-100">
                <button onClick={() => setShowPayModal(null)} className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition">{t("common.cancel")}</button>
                <button onClick={recordPayment} disabled={!paymentAmount || payingDebtId === showPayModal.id}
                  className="px-5 py-2 rounded-lg text-white text-sm font-semibold transition disabled:opacity-60 hover:opacity-90" style={{ background: "#0a66c2" }}>
                  {payingDebtId === showPayModal.id ? t("common.saving") : t("sales.confirm_payment")}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* RECEIPT PREVIEW MODAL */}
        {showReports && <EbmReportsPanel onClose={() => setShowReports(false)} />}

        {refundSale && (
          <RefundDialog sale={refundSale} currency={currency} onClose={() => setRefundSale(null)}
            onDone={() => { setRefundSale(null); void loadData(true); void loadDebts(); }} />
        )}

        {refundFor && (
          <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/40 p-4" onClick={() => !ebmBusy && setRefundFor(null)}>
            <div role="dialog" aria-modal="true" aria-label={t("ebm.refund")} onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
              <h3 className="text-sm font-semibold text-slate-800">{t("ebm.refund")}</h3>
              <p className="mt-1 text-xs text-slate-500">{t("ebm.refund_hint")}</p>
              <label className="mt-3 block text-xs font-medium text-slate-600">{t("ebm.refund_reason")}
                <select value={refundReason} onChange={(e) => setRefundReason(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#0a66c2]">
                  {Object.entries(ebmCodes?.refund_reasons || { "06": "Refund" }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="mt-3 block text-xs font-medium text-slate-600">{t("ebm.refund_note")}
                <textarea value={refundNote} onChange={(e) => setRefundNote(e.target.value)} maxLength={500} rows={2}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#0a66c2]" />
              </label>
              <label className="mt-3 block text-xs font-medium text-slate-600">{t("ebm.refund_recipient")}
                <input value={refundRecipient} onChange={(e) => setRefundRecipient(e.target.value)} maxLength={100}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#0a66c2]" />
              </label>
              <div className="mt-4 flex justify-end gap-2">
                <button onClick={() => setRefundFor(null)} disabled={ebmBusy}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">{t("common.cancel")}</button>
                <button onClick={() => void confirmRefund()} disabled={ebmBusy}
                  className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                  {ebmBusy && <Spinner size={12} />} {t("ebm.refund_confirm")}
                </button>
              </div>
            </div>
          </div>
        )}

        {receipts.length > 0 && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
              <div className="flex justify-between items-center px-5 py-3 border-b border-slate-100">
                <div className="flex items-center gap-2 text-slate-700">
                  <ReceiptText size={15} />
                  <span className="font-semibold text-sm">{t("sales.receipt_preview_title")}</span>
                </div>
                <button onClick={() => setReceipts([])} className="text-slate-400 hover:text-slate-600 transition"><X size={16} /></button>
              </div>

              <div className="px-6 py-5 font-mono text-sm bg-white max-h-96 overflow-y-auto">
                <div className="text-center mb-4">
                  <p className="font-bold text-base text-slate-900 uppercase tracking-widest">{shop?.name || shopName}</p>
                  {formatPublicAddress(shop?.address) && <p className="text-xs text-slate-500 mt-0.5">{formatPublicAddress(shop?.address)}</p>}
                  {shop?.phone && <p className="text-xs text-slate-500 mt-0.5">{shop.phone}</p>}
                  <p className="text-xs text-slate-400 mt-0.5 uppercase tracking-wider">{t("sales.receipt_title")}</p>
                </div>
                <div className="border-t border-dashed border-slate-300 my-3" />
                <div className="space-y-1.5 text-xs text-slate-600 mb-3">
                  <div className="flex justify-between">
                    <span className="text-slate-400">{t("sales.receipt_no")}</span>
                    <span className="font-semibold">{receiptEbm?.status === "signed" ? receiptEbm.invoice_no : receipts[0]?.id?.slice(0, 8)?.toUpperCase()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">{t("common.date")}</span>
                    <span>{receipts[0]?.created_at ? new Date(receipts[0].created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
                  </div>
                  {receipts[0]?.customer_id && customerMap[receipts[0].customer_id] && (
                    <div className="flex justify-between">
                      <span className="text-slate-400">{t("sales.col_customer")}</span>
                      <span className="font-medium">{customerMap[receipts[0].customer_id].name}</span>
                    </div>
                  )}
                  {receipts[0]?.payment_method && (
                    <div className="flex justify-between">
                      <span className="text-slate-400">{t("sales.payment")}</span>
                      <span className="font-semibold uppercase">{receipts[0].payment_method}</span>
                    </div>
                  )}
                </div>
                <div className="border-t border-dashed border-slate-300 my-3" />
                <div className="space-y-2 mb-3">
                  {receipts.map((s) => (
                    <div key={s.id}>
                      <p className="font-bold text-slate-800 text-xs">{s.product_name || t("sales.receipt_item")}</p>
                      <div className="flex justify-between text-xs text-slate-600 mt-0.5">
                        <span>{s.quantity} × {s.unit_price.toLocaleString()} {currency}</span>
                        <span className="font-semibold">{s.total_amount.toLocaleString()} {currency}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="border-t border-slate-300 my-3" />
                <div className="flex justify-between font-bold text-base text-slate-900">
                  <span>{t("common.total")}</span>
                  <span>{receipts.reduce((s, x) => s + x.total_amount, 0).toLocaleString()} {currency}</span>
                </div>
                {(() => {
                  const m = receiptMoney(receipts);
                  if (m.paid <= 0) return null;
                  return (
                    <>
                      <div className="flex justify-between text-xs text-slate-600 mt-1.5">
                        <span>{t("sales.amount_paid")}</span>
                        <span>{m.paid.toLocaleString()} {currency}</span>
                      </div>
                      {m.change > 0 && (
                        <div className="flex justify-between text-xs text-slate-800 font-semibold mt-0.5">
                          <span>{t("sales.change_label")}</span>
                          <span>{m.change.toLocaleString()} {currency}</span>
                        </div>
                      )}
                      {m.left > 0 && (
                        <div className="flex justify-between text-sm text-[#7c3aed] font-bold mt-0.5">
                          <span>{t("sales.remaining")}</span>
                          <span>{m.left.toLocaleString()} {currency}</span>
                        </div>
                      )}
                    </>
                  );
                })()}
                {receipts[0]?.payment_method === "debt" && (
                  <div className="mt-2 text-xs text-amber-600 font-semibold text-center border border-amber-200 rounded-lg py-1">{t("sales.on_credit_amount_owed")}</div>
                )}
                <div className="border-t border-dashed border-slate-300 my-3" />
                <p className="text-center text-xs text-slate-400">{t("sales.thank_you")}</p>
              </div>

              {ebmCfg?.enabled && (
                <div className="flex items-center gap-2 border-t border-slate-100 px-3 py-2 text-xs">
                  <Landmark size={14} className="shrink-0 text-slate-400" />
                  {ebmBusy ? (
                    <span className="flex items-center gap-1.5 text-slate-500"><Spinner size={12} /> {t("ebm.sending")}</span>
                  ) : receiptEbm?.status === "signed" ? (
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-green-700">{t("ebm.signed")} · {receiptEbm.receipt_no}/{receiptEbm.total_receipt_no} {receiptEbm.label}</p>
                      <p className="mt-0.5 truncate font-mono text-[10.5px] text-slate-500" title={receiptEbm.signature_grouped}>
                        SDC {receiptEbm.sdc_id} · {receiptEbm.signature_grouped}
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-slate-500">
                        {t("ebmr.tax")}: {receiptEbm.total_tax.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · MRC {receiptEbm.mrc_no}
                      </p>
                    </div>
                  ) : (
                    <>
                      <span className={`min-w-0 flex-1 ${receiptEbm ? "text-red-600" : "text-slate-500"}`} title={receiptEbm?.error || undefined}>
                        {receiptEbm ? `${t("ebm.not_signed")} ${receiptEbm.error || ""}` : t("ebm.not_sent")}
                      </span>
                      {ebmCfg.ready && (
                        <button onClick={() => void sendToRra(receipts.map((r) => r.id), receiptEbm && receiptEbm.status !== "void" ? receiptEbm.id : undefined)}
                          className="shrink-0 rounded-lg border border-[#0a66c2] px-2 py-1 font-semibold text-[#0a66c2] hover:bg-[#EBF2FD]">
                          {t(receiptEbm ? "ebm.send_again" : "ebm.send")}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="flex gap-2 px-3 py-2 border-t border-slate-100 bg-slate-50">
                <button onClick={() => { setReceipts([]); openCreateModal(); }}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:bg-slate-100 transition">
                  {t("dash.new_sale")}
                </button>
                <button onClick={() => setReceipts([])}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:bg-slate-100 transition">
                  {t("common.close")}
                </button>
                <button onClick={() => printReceiptPopup(receipts, "a4")}
                  className="flex-1 px-3 py-2 rounded-lg border border-[#0a66c2] text-[#0a66c2] bg-white text-xs font-semibold transition flex items-center justify-center gap-1.5 hover:bg-[#EBF2FD]">
                  <FileText size={13} /> {t("print.a4")}
                </button>
                <button onClick={() => printReceiptPopup(receipts, "receipt")}
                  className="flex-1 px-3 py-2 rounded-lg text-white text-xs font-semibold transition flex items-center justify-center gap-1.5 hover:opacity-90" style={{ background: "#0a66c2" }}>
                  <Printer size={13} /> {t("print.receipt")}
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

