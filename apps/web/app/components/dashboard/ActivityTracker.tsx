"use client";

// Records the pages the accountant opens, for the owner's activity view
// (lib/activity.ts). Does nothing for anyone else.

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { logActivity, setActivityTracking } from "@/lib/activity";

export default function ActivityTracker() {
  const { user } = useAuth();
  const path = usePathname();
  const role = user?.role;
  useEffect(() => { setActivityTracking(role); }, [role]);
  useEffect(() => { if (role && path) logActivity("page", { path }); }, [role, path]);
  return null;
}
