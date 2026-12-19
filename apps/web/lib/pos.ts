"use client";

// The point of sale panel (components/dashboard/PosPanel.tsx) sits beside
// every page of a business; these tie it to the top bar and the pages.

import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useExpensesOnly } from "@/lib/permissions";
import { useShop } from "@/lib/shop-context";

/** Opens or closes the panel where it isn't always shown (the top bar's button). */
export const POS_TOGGLE_EVENT = "hgv:pos-toggle";
/** A sale was recorded in the panel: the page on screen reloads its figures. */
export const POS_SOLD_EVENT = "hgv:pos-sold";

/** Whether this person sells here: members of a business, except a car
 *  company's accountant (view only), and not in the admin area. */
export function useHasPos(): boolean {
  const { user } = useAuth();
  const { shop, loading } = useShop();
  const expensesOnly = useExpensesOnly();
  const pathname = usePathname();
  return !loading && !!shop && !!user?.shop_id && !expensesOnly && pathname !== "/admin" && !pathname.startsWith("/admin/");
}
