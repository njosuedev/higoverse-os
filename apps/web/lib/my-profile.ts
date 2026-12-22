"use client";

import { useEffect, useState } from "react";
import { getMyProfile, type HvProfile } from "@/lib/admin-api";

// One copy for the whole panel: the header's picture changes as soon as the
// profile is saved. Signing out reloads the page, which drops it.
let current: HvProfile | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function setMyProfile(p: HvProfile) {
  current = p;
  listeners.forEach((l) => l());
}

/** Loads it again: changed on another device, or by the admin. */
export function refreshMyProfile() { void getMyProfile().then(setMyProfile).catch(() => {}); }

/** The signed-in Higoverse person's profile (null until loaded). */
export function useMyProfile(): { profile: HvProfile | null; failed: boolean } {
  const [profile, setProfile] = useState(current);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const update = () => setProfile(current);
    listeners.add(update);
    if (!current) {
      loading ??= getMyProfile().then(setMyProfile).finally(() => { loading = null; });
      loading.then(update).catch(() => setFailed(true));
    }
    return () => { listeners.delete(update); };
  }, []);
  return { profile, failed: failed && !profile };
}
