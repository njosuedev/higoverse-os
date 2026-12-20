"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { isAdminRoute } from "@/lib/admin-nav";
import { isPlatformRole } from "@/lib/auth";
import FrameSkeleton, { AdminFrameSkeleton } from "@/app/components/dashboard/FrameSkeleton";

const PUBLIC_ROUTES = ["/login"];

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, ready } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!ready) return;                          // wait for localStorage hydration
    if (PUBLIC_ROUTES.includes(pathname)) return; // public — always ok
    // Unauthenticated on a protected route — come back here after signing in.
    if (!user) router.replace(pathname === "/" ? "/login" : `/login?next=${encodeURIComponent(pathname)}`);
    // Higoverse's own people have no business here: only the admin panel.
    else if (isPlatformRole(user.role) && !isAdminRoute(pathname)) router.replace("/admin");
  }, [ready, user, pathname, router]);

  // Public routes render immediately, no auth needed
  if (PUBLIC_ROUTES.includes(pathname)) return <>{children}</>;

  // Until sign-in has been read: the app's shape (the admin panel has its own)
  if (!ready) return isAdminRoute(pathname) ? <AdminFrameSkeleton /> : <FrameSkeleton pathname={pathname} />;

  // Protected route: only render children once authenticated
  if (!user) return null;
  if (isPlatformRole(user.role) && !isAdminRoute(pathname)) return null;

  return <>{children}</>;
}
