"use client";

// On computers every page of a business is drawn compact, like the Ledger:
// small text, slim rows. The sizes are in globals.css ("COMPACT PAGES") and
// in the compact:… classes. Phones and tablets keep their size, and the
// admin panel has its own compact layout. Every page, the admin panel
// included, has the colour cards and centred tables ("SMART PAGES").

import { useLayoutEffect } from "react";
import { isPlatformRole } from "@/lib/auth";
import { useAuth } from "@/lib/auth-context";

export default function CompactView() {
  const { user } = useAuth();
  const on = !!user && !isPlatformRole(user.role);
  useLayoutEffect(() => {
    if (!on) return;
    document.documentElement.dataset.compact = "";
    return () => { delete document.documentElement.dataset.compact; };
  }, [on]);
  const smart = !!user;
  useLayoutEffect(() => {
    if (smart) document.documentElement.dataset.smart = "";
    else delete document.documentElement.dataset.smart;
  }, [smart]);
  return null;
}
