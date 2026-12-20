"use client";

// A car company's accountant may only view expenses: every page but their
// Home, Expenses, Messages and Settings sends them to their Home (the services refuse the data anyway).

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useShop } from "@/lib/shop-context";
import { isExpensesOnly, opensForExpensesOnly } from "@/lib/permissions";
import { usePageLoading } from "@/lib/page-load";

export default function ExpensesOnlyGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { shop, loading } = useShop();
  const pathname = usePathname();
  const router = useRouter();
  const accountant = user?.role === "accountant";
  const restricted = accountant && !loading && isExpensesOnly(user?.role, shop?.layout);

  useEffect(() => {
    if (restricted && !opensForExpensesOnly(pathname)) router.replace("/");
  }, [restricted, pathname, router]);

  // An accountant waits for the business type, so no other page flashes: the
  // page's skeleton stays until then, or until they are on their Home.
  const wait = (accountant && loading) || (restricted && !opensForExpensesOnly(pathname));
  usePageLoading(wait);
  if (wait) return null;
  return <>{children}</>;
}
