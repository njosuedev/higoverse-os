"use client";

// The point of sale panel (components/dashboard/PosPanel.tsx) sits beside
// every page of a business; these tie it to the top bar and the pages.

import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { normalizeLayout } from "@/lib/business-layout";
import { useLanguage } from "@/lib/language-context";
import { useKnownLayout } from "@/lib/layout-hint";
import { isExpensesOnly } from "@/lib/permissions";
import { useShop } from "@/lib/shop-context";

/** Opens or closes the panel where it isn't always shown (the top bar's button). */
export const POS_TOGGLE_EVENT = "hgv:pos-toggle";
/** A sale was recorded in the panel: the page on screen reloads its figures. */
export const POS_SOLD_EVENT = "hgv:pos-sold";

/** Whether this person sells here: members of a business, except a car
 *  company's accountant (view only), and not in the admin area. "loading":
 *  probably, the business isn't known yet. Once it is, reading it again (after
 *  Settings) doesn't close the panel, which would empty the basket. */
export function usePos(): boolean | "loading" {
  const { user } = useAuth();
  const { shop, loading } = useShop();
  const { layout } = useLanguage();
  const known = useKnownLayout();
  const pathname = usePathname();
  if (!user?.shop_id || pathname === "/admin" || pathname.startsWith("/admin/")) return false;
  if (shop && layout === normalizeLayout(shop.layout)) return !isExpensesOnly(user.role, shop.layout);
  if (!loading) return false;
  return user.role !== "accountant" || (known !== null && known !== "car") ? "loading" : false;
}
