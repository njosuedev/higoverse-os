"use client";

// A car company's accountant may only view expenses: every other page
// sends them to Expenses (the services refuse the data anyway).

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useShop } from "@/lib/shop-context";
import { useKnownLayout } from "@/lib/layout-hint";
import { RouteSkeleton } from "@/app/components/dashboard/PageSkeletons";
import { EXPENSES_ONLY_ROUTES, isExpensesOnly } from "@/lib/permissions";

const allowed = (path: string) => EXPENSES_ONLY_ROUTES.some((r) => path === r || path.startsWith(`${r}/`));

export default function ExpensesOnlyGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { shop, loading } = useShop();
  const pathname = usePathname();
  const router = useRouter();
  const known = useKnownLayout();
  const accountant = user?.role === "accountant";
  const restricted = accountant && !loading && isExpensesOnly(user?.role, shop?.layout);

  useEffect(() => {
    if (restricted && !allowed(pathname)) router.replace("/expenses");
  }, [restricted, pathname, router]);

  // An accountant waits for the business type, so no other page flashes.
  if (accountant && loading) {
    const isCar = known === "car";
    return <RouteSkeleton pathname={isCar && !allowed(pathname) ? "/expenses" : pathname} isCar={isCar} />;
  }
  if (restricted && !allowed(pathname)) return null;
  return <>{children}</>;
}
