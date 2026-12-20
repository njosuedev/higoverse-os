"use client";

import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { getMyShop, clearMyShopCache, type Shop } from "@/lib/shop-api";
import { useAuth } from "@/lib/auth-context";
import { useLanguage } from "@/lib/language-context";
import { normalizeLayout } from "@/lib/business-layout";
import { rememberLayout } from "@/lib/layout-hint";

interface ShopCtx {
  shop:    Shop | null;
  loading: boolean;
  reload:  () => void;
}

const Ctx = createContext<ShopCtx>({ shop: null, loading: true, reload: () => {} });

export function useShop() { return useContext(Ctx); }

export function ShopProvider({ children }: { children: ReactNode }) {
  const { token, ready, user } = useAuth();
  const [shop,    setShop]    = useState<Shop | null>(null);
  const [loading, setLoading] = useState(true);
  const [rev,     setRev]     = useState(0);
  const { layout, setLayout } = useLanguage();

  // The shop's admin-assigned layout drives layout-specific wording app-wide.
  useEffect(() => { setLayout(normalizeLayout(shop?.layout)); }, [shop?.layout, setLayout]);

  useEffect(() => {
    // `/api/v1/shop` requires auth — guard against firing before the
    // auth context has resolved a token.
    if (!ready) return;
    if (!token) { setShop(null); setLoading(false); return; }

    setLoading(true);
    getMyShop()
      .then(setShop)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [rev, ready, token]);

  // Next time, pages take the right shape while they load.
  useEffect(() => {
    if (!shop || !user?.shop_id) return;
    const kind = normalizeLayout(shop.layout);
    rememberLayout(user.shop_id, kind, !(kind === "car" && user.role === "accountant"));
  }, [shop, user?.shop_id, user?.role]);

  function reload() { clearMyShopCache(); setRev((r) => r + 1); }

  // Still "loading" until the shop's layout has been applied app-wide, so
  // nothing renders with the default (shop) layout for a car company.
  const layoutSynced = !shop || layout === normalizeLayout(shop.layout);

  return (
    <Ctx.Provider value={{ shop, loading: loading || !layoutSynced, reload }}>
      {children}
    </Ctx.Provider>
  );
}
