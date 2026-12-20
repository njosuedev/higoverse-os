"use client";

// Accountants work in long lists: on computers every page they open is
// drawn compact, like the Ledger and the admin panel. The sizes are in
// globals.css ("COMPACT FOR ACCOUNTANTS"); everyone else is unaffected.

import { useLayoutEffect } from "react";
import { useAuth } from "@/lib/auth-context";

export default function CompactView() {
  const { user } = useAuth();
  const on = user?.role === "accountant";
  useLayoutEffect(() => {
    if (!on) return;
    document.documentElement.dataset.compact = "";
    return () => { delete document.documentElement.dataset.compact; };
  }, [on]);
  return null;
}
