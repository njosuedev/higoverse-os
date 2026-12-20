// Recording a sale: one row per product, the buyer's debt when something is
// left to pay, and the printed receipt. Shared by the Sales page's "New sale"
// form and the Point of sale panel on Home, so both follow the same rules.

import { saleRequest } from "@/lib/sale-api";
import { ebmApi, ebmLinesOf, ebmReceiptOf, type EbmInvoice } from "@/lib/ebm-api";
import { receiptHtml, receiptQr, type ReceiptData } from "@/lib/receipt-print";
import { receiptPaper, type PrintSettings } from "@/lib/print-settings";
import { formatPublicAddress } from "@/lib/product-meta";
import { printHtml } from "@/lib/print-frame";
import { shopTin } from "@/lib/company";
import type { Shop } from "@/lib/shop-api";
import type { Lang } from "@/lib/i18n";

type T = (key: string) => string;

export type PaymentMethod = "cash" | "mtn" | "airtel" | "bank" | "card" | "debt";

export interface SaleRow {
  id: string; product_id: string; product_name?: string;
  customer_id?: string; quantity: number; unit_price: number;
  total_amount: number; profit?: number; notes?: string;
  payment_method?: string; amount_paid?: number;
  created_at?: string;
  /** A refund (negative amounts): the sale it gives back, why, and by whom. */
  refund_of?: string | null; refund_reason?: string | null; refunded_by?: string | null;
  /** On a sale: how many were refunded so far. */
  refunded_quantity?: number;
}

export interface Checkout {
  lines: { product_id: string; quantity: number; unit_price: number }[];
  isCar: boolean;
  customerId: string;
  /** Who owes what is left to pay (car companies: the buyer). */
  debtor: { name: string; phone: string };
  payment: PaymentMethod;
  /** Car sales: what the buyer pays today out of the agreed price. */
  carPaid: number;
  /** Other businesses: the cash handed over, for the change ("" = not typed). */
  amountSent: string;
  notes: string;
  /** RRA EBM on: the caller signs the whole basket as one receipt. */
  ebm: boolean;
}

/** The server's own words in "Sale API error: 400 {"detail": …}". */
export function apiReason(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  try { const d = JSON.parse(m.slice(m.indexOf("{"))).detail; if (typeof d === "string") return d; } catch { /* not JSON */ }
  return m;
}

/** Records the basket. A line that fails doesn't stop the others: what was
 *  recorded comes back in `created`, the reasons for the rest in `errors`. */
export async function recordCheckout(c: Checkout, t: T): Promise<{ created: SaleRow[]; errors: string[] }> {
  const created: SaleRow[] = [];
  const owing: { sale: SaleRow; total: number; paid: number }[] = [];
  const errors: string[] = [];
  const notes = c.notes.trim() || undefined;
  const phone = c.debtor.phone.trim() || undefined;

  // Car sales: what was paid today goes to the cars in order; each car
  // still owed on gets its own debt, so it shows under Balance due.
  let toShare = c.carPaid;
  const linePaid = c.lines.map((l) => {
    const share = Math.min(l.quantity * l.unit_price, toShare);
    toShare -= share;
    return share;
  });

  // What was really sold: a line that failed is never owed for.
  let soldTotal = 0;
  for (const [i, line] of c.lines.entries()) {
    try {
      const res = await saleRequest("/sales", {
        method: "POST",
        headers: c.ebm ? { "X-Higoverse-EBM": "defer" } : undefined,
        body: JSON.stringify({
          product_id: line.product_id,
          customer_id: c.customerId || undefined,
          quantity: line.quantity,
          unit_price: line.unit_price,
          notes,
          // Nothing paid today for a car is a sale on credit.
          payment_method: c.isCar && c.carPaid === 0 ? "debt" : c.payment,
          amount_paid: c.isCar ? linePaid[i] : (c.amountSent ? Number(c.amountSent) : (c.payment === "debt" ? 0 : undefined)),
        }),
      });
      if (res?.data?.id) {
        created.push(res.data);
        const total = line.quantity * line.unit_price;
        soldTotal += total;
        if (c.isCar && linePaid[i] < total) owing.push({ sale: res.data, total, paid: linePaid[i] });
      }
    } catch (e) {
      errors.push(apiReason(e) || t("common.unknown_error"));
    }
  }

  // The sale stands even if a debt can't be written; the seller is told.
  const debts = c.isCar
    ? owing.map((o) => ({ amount_owed: o.total, amount_paid: o.paid, sale_id: o.sale.id }))
    : c.payment === "debt" && created.length > 0
      ? [{ amount_owed: soldTotal, amount_paid: 0, sale_id: created[0].id }]
      : [];
  let debtFailed = false;
  for (const d of debts) {
    await saleRequest("/debts", {
      method: "POST",
      body: JSON.stringify({ debtor_name: c.debtor.name.trim(), phone, notes, ...d }),
    }).catch(() => { debtFailed = true; });
  }
  if (debtFailed) errors.push(t("sales.debt_not_saved"));
  return { created, errors };
}

/** What was paid on these sales, the change given and what is left. */
export function receiptMoney(list: SaleRow[], isCar: boolean) {
  const total = list.reduce((s, x) => s + x.total_amount, 0);
  if (!isCar) {
    const paid = list[0]?.amount_paid ?? 0;
    return { total, paid, change: paid > total ? paid - total : 0, left: 0 };
  }
  const known = list.some((x) => x.amount_paid != null);
  const paid = list.reduce((s, x) => s + (x.amount_paid ?? 0), 0);
  const credit = list[0]?.payment_method === "debt";
  return { total, paid, change: 0, left: known && !credit ? Math.max(0, total - paid) : 0 };
}

/** Prints the sale(s): "receipt" on this device's roll (Settings → Printing), or "a4". */
export async function printSaleReceipt({ sales, customerName, isCar, shop, shopName, currency, print, t, lang, format = "receipt", ebm }: {
  sales: SaleRow[]; customerName?: string; isCar: boolean;
  shop: Shop | null; shopName: string; currency: string; print: PrintSettings;
  t: T; lang: Lang; format?: "receipt" | "a4";
  /** RRA EBM on: the signed receipt, and whether this print is a COPY. */
  ebm?: { invoice: EbmInvoice; copy: boolean } | null;
}) {
  const first = sales[0];
  const when = first?.created_at ? new Date(first.created_at) : new Date();
  const pm = first?.payment_method;
  const refund = first?.refund_of ? first : null;
  const { paid, change, left } = refund ? { paid: 0, change: 0, left: 0 } : receiptMoney(sales, isCar);

  // Escaped, on this device's paper, with what Settings → Printing shows.
  const data: ReceiptData = {
    shop: { name: shop?.name || shopName, address: formatPublicAddress(shop?.address), phone: shop?.phone, logoUrl: shop?.logo_url,
      email: shop?.email, tin: shop ? shopTin(shop) : null },
    receiptNo: first?.id?.slice(0, 8)?.toUpperCase() || t("sales.receipt_fallback_no"),
    date: when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }),
    customer: customerName || null, currency,
    lines: sales.map((s) => ({ name: s.product_name || "", quantity: s.quantity, unitPrice: s.unit_price ?? 0, total: s.total_amount ?? 0 })),
    payment: pm ? t(`sales.pm_${pm}`) : null, paid, change, left, onCredit: pm === "debt" && !refund,
    refund: refund ? {
      receiptNo: refund.refund_of!.slice(0, 8).toUpperCase(), moneyBack: -(refund.amount_paid ?? 0),
      why: refund.refund_reason ? t(`refund.r_${refund.refund_reason}`) : "",
    } : null,
  };
  // RRA EBM: RRA's lines, taxes and SDC block. Any later print is a COPY
  // (CIS spec §7.18), counted on the X/Z reports.
  if (ebm) {
    data.lines = ebmLinesOf(ebm.invoice);
    data.receiptNo = String(ebm.invoice.invoice_no);
    data.payment = ebm.invoice.payment_label;
    data.ebm = ebmReceiptOf(ebm.invoice, shop ? shopTin(shop) : null, ebm.copy);
    if (ebm.invoice.customer_name && !data.customer) data.customer = ebm.invoice.customer_name;
    if (ebm.copy) void ebmApi.logCopy(ebm.invoice.id).catch(() => {});
  }
  // The QR: the first sale's signed code (only the Higoverse app can read it).
  if (!data.ebm && print.showQr && first?.id) {
    const res = await saleRequest(`/sales/${encodeURIComponent(first.id)}/receipt-code`).catch(() => null);
    data.qrSvg = await receiptQr(res?.data?.code);
  }
  // Only the browser's print preview shows; no extra window.
  printHtml(receiptHtml(data, t, lang, format === "a4" ? "a4" : receiptPaper(), print, { autoPrint: true }));
}
