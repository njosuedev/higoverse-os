"use client";

// Every page of a business behind its one skeleton (lib/page-load.tsx), the
// same one the server sent (FrameSkeleton), so it never changes on the way.

import { useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { isPlatformRole } from "@/lib/auth";
import { useShop } from "@/lib/shop-context";
import { useKnownLayout } from "@/lib/layout-hint";
import { LoadGate } from "@/lib/page-load";
import { opensForExpensesOnly } from "@/lib/permissions";
import { RouteSkeleton } from "@/app/components/dashboard/PageSkeletons";

export default function PageLoad({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { loading } = useShop();
  const path = usePathname();
  const isCar = useKnownLayout() === "car";
  // Kept for the whole wait, even if the business turns out to be another kind.
  const [shape, setShape] = useState({ path, isCar });
  if (shape.path !== path) setShape({ path, isCar });

  const viewOnly = user?.role === "accountant" && shape.isCar;
  return (
    <LoadGate id={path} loading={loading && !isPlatformRole(user?.role)}
      skeleton={<RouteSkeleton pathname={viewOnly && !opensForExpensesOnly(path) ? "/" : path} isCar={shape.isCar} viewOnly={viewOnly} />}>
      {children}
    </LoadGate>
  );
}
