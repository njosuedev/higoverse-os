"use client";

// The business type (and whether this person sells) as it was last time, kept
// in the browser so a page that is still loading takes the right shape at
// once: a car company's Home is not a shop's. Only ever used for skeletons:
// what people may see is decided once the business itself has loaded.

import { useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth-context";
import { useShop } from "@/lib/shop-context";
import { normalizeLayout, type BusinessLayout } from "@/lib/business-layout";

/** "<shop id>:<layout>:<1 if they have the point of sale>". Cleared on sign-out
 *  (lib/auth.ts clearAuth); read before paint by lib/theme-boot.ts. */
const KEY = "hgv_business";

export function rememberLayout(shopId: string, layout: BusinessLayout, sells: boolean) {
  try { localStorage.setItem(KEY, `${shopId}:${layout}:${sells ? 1 : 0}`); } catch { /* private mode */ }
}

const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const never = () => () => {};

/** The business type, or the one remembered while it loads; null if unknown. */
export function useKnownLayout(): BusinessLayout | null {
  const { user } = useAuth();
  const { shop } = useShop();
  const saved = useSyncExternalStore(never, read, () => null);
  if (shop) return normalizeLayout(shop.layout);
  const [id, layout] = (saved ?? "").split(":");
  return id && id === user?.shop_id ? normalizeLayout(layout) : null;
}
