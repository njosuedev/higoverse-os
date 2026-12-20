// Refunds: a recorded sale is never deleted. Refunding adds a row of its own
// with negative amounts beside it (sale-service core/refunds.py).

import { saleRequest } from "@/lib/sale-api";
import type { SaleRow } from "@/lib/checkout";

type T = (key: string) => string;

/** Who may refund; mirrors REFUND_ROLES in sale-service, which enforces it. */
export const REFUND_ROLES = new Set(["owner", "admin", "manager"]);

export const REFUND_REASONS = ["returned", "damaged", "wrong_item", "mistake", "other"] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export type RefundableSale = Pick<SaleRow, "id" | "product_name" | "quantity" | "payment_method" | "refund_of" | "refunded_quantity">;

/** How many of a sale can still be refunded (none on a refund itself). */
export const leftToRefund = (s: RefundableSale) => (s.refund_of ? 0 : s.quantity - (s.refunded_quantity ?? 0));

/** "Refund", "Refunded", "2 refunded", or null for an ordinary sale. */
export function refundBadge(s: Pick<RefundableSale, "quantity" | "refund_of" | "refunded_quantity">, t: T): string | null {
  if (s.refund_of) return t("refund.badge");
  const n = s.refunded_quantity ?? 0;
  if (!n) return null;
  return n >= s.quantity ? t("refund.badge_all") : t("refund.badge_some").replace("{n}", String(n));
}

/** Why, as said on the refund's row: the reason, any note, and who did it. */
export function refundWhy(s: Pick<SaleRow, "refund_reason" | "notes" | "refunded_by">, t: T): string {
  return [s.refund_reason && t(`refund.r_${s.refund_reason}`), s.notes, s.refunded_by].filter(Boolean).join(" · ");
}

export interface RefundPreview { quantity: number; left: number; total: number; money_back: number; off_debt: number; debt_unknown: boolean }
export interface RefundResult { refund: SaleRow; sale: SaleRow; money_back: number; debt_unknown: boolean; restocked: boolean }

export const previewRefund = (id: string, quantity: number): Promise<RefundPreview> =>
  saleRequest(`/sales/${encodeURIComponent(id)}/refund?quantity=${quantity}`).then((r) => r.data);

export const makeRefund = (id: string, body: { quantity: number; reason: RefundReason; note?: string; payment_method?: string }): Promise<RefundResult> =>
  saleRequest(`/sales/${encodeURIComponent(id)}/refund`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.data);
