"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { startLive, stopLive } from "@/lib/live";

/** Keeps the live connection open while someone is signed in, so every page
 *  shows changes as they are saved. */
export default function LiveManager() {
  const { user } = useAuth();
  const who = user ? `${user.id} ${user.shop_id ?? ""}` : "";
  useEffect(() => {
    if (!who) return;
    startLive();
    return stopLive;
  }, [who]);
  return null;
}
