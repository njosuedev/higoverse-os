"use client";

import AmountInput from "@/app/components/ui/AmountInput";
import { useCovers } from "@/lib/covers";
import { useEffect, useState } from "react";
import RefundableChoice from "@/app/components/sales/RefundableChoice";
import { refundWord } from "@/lib/deposit-terms";
import { setDepositRefundable } from "@/lib/proforma-api";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, Car, CarFront, Clock, Download, FileDown, Pencil, ReceiptText, ShieldAlert, ShieldCheck, ShieldQuestion, ShoppingCart, UserCheck, UserPen, UserX, Wallet, X } from "lucide-react";
import { itemRequest } from "@/lib/product-api";
import { saleRequest } from "@/lib/sale-api";
import { loadCustomers, type Customer } from "@/lib/supplier-api";
import { useLanguage } from "@/lib/language-context";
import { useAuth } from "@/lib/auth-context";
import { useShopSettings } from "@/lib/shop-settings-context";
import { printVehicleProforma, printVehiclePartialInvoice } from "@/lib/vehicle-proforma";
import { downloadForSalePdf } from "@/lib/for-sale-pdf";
import { askConfirm, notify } from "@/lib/dialogs";
import {
  carTypeLabel, daysSince, depositSummary, parseAttributes, parseDeposits, stringifyAttributes, vehicleStatus,
  DEPOSIT_METHODS, PENALTY_RECHECK_DAYS, type Attributes, type Deposit,
} from "@/lib/business-layout";
import { EMPTY_RENTALS, type ActiveRental, type RentalsByCar } from "@/lib/rentals-now";
import Spinner from "@/app/components/ui/Spinner";
import ChangeBuyerForm from "./ChangeBuyerForm";

export interface Vehicle {
  id: string;
  name: string;
  selling_price: number;
  quantity: number;
  thumbnail?: string | null;
  attributes?: string | null;
}

interface Props {
  vehicles: Vehicle[];
  currency: string;
  onOpenGallery: (v: Vehicle) => void;
  onEdit: (v: Vehicle) => void;
  /** Stock in more cars of this model (opens the stock in form). */
  /** Called after a status/penalty change so the page can reload. */
  onChanged: () => void;
  /** Open this car's fines or pending form once it's shown (from a link). */
  autoForm?: { id: string; form: "fines" | "pending" } | null;
  /** Running and upcoming rentals by car (lib/rentals-now). */
  rentals?: RentalsByCar;
}

const today = () => new Date().toISOString().slice(0, 10);
const money = (n: number) => Number(n || 0).toLocaleString();

/** Re-read the vehicle and merge changes into its attributes, so a status
 *  update never overwrites details someone else just edited. Empty values
 *  remove a field. `changes` may be computed from the fresh attributes. */
async function patchAttributes(id: string, changes: Attributes | ((fresh: Attributes) => Attributes)) {
  const fresh = parseAttributes((await itemRequest(`/products/${id}`))?.data?.attributes);
  const merged = { ...fresh, ...(typeof changes === "function" ? changes(fresh) : changes) };
  await itemRequest(`/products/${id}`, { method: "PUT", body: JSON.stringify({ attributes: stringifyAttributes(merged) }) });
  return merged;
}

const CLEAR_PENDING: Attributes = {
  sale_status: "", buyer_name: "", buyer_phone: "", buyer_id_no: "", pending_since: "", pending_at: "", pending_note: "",
  buyer_customer_id: "", agreed_price: "", deposits: "",
};

/** Record the sale of a fully paid pending car to the customer it's reserved
 *  for, at the agreed price; sale-service takes it out of stock. The sale
 *  keeps the record the company holds on to: the car's plate and chassis and
 *  every deposit with its date and method. False when the reservation has no
 *  customer record (older ones): sell it by hand. */
async function sellPaidCar(v: Pick<Vehicle, "id" | "selling_price">, a: Attributes, t: (k: string) => string): Promise<boolean> {
  if (!a.buyer_customer_id) return false;
  const deposits = parseDeposits(a);
  // The sale carries one payment method: the one most of the money came by.
  const byMethod: Record<string, number> = {};
  deposits.forEach((d) => { byMethod[d.method] = (byMethod[d.method] ?? 0) + d.amount; });
  const method = Object.entries(byMethod).sort((x, y) => y[1] - x[1])[0]?.[0] ?? "cash";
  const { price } = depositSummary(a, v.selling_price);
  const paid = deposits.map((d) => `${d.date} ${money(d.amount)} ${t(`sales.pm_${d.method}`)}`).join("; ");
  const car = [a.plate_no && `${t("vehicle.plate_no")} ${a.plate_no}`, a.chassis_no && `${t("vehicle.chassis_no")} ${a.chassis_no}`].filter(Boolean).join(" · ");
  await saleRequest("/sales", {
    method: "POST",
    body: JSON.stringify({
      product_id: v.id, customer_id: a.buyer_customer_id, quantity: 1, unit_price: price,
      payment_method: method, amount_paid: price, notes: [`${t("vehicle.deposit_sale_note")}: ${paid}.`, car].filter(Boolean).join(" "),
    }),
  });
  return true;
}

export default function VehicleGrid({ vehicles, currency, onOpenGallery, onEdit, onChanged, autoForm, rentals = EMPTY_RENTALS }: Props) {
  // Sharp photos for the cards (the list's thumbnail is only 160 px).
  const covers = useCovers(vehicles.map((v) => v.id), 640);
  const { t } = useLanguage();
  const router = useRouter();
  const [pendingFor, setPendingFor] = useState<Vehicle | null>(null);
  const [depositFor, setDepositFor] = useState<Vehicle | null>(null);
  const [buyerFor, setBuyerFor] = useState<Vehicle | null>(null);
  const [penaltyFor, setPenaltyFor] = useState<Vehicle | null>(null);

  // A link asked for this car's form: open it once, as soon as the car is
  // listed (state adjusted during render, React's pattern for prop changes).
  const [handledForm, setHandledForm] = useState<string | null>(null);
  const formKey = autoForm ? `${autoForm.id}:${autoForm.form}` : null;
  if (autoForm && formKey !== handledForm) {
    const v = vehicles.find((x) => x.id === autoForm.id);
    if (v) {
      setHandledForm(formKey);
      const a = parseAttributes(v.attributes);
      if (autoForm.form === "fines") setPenaltyFor(v);
      else if (v.quantity > 0 && a.sale_status !== "pending") setPendingFor(v);
      else if (v.quantity > 0) setDepositFor(v);
    }
  }

  async function release(v: Vehicle) {
    const { paid } = depositSummary(parseAttributes(v.attributes), v.selling_price);
    const message = paid > 0
      ? `${t("vehicle.release_confirm")} ${t("vehicle.release_confirm_deposits")} ${money(paid)} ${currency}.`
      : t("vehicle.release_confirm");
    const ok = await askConfirm({ title: t("vehicle.release_title"), message, confirmLabel: t("vehicle.release"), danger: paid > 0 });
    if (!ok) return;
    try { await patchAttributes(v.id, CLEAR_PENDING); notify(t("vehicle.released"), "success"); onChanged(); }
    catch { notify(t("items.update_failed")); }
  }

  /** A paid-up car whose sale wasn't recorded yet (or failed): record it. */
  async function completeSale(v: Vehicle) {
    try {
      const a = parseAttributes((await itemRequest(`/products/${v.id}`))?.data?.attributes);
      if (!(await sellPaidCar(v, a, t))) {
        notify(t("vehicle.no_buyer_customer")); router.push(`/sales?new=1&product=${v.id}`); return;
      }
      notify(t("vehicle.paid_sold"), "success"); onChanged();
    } catch { notify(t("vehicle.sale_failed")); }
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {vehicles.map((v) => (
          <VehicleCard
            key={v.id}
            v={v}
            cover={covers[v.id]}
            currency={currency}
            onGallery={() => onOpenGallery(v)}
            onEdit={() => onEdit(v)}
            onPending={() => setPendingFor(v)}
            onDeposit={() => setDepositFor(v)}
            onCompleteSale={() => completeSale(v)}
            onRelease={() => release(v)}
            onChangeBuyer={() => setBuyerFor(v)}
            onPenalties={() => setPenaltyFor(v)}
            rental={rentals.now[v.id]}
            nextRental={rentals.next[v.id]}
          />
        ))}
      </div>
      {pendingFor && <PendingForm v={pendingFor} currency={currency} onClose={() => setPendingFor(null)} onSaved={() => { setPendingFor(null); onChanged(); }} />}
      {depositFor && <DepositForm v={depositFor} currency={currency} onClose={() => setDepositFor(null)}
        onSaved={() => { setDepositFor(null); onChanged(); }} onRefresh={onChanged}
        onSellByHand={() => { setDepositFor(null); onChanged(); router.push(`/sales?new=1&product=${depositFor.id}`); }} />}
      {buyerFor && <ChangeBuyerForm car={buyerFor} currency={currency} onClose={() => setBuyerFor(null)} onSaved={(car) => { setBuyerFor(null); setDepositFor({ ...buyerFor, ...car }); onChanged(); }} />}
      {penaltyFor && <PenaltyForm v={penaltyFor} onClose={() => setPenaltyFor(null)} onSaved={() => { setPenaltyFor(null); onChanged(); }} />}
    </>
  );
}

function VehicleCard({ v, cover, currency, onGallery, onEdit, onPending, onDeposit, onCompleteSale, onRelease, onChangeBuyer, onPenalties, rental, nextRental }: {
  v: Vehicle; cover?: string; currency: string;
  onGallery: () => void; onEdit: () => void; onPending: () => void; onDeposit: () => void;
  onCompleteSale: () => void; onRelease: () => void; onChangeBuyer: () => void; onPenalties: () => void;
  /** The rental running today (the car is Rented), and the next one booked. */
  rental?: ActiveRental; nextRental?: ActiveRental;
}) {
  const { t } = useLanguage();
  const a = parseAttributes(v.attributes);
  const status = vehicleStatus(v.quantity, a, !!rental);
  const meta = [a.year, a.color, a.car_type ? carTypeLabel(t, a.car_type) : ""].filter(Boolean).join(" · ");
  const ids = [a.plate_no, a.chassis_no].filter(Boolean).join(" · ");
  const pendingDays = daysSince(a.pending_since);
  const pay = depositSummary(a, v.selling_price);
  // Reserved for a buyer: shown even while the car is out on rent (a pending car can be rented).
  const pending = status !== "sold" && a.sale_status === "pending";

  const STATUS = {
    available: { label: t("vehicle.status_available"), cls: "bg-success text-white" },
    pending:   { label: t("vehicle.status_pending"),   cls: "bg-warning text-white" },
    rented:    { label: t("vehicle.status_rented"),    cls: "bg-ink text-white" },
    sold:      { label: t("vehicle.status_sold"),      cls: "bg-text-muted text-white" },
  }[status];

  // The car's FOR SALE sign, saved as a PDF file.
  const [signBusy, setSignBusy] = useState(false);
  async function downloadSign() {
    setSignBusy(true);
    try { await downloadForSalePdf({ name: v.name, attributes: a }, t); }
    catch (err) { console.warn(err); notify(t("items.export_failed")); }
    finally { setSignBusy(false); }
  }

  const sub = [a.year, a.color, a.plate_no].filter(Boolean).join(" · ");
  const mainBtn = "flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-2 text-xs font-semibold text-white";

  return (
    <article className={`flex flex-col overflow-hidden rounded-data border border-border bg-white transition hover:border-border-strong hover:shadow-[0_6px_18px_-10px_rgb(0_0_0_/_0.25)] ${status === "sold" ? "opacity-75" : ""}`}>
      {/* Photo with status (left) and fines shield (right) */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-paper-dim">
        <button type="button" onClick={onGallery} className="group block h-full w-full" aria-label={t("vehicle.view_photos")} title={t("vehicle.view_photos")}>
          {cover || v.thumbnail
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={cover || v.thumbnail!} alt={v.name} loading="lazy" decoding="async" className={`h-full w-full object-cover transition group-hover:scale-[1.03] ${status === "sold" ? "grayscale" : ""}`} />
            : <span className="flex h-full w-full items-center justify-center"><Car size={30} className="text-text-faint" /></span>}
        </button>
        <span className={`pointer-events-none absolute left-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide shadow-sm ${STATUS.cls}`}>{STATUS.label}</span>
        {/* Fines are tracked while the company owns the car; a sold car is the buyer's. */}
        {status !== "sold" && <PenaltyBadge a={a} onClick={onPenalties} />}
        {status === "available" && (
          <button type="button" onClick={downloadSign} disabled={signBusy} title={t("forsale.download")} aria-label={t("forsale.download")}
            className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-ink shadow-sm hover:bg-white disabled:opacity-60">
            {signBusy ? <Spinner size={14} /> : <Download size={15} />}
          </button>
        )}
      </div>

      {/* Details */}
      <div className="flex flex-1 flex-col gap-0.5 px-2.5 pb-2 pt-2">
        <h3 className="truncate text-sm font-semibold text-text" title={[v.name, meta, ids].filter(Boolean).join(" · ")}>{v.name}</h3>
        {sub && <p className="truncate text-xs text-text-muted">{sub}</p>}
        <p className="hgv-figure mt-0.5 text-sm font-bold text-text">
          {money(pending ? pay.price : v.selling_price)} <span className="text-[11px] font-medium text-text-muted">{currency}</span>
        </p>
        {pending && (<>
          <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs font-semibold text-warning"
            title={[t("vehicle.pending_docs"), a.buyer_name, a.buyer_phone, a.buyer_id_no && `${t("vehicle.id_short")}: ${a.buyer_id_no}`, a.pending_note].filter(Boolean).join(" · ")}>
            <Clock size={12} className="shrink-0" />
            <span className="truncate">{a.buyer_name || t("vehicle.pending_docs")}</span>
            {pendingDays !== null && <span className="shrink-0 font-normal text-text-muted">· {pendingDays} {t("vehicle.days")}</span>}
          </p>
          <PaidBar paid={pay.paid} price={pay.price} />
          <p className="hgv-figure truncate text-[11px] text-text-muted" title={`${t("vehicle.balance")}: ${money(pay.balance)} ${currency}`}>
            {pay.full ? t("vehicle.fully_paid") : <>{money(pay.paid)} {t("vehicle.paid_of")} {money(pay.price)}</>}
          </p>
        </>)}
        {/* Rented: to whom, until when (for sale again the day after). */}
        {status === "rented" && rental && (
          <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs font-semibold text-ink"
            title={[`${t("vehicle.rented_to")} ${rental.customer}`, rental.customer_phone, `${rental.start_date} → ${rental.end_date}`, rental.rental_no].filter(Boolean).join(" · ")}>
            <CarFront size={12} className="shrink-0" />
            <span className="truncate">{rental.customer}</span>
            <span className="shrink-0 font-normal text-text-muted">· {t("vehicle.rent_until")} {rental.end_date}</span>
          </p>
        )}
        {/* A rental booked for later: still for sale until it starts. */}
        {status !== "sold" && !rental && nextRental && (
          <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-ink"
            title={[nextRental.customer, `${nextRental.start_date} → ${nextRental.end_date}`, nextRental.rental_no].join(" · ")}>
            <CalendarClock size={12} className="shrink-0" />
            <span className="truncate">{t("vehicle.rent_booked")} {nextRental.start_date}</span>
          </p>
        )}
      </div>

      {/* Actions: one compact row */}
      <div className="flex items-center gap-1 border-t border-border px-2 py-1.5">
        {status === "available" && (
          <Link href={`/sales?new=1&product=${v.id}`} title={t("vehicle.sell")} className={`${mainBtn} bg-ink hover:bg-ink-dark`}>
            <ShoppingCart size={13} className="shrink-0" /> <span className="truncate">{t("vehicle.sell")}</span>
          </Link>
        )}
        {status === "pending" && (pay.full ? (
          <button type="button" onClick={onCompleteSale} title={t("vehicle.complete_sale")} className={`${mainBtn} bg-ink hover:bg-ink-dark`}>
            <ShoppingCart size={13} className="shrink-0" /> <span className="truncate">{t("vehicle.complete_sale")}</span>
          </button>
        ) : (
          <button type="button" onClick={onDeposit} title={t("vehicle.add_deposit")} className={`${mainBtn} bg-warning hover:opacity-90`}>
            <Wallet size={13} className="shrink-0" /> <span className="truncate">{t("vehicle.add_deposit")}</span>
          </button>
        ))}
        {status === "rented" && (
          <Link href="/sales?tab=rentals" title={t("vehicle.view_rental")} className={`${mainBtn} bg-ink hover:bg-ink-dark`}>
            <CarFront size={13} className="shrink-0" /> <span className="truncate">{t("vehicle.view_rental")}</span>
          </Link>
        )}
        {status === "sold" && (
          <span className="min-w-0 flex-1 truncate px-1 text-xs text-text-muted" title={a.buyer_name ? `${t("vehicle.sold_to")} ${a.buyer_name}` : undefined}>
            {a.buyer_name ? `${t("vehicle.sold_to")} ${a.buyer_name}` : t("vehicle.status_sold")}
          </span>
        )}
        {(status === "available" || status === "pending") && (
          <Link href={`/sales?tab=rentals&rent=${v.id}`} title={t("vehicle.rent")} aria-label={t("vehicle.rent")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-paper-dim hover:text-ink">
            <CarFront size={15} />
          </Link>
        )}
        {status === "available" && (
          <IconBtn onClick={onPending} label={t("vehicle.mark_pending")} className="hover:text-warning"><UserCheck size={15} /></IconBtn>
        )}
        {pending && (
          <IconBtn onClick={onChangeBuyer} label={t("vehicle.change_buyer")} className="hover:text-ink"><UserPen size={15} /></IconBtn>
        )}
        {pending && (
          <IconBtn onClick={onRelease} label={t("vehicle.release")} className="hover:text-ink"><UserX size={15} /></IconBtn>
        )}
        <IconBtn onClick={onEdit} label={t("common.edit")} className="hover:text-ink"><Pencil size={14} /></IconBtn>
      </div>
    </article>
  );
}

function PaidBar({ paid, price }: { paid: number; price: number }) {
  const pct = price > 0 ? Math.min(100, Math.round((paid / price) * 100)) : 0;
  return (
    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-paper-dim" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-warning" style={{ width: `${pct}%` }} />
    </div>
  );
}

function IconBtn({ onClick, label, className = "", children }: { onClick: () => void; label: string; className?: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label}
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-paper-dim ${className}`}>
      {children}
    </button>
  );
}

/** Fines status as a small chip on the photo: grey ? not checked, green
 *  shield clear, red shield with the count. Opens the penalties form. */
function PenaltyBadge({ a, onClick }: { a: Attributes; onClick: () => void }) {
  const { t } = useLanguage();
  const checkedDays = daysSince(a.penalty_checked);
  const count = Number(a.penalty_count || 0);
  const stale = checkedDays !== null && checkedDays > PENALTY_RECHECK_DAYS;
  let icon = <ShieldQuestion size={13} />, cls = "bg-white/90 text-text-muted", text = t("vehicle.penalties_unchecked");
  if (checkedDays !== null && count > 0) {
    icon = <ShieldAlert size={13} />; cls = "bg-accent text-white";
    text = `${count} ${count === 1 ? t("vehicle.fine") : t("vehicle.fines")}${a.penalty_amount ? ` · ${Number(a.penalty_amount).toLocaleString()}` : ""}`;
  } else if (checkedDays !== null) {
    icon = <ShieldCheck size={13} />; cls = "bg-white/90 text-success"; text = t("vehicle.no_fines");
  }
  const when = checkedDays === null ? "" : stale ? t("vehicle.recheck") : checkedDays === 0 ? t("vehicle.today") : `${checkedDays} ${t("vehicle.days_ago")}`;
  return (
    <button type="button" onClick={onClick} title={[text, when].filter(Boolean).join(" · ")} aria-label={[t("vehicle.traffic_penalties"), text, when].filter(Boolean).join(" · ")}
      className={`absolute right-2 top-2 flex h-6 items-center gap-1 rounded-full px-1.5 text-[11px] font-bold shadow-sm ${cls} ${stale ? "ring-2 ring-warning" : ""}`}>
      {icon}{count > 0 && checkedDays !== null && <span>{count}</span>}
    </button>
  );
}

// ── Forms ──────────────────────────────────────────────────────────────────
function Sheet({ title, subtitle, onClose, children, footer }: {
  title: string; subtitle: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div role="dialog" aria-modal="true" className="relative flex max-h-[92dvh] w-full max-w-md flex-col rounded-data border border-border bg-white shadow-[0_24px_60px_-12px_rgb(0_0_0_/_0.35)]">
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-text">{title}</h2>
            <p className="truncate text-sm text-text-muted">{subtitle}</p>
          </div>
          <button onClick={onClose} aria-label={t("common.close")} className="rounded-full p-1 text-text-faint hover:bg-paper-dim hover:text-text"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">{children}</div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3 [&>button]:whitespace-nowrap">{footer}</div>
      </div>
    </div>
  );
}

const inputCls = "w-full rounded-lg border border-border-strong bg-white px-3 py-2.5 text-[15px] text-text outline-none focus:border-ink focus:ring-2 focus:ring-ink/20";
const labelCls = "mb-1 block text-sm font-medium text-text";
const readOnlyCls = "truncate rounded-lg border border-border bg-paper-dim px-3 py-2.5 text-[15px] text-text";

function PendingForm({ v, currency, onClose, onSaved }: { v: Vehicle; currency: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useLanguage();
  const a = parseAttributes(v.attributes);
  // Plate and chassis identify the car and come from its record; they're
  // changed with Edit, never here.
  const plate = a.plate_no ?? "";
  const chassis = a.chassis_no ?? "";
  const idsMissing = !plate.trim() || !chassis.trim();
  // The buyer is always one of the saved customers (added in Customers).
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [price, setPrice] = useState(String(v.selling_price || ""));
  const [deposit, setDeposit] = useState("");
  const [method, setMethod] = useState<string>("cash");
  const [refundable, setRefundable] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const buyer = customers.find((c) => c.id === customerId);
  const buyerIncomplete = !!buyer && !(buyer.name?.trim() && buyer.phone?.trim() && buyer.id_number?.trim());

  // Load now, and again on coming back from Customers in another tab.
  useEffect(() => {
    const load = () => loadCustomers().then(setCustomers).catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);

  async function save() {
    if (idsMissing) { notify(t("vehicle.ids_missing")); return; }
    setTried(true);
    if (!buyer) { notify(t("buyer.pick_required")); return; }
    if (buyerIncomplete) { notify(t("buyer.incomplete")); return; }
    const total = Number(price), first = Number(deposit || 0);
    if (!(total > 0)) { notify(t("vehicle.price_invalid")); return; }
    if (!(first >= 0)) { notify(t("vehicle.deposit_invalid")); return; }
    if (first >= total) { notify(t("vehicle.deposit_is_full")); return; }
    if (first > 0 && refundable === null) { notify(t("deposit.err_refund")); return; }
    const deposits: Deposit[] = first > 0 ? [{ amount: first, method, date: today(), at: new Date().toISOString(), refundable: refundable ?? undefined }] : [];
    setSaving(true);
    try {
      await patchAttributes(v.id, {
        sale_status: "pending", buyer_customer_id: buyer.id, buyer_name: buyer.name.trim(), buyer_phone: (buyer.phone ?? "").trim(),
        buyer_id_no: (buyer.id_number ?? "").trim(), pending_note: note.trim(), pending_since: today(), pending_at: new Date().toISOString(),
        agreed_price: String(total), deposits: deposits.length ? JSON.stringify(deposits) : "",
      });
      notify(t("vehicle.marked_pending"), "success");
      onSaved();
    } catch { notify(t("items.update_failed")); }
    finally { setSaving(false); }
  }

  return (
    <Sheet title={t("vehicle.mark_pending")} subtitle={v.name} onClose={onClose}
      footer={<>
        <button onClick={onClose} className="h-10 rounded-full border border-border-strong px-5 text-sm font-semibold text-text hover:bg-paper-dim">{t("common.cancel")}</button>
        <button onClick={save} disabled={saving || idsMissing} className="h-10 rounded-full bg-warning px-5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50">{t("vehicle.mark_pending")}</button>
      </>}>
      <p className="text-sm text-text-muted">{t("vehicle.pending_explain")}</p>
      <p className="pt-1 text-xs font-bold uppercase tracking-wide text-text-muted">{t("vehicle.section_vehicle")}</p>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div><dt className={labelCls}>{t("vehicle.plate_no")}</dt>
          <dd className={`${readOnlyCls} font-mono uppercase ${plate ? "" : "text-text-faint"}`}>{plate || "-"}</dd></div>
        <div><dt className={labelCls}>{t("vehicle.chassis_no")}</dt>
          <dd className={`${readOnlyCls} font-mono uppercase ${chassis ? "" : "text-text-faint"}`}>{chassis || "-"}</dd></div>
      </dl>
      <p className={`text-xs ${idsMissing ? "font-semibold text-accent" : "text-text-muted"}`}>{t(idsMissing ? "vehicle.ids_missing" : "vehicle.ids_locked")}</p>
      <p className="pt-1 text-xs font-bold uppercase tracking-wide text-text-muted">{t("vehicle.section_buyer")}</p>
      <div><label className={labelCls}>{t("buyer.customer")} <span className="text-accent">*</span></label>
        <select autoFocus className={`${inputCls} ${tried && !buyer ? "border-accent ring-2 ring-accent/20" : ""}`}
          value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          <option value="" disabled>{t(customers.length ? "buyer.pick_placeholder" : "buyer.none")}</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
        </select>
        <p className="mt-1 text-xs text-text-muted">
          {t("buyer.only_saved")}{" "}
          <Link href="/partners" target="_blank" className="font-semibold text-ink hover:underline">{t("buyer.add_link")}</Link>
        </p></div>
      {buyer && (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {([
            [t("vehicle.buyer_phone"), buyer.phone],
            [t("vehicle.buyer_id"), buyer.id_number],
          ] as const).map(([label, value]) => (
            <div key={label}><dt className={labelCls}>{label}</dt>
              <dd className={`${readOnlyCls} ${value?.trim() ? "" : "border-accent text-accent"}`}>{value?.trim() || t("buyer.missing")}</dd></div>
          ))}
        </dl>
      )}
      {buyerIncomplete && <p className="text-xs font-semibold text-accent">{t("buyer.incomplete")}</p>}
      <p className="pt-1 text-xs font-bold uppercase tracking-wide text-text-muted">{t("vehicle.section_payment")}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
        <div><label className={labelCls}>{t("vehicle.agreed_price")} ({currency}) <span className="text-accent">*</span></label>
          <AmountInput min="0" className={`${inputCls} hgv-figure`} value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div><label className={labelCls}>{t("vehicle.first_deposit")} ({currency})</label>
          <AmountInput min="0" className={`${inputCls} hgv-figure`} value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="0" /></div>
      </div>
      {Number(deposit) > 0 && <>
        <MethodPicker value={method} onChange={setMethod} />
        <RefundableChoice value={refundable} onChange={setRefundable} error={tried && refundable === null} />
      </>}
      <div><label className={labelCls}>{t("vehicle.pending_note")}</label>
        <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("vehicle.pending_note_placeholder")} /></div>
      <p className="rounded-lg bg-paper-dim px-3 py-2 text-xs text-text-muted">{t("vehicle.fines_still_yours")}</p>
    </Sheet>
  );
}

function MethodPicker({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  const { t } = useLanguage();
  return (
    <div><span className={labelCls}>{t("vehicle.deposit_method")}</span>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("vehicle.deposit_method")}>
        {DEPOSIT_METHODS.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={value === m} onClick={() => onChange(m)}
            className={`h-8 rounded-full border px-3 text-xs font-semibold ${value === m ? "border-ink bg-ink text-white" : "border-border-strong text-text hover:bg-paper-dim"}`}>
            {t(`sales.pm_${m}`)}
          </button>
        ))}
      </div></div>
  );
}

/** Add a deposit to a pending car. The one that completes the price records
 *  the sale to the reserved customer, which takes the car out of stock. */
export function DepositForm({ v, currency, onClose, onSaved, onRefresh, onSellByHand }: {
  v: Pick<Vehicle, "id" | "name" | "selling_price" | "attributes">; currency: string; onClose: () => void; onSaved: () => void; onRefresh: () => void; onSellByHand: () => void;
}) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const { print: printPrefs } = useShopSettings();
  const [proformaBusy, setProformaBusy] = useState(false);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  // Kept here so a changed agreed price shows straight away.
  const [a, setA] = useState(() => parseAttributes(v.attributes));
  const pay = depositSummary(a, v.selling_price);
  const [priceEdit, setPriceEdit] = useState<string | null>(null);
  const history = parseDeposits(a);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("cash");
  const [date, setDate] = useState(today());
  const [refundable, setRefundable] = useState<boolean | null>(null);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const n = Number(amount);
  const final = n > 0 && n >= pay.balance;
  // The deposit being changed (its position in the list) and its new values.
  const [editing, setEditing] = useState<{ i: number; amount: string; method: string; date: string; refundable?: boolean } | null>(null);

  /** After deposits change: a fully paid car becomes the sale to the buyer. */
  async function finish(merged: Attributes, savedMsg: string) {
    if (!depositSummary(merged, v.selling_price).full) { notify(savedMsg, "success"); onSaved(); return; }
    try {
      if (await sellPaidCar(v, merged, t)) { notify(t("vehicle.paid_sold"), "success"); onSaved(); }
      else { notify(t("vehicle.no_buyer_customer")); onSellByHand(); }
    } catch { notify(t("vehicle.sale_failed")); onSaved(); }
  }

  /** Change an existing deposit's amount, date or method. The total paid
   *  can't go over the agreed price; reaching it completes the sale. */
  async function saveEdit() {
    if (!editing) return;
    const old = history[editing.i];
    const m = Math.round(Number(editing.amount));
    if (!old || !(m > 0) || m > pay.balance + old.amount) { notify(t("vehicle.deposit_invalid")); return; }
    setSaving(true);
    try {
      let problem = false;
      const merged = await patchAttributes(v.id, (fresh) => {
        const list = parseDeposits(fresh);
        // Find the same deposit in the latest data, in case it changed meanwhile.
        const j = old.at ? list.findIndex((d) => d.at === old.at) : editing.i;
        const cur = list[j];
        if (!cur || m > depositSummary(fresh, v.selling_price).balance + cur.amount) { problem = true; return {}; }
        list[j] = { ...cur, amount: m, method: editing.method, date: editing.date || cur.date, refundable: editing.refundable };
        return { deposits: JSON.stringify(list) };
      });
      if (problem) { setA(merged); notify(t("vehicle.deposit_invalid")); return; }
      // Recorded on a proforma: its own copy says the same.
      const proformaId = (merged as Record<string, string | undefined>).proforma_id;
      if (editing.refundable !== undefined && editing.refundable !== old.refundable && old.proforma_deposit_id && proformaId) {
        await setDepositRefundable(proformaId, old.proforma_deposit_id, editing.refundable);
      }
      setEditing(null);
      // Not fully paid yet: stay open so more deposits can be fixed.
      if (!depositSummary(merged, v.selling_price).full) { setA(merged); notify(t("vehicle.deposit_updated"), "success"); onRefresh(); return; }
      await finish(merged, t("vehicle.deposit_updated"));
    } catch { notify(t("items.update_failed")); }
    finally { setSaving(false); }
  }

  async function save() {
    if (!(n > 0) || n > pay.balance) { notify(t("vehicle.deposit_invalid")); return; }
    // The payment that completes the price is the sale: nothing to ask.
    if (!final && refundable === null) { setTried(true); notify(t("deposit.err_refund")); return; }
    setSaving(true);
    try {
      let tooBig = false;
      const merged = await patchAttributes(v.id, (fresh) => {
        // Someone may have added a deposit meanwhile: check against the latest.
        if (n > depositSummary(fresh, v.selling_price).balance) { tooBig = true; return {}; }
        return { deposits: JSON.stringify([...parseDeposits(fresh), { amount: n, method, date, at: new Date().toISOString(), refundable: final ? undefined : refundable ?? undefined }]) };
      });
      if (tooBig) { notify(t("vehicle.deposit_invalid")); onSaved(); return; }
      await finish(merged, t("vehicle.deposit_saved"));
    } catch { notify(t("items.update_failed")); }
    finally { setSaving(false); }
  }

  /** Change the agreed price. It must stay above what's already paid: a
   *  price the deposits already cover is a sale, done with the last deposit. */
  async function savePrice() {
    const p = Math.round(Number(priceEdit));
    if (!(p > 0)) { notify(t("vehicle.price_invalid")); return; }
    if (p <= pay.paid) { notify(t("vehicle.price_below_paid")); return; }
    setSaving(true);
    try {
      let tooLow = false;
      const merged = await patchAttributes(v.id, (fresh) => {
        // Someone may have added a deposit meanwhile: check against the latest.
        if (p <= depositSummary(fresh, v.selling_price).paid) { tooLow = true; return {}; }
        return { agreed_price: String(p) };
      });
      setA(merged);
      if (tooLow) { notify(t("vehicle.price_below_paid")); return; }
      setPriceEdit(null);
      setAmount("");
      notify(t("vehicle.price_saved"), "success");
      onRefresh();
    } catch { notify(t("items.update_failed")); }
    finally { setSaving(false); }
  }

  /** The proforma as it stands now: agreed price, deposits so far, balance. */
  async function downloadProforma() {
    setProformaBusy(true);
    try { await printVehicleProforma(v, a, t, { salesperson: user?.name, qr: printPrefs.showQr }); }
    catch { notify(t("common.error")); }
    finally { setProformaBusy(false); }
  }

  /** The partial payment invoice: agreed price, paid so far, balance due, signatures. */
  async function downloadInvoice() {
    setInvoiceBusy(true);
    try { await printVehiclePartialInvoice(v, a, t, { salesperson: user?.name }); }
    catch { notify(t("common.error")); }
    finally { setInvoiceBusy(false); }
  }

  return (
    <Sheet title={t("vehicle.add_deposit")} subtitle={[v.name, a.plate_no, a.buyer_name].filter(Boolean).join(" · ")} onClose={onClose}
      footer={<>
        <button type="button" onClick={downloadProforma} disabled={proformaBusy || pay.price <= 0} title={t("vehicle.download_proforma")}
          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border-strong px-4 text-sm font-semibold text-text hover:bg-paper-dim disabled:opacity-50">
          {proformaBusy ? <Spinner size={15} /> : <FileDown size={15} />}
          <span className="hidden sm:inline">{t("vehicle.download_proforma")}</span>
        </button>
        <button type="button" onClick={downloadInvoice} disabled={invoiceBusy || pay.price <= 0 || pay.paid <= 0} title={t("invoice.partial_button")}
          className="mr-auto inline-flex h-10 items-center gap-1.5 rounded-full border border-border-strong px-4 text-sm font-semibold text-text hover:bg-paper-dim disabled:opacity-50">
          {invoiceBusy ? <Spinner size={15} /> : <ReceiptText size={15} />}
          <span className="hidden sm:inline">{t("invoice.partial_button")}</span>
        </button>
        <button onClick={onClose} className="h-10 rounded-full border border-border-strong px-5 text-sm font-semibold text-text hover:bg-paper-dim">{t("common.cancel")}</button>
        <button onClick={save} disabled={saving} className={`h-10 rounded-full px-5 text-sm font-semibold text-white disabled:opacity-50 ${final ? "bg-ink hover:bg-ink-dark" : "bg-warning hover:opacity-90"}`}>
          {t(final ? "vehicle.record_final" : "vehicle.add_deposit")}
        </button>
      </>}>
      <dl className="grid grid-cols-3 gap-2 text-center">
        {([["vehicle.agreed_price", pay.price], ["vehicle.paid", pay.paid], ["vehicle.balance", pay.balance]] as const).map(([k, val]) => (
          <div key={k} className="relative rounded-lg bg-paper-dim px-2 py-2">
            <dt className="text-[11px] font-medium text-text-muted">{t(k)}</dt>
            <dd className="hgv-figure truncate text-sm font-bold text-text">{money(val)}</dd>
            {k === "vehicle.agreed_price" && priceEdit === null && (
              <button type="button" onClick={() => setPriceEdit(String(pay.price))} title={t("vehicle.edit_price")} aria-label={t("vehicle.edit_price")}
                className="absolute right-1 top-1 rounded-full p-1 text-text-muted hover:bg-white hover:text-ink">
                <Pencil size={13} />
              </button>
            )}
          </div>
        ))}
      </dl>
      {priceEdit !== null && (
        <div className="rounded-lg border border-border p-3">
          <label className={labelCls}>{t("vehicle.agreed_price")} ({currency}) <span className="text-accent">*</span></label>
          <div className="flex flex-wrap gap-2">
            <AmountInput autoFocus min={pay.paid + 1} className={`${inputCls} hgv-figure min-w-0 flex-1`} value={priceEdit}
              onChange={(e) => setPriceEdit(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") savePrice(); }} />
            <button type="button" onClick={() => setPriceEdit(null)} className="h-10 rounded-full border border-border-strong px-4 text-sm font-semibold text-text hover:bg-paper-dim">{t("common.cancel")}</button>
            <button type="button" onClick={savePrice} disabled={saving} className="h-10 rounded-full bg-ink px-4 text-sm font-semibold text-white hover:bg-ink-dark disabled:opacity-50">{t("common.save")}</button>
          </div>
          {pay.paid > 0 && <p className="mt-1 text-xs text-text-muted">{t("vehicle.price_above_paid")} ({money(pay.paid)} {currency})</p>}
        </div>
      )}
      <PaidBar paid={pay.paid} price={pay.price} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
        <div><label className={labelCls}>{t("vehicle.deposit_amount")} ({currency}) <span className="text-accent">*</span></label>
          <AmountInput autoFocus min="0" max={pay.balance} className={`${inputCls} hgv-figure`} value={amount}
            onChange={(e) => setAmount(e.target.value)} placeholder={money(pay.balance)} /></div>
        <div><label className={labelCls}>{t("vehicle.deposit_date")}</label>
          <input type="date" className={inputCls} value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      <button type="button" onClick={() => setAmount(String(pay.balance))} className="text-xs font-semibold text-ink hover:underline">
        {t("vehicle.pay_balance")} ({money(pay.balance)} {currency})
      </button>
      <MethodPicker value={method} onChange={setMethod} />
      {!final && <RefundableChoice value={refundable} onChange={setRefundable} error={tried && refundable === null} />}
      {final && <p className="rounded-lg border border-ink/30 bg-ink/5 px-3 py-2 text-xs font-semibold text-text">{t("vehicle.final_payment_hint")}</p>}
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-text-muted">{t("vehicle.deposits_title")}</p>
        {history.length === 0 ? <p className="mt-1 text-sm text-text-muted">{t("vehicle.no_deposits")}</p> : (
          <ul className="mt-1 divide-y divide-border rounded-lg border border-border">
            {history.map((d, i) => editing?.i === i ? (
              <li key={`${d.at}-${i}`} className="space-y-2 bg-paper-dim/50 px-3 py-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div><label className={labelCls}>{t("vehicle.deposit_amount")} ({currency})</label>
                    <AmountInput autoFocus min="1" max={pay.balance + d.amount} className={`${inputCls} hgv-figure`} value={editing.amount}
                      onChange={(e) => setEditing({ ...editing, amount: e.target.value })} /></div>
                  <div><label className={labelCls}>{t("vehicle.deposit_date")}</label>
                    <input type="date" className={inputCls} value={editing.date} max={today()}
                      onChange={(e) => setEditing({ ...editing, date: e.target.value })} /></div>
                </div>
                <MethodPicker value={editing.method} onChange={(m) => setEditing({ ...editing, method: m })} />
                <RefundableChoice value={editing.refundable} onChange={(v) => setEditing({ ...editing, refundable: v })} />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditing(null)} className="h-9 rounded-full border border-border-strong px-4 text-sm font-semibold text-text hover:bg-paper-dim">{t("common.cancel")}</button>
                  <button type="button" onClick={saveEdit} disabled={saving} className="h-9 rounded-full bg-ink px-4 text-sm font-semibold text-white hover:bg-ink-dark disabled:opacity-50">{t("common.save")}</button>
                </div>
              </li>
            ) : (
              <li key={`${d.at}-${i}`} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="text-text-muted">{d.date} · {t(`sales.pm_${d.method}`)}{refundWord(d, t) && ` · ${refundWord(d, t)}`}</span>
                <span className="flex items-center gap-1">
                  <span className="hgv-figure font-semibold text-text">{money(d.amount)}</span>
                  <button type="button" onClick={() => setEditing({ i, amount: String(d.amount), method: d.method, date: d.date, refundable: d.refundable })}
                    disabled={saving} title={t("vehicle.edit_deposit")} aria-label={t("vehicle.edit_deposit")}
                    className="rounded-full p-1 text-text-muted hover:bg-paper-dim hover:text-ink disabled:opacity-50">
                    <Pencil size={13} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="rounded-lg bg-paper-dim px-3 py-2 text-xs text-text-muted">{t("vehicle.fines_still_yours")}</p>
    </Sheet>
  );
}

function PenaltyForm({ v, onClose, onSaved }: { v: Vehicle; onClose: () => void; onSaved: () => void }) {
  const { t } = useLanguage();
  const a = parseAttributes(v.attributes);
  const [count, setCount] = useState(a.penalty_count ?? "0");
  const [amount, setAmount] = useState(a.penalty_amount ?? "");
  const [checked, setChecked] = useState(today());
  const [saving, setSaving] = useState(false);

  async function save() {
    const n = Number(count);
    if (!Number.isInteger(n) || n < 0) { notify(t("vehicle.fines_invalid")); return; }
    setSaving(true);
    try {
      await patchAttributes(v.id, {
        penalty_count: String(n),
        penalty_amount: n > 0 && amount.trim() ? String(Math.max(0, Number(amount) || 0)) : "",
        penalty_checked: checked,
        penalty_saved_at: new Date().toISOString(),
      });
      notify(t("vehicle.penalties_saved"), "success");
      onSaved();
    } catch { notify(t("items.update_failed")); }
    finally { setSaving(false); }
  }

  return (
    <Sheet title={t("vehicle.traffic_penalties")} subtitle={[v.name, a.plate_no].filter(Boolean).join(" · ")} onClose={onClose}
      footer={<>
        <button onClick={onClose} className="h-10 rounded-full border border-border-strong px-5 text-sm font-semibold text-text hover:bg-paper-dim">{t("common.cancel")}</button>
        <button onClick={save} disabled={saving} className="h-10 rounded-full bg-ink px-5 text-sm font-semibold text-white hover:bg-ink-dark disabled:opacity-50">{t("common.save")}</button>
      </>}>
      <p className="text-sm text-text-muted">{t("vehicle.penalties_explain")}</p>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={labelCls}>{t("vehicle.fines_count")}</label>
          <AmountInput min="0" className={inputCls} value={count} onChange={(e) => setCount(e.target.value)} /></div>
        <div><label className={labelCls}>{t("vehicle.fines_amount")}</label>
          <AmountInput min="0" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={Number(count) === 0} /></div>
      </div>
      <div><label className={labelCls}>{t("vehicle.checked_on")}</label>
        <input type="date" className={inputCls} value={checked} max={today()} onChange={(e) => setChecked(e.target.value)} /></div>
    </Sheet>
  );
}
