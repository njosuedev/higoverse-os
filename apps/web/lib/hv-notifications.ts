"use client";

// The bell of Higoverse's own people (admin and staff): what colleagues did
// and the notices they write to each other. Kept on the server (auth-service
// api/v1/hv_notifications.py), so nothing is missed while away. Loaded again
// whenever someone saves something; a company's bell is lib/notifications.ts.

import { useEffect, useSyncExternalStore } from "react";
import { getHvNotifications, readHvNotifications, taxName, type HvNotif } from "@/lib/admin-api";
import { useAutoRefresh } from "@/lib/hooks";
import { playChime } from "@/lib/notifications";
import type { AdminTab } from "@/lib/admin-nav";

interface State { items: HvNotif[]; unread: number; loaded: boolean }
let state: State = { items: [], unread: 0, loaded: false };
const listeners = new Set<() => void>();
const set = (s: State) => { state = s; listeners.forEach((l) => l()); };

/** Where a line leads (a notice is read in the bell itself). */
export function hvNotifTab(kind: string): AdminTab | null {
  if (kind.startsWith("client_") || kind.startsWith("tax_")) return "clients";
  if (kind.startsWith("expense_")) return "expenses";
  if (kind.startsWith("income_") || kind.startsWith("payment_")) return "income";
  return null;
}

/** The line in words: "Aline added the tax client Kigali Shop (+2 more)". */
export function hvNotifText(n: HvNotif, t: (k: string) => string): string {
  // A tax and its client: "vat\nKigali Shop (2026-12)".
  const [tax, client] = n.kind.startsWith("tax_") ? (n.text ?? "").split("\n") : [];
  const s = t(`hvn.${n.kind}`).replace("{tax}", () => taxName(tax ?? "", t)).replace("{by}", () => n.by ?? "Higoverse").replace("{text}", () => client ?? n.text ?? "-");
  return n.count > 1 ? `${s} ${t("hvn.more").replace("{n}", String(n.count - 1))}` : s;
}

let asked = 0;
async function load(t: (k: string) => string) {
  const mine = ++asked;
  const d = await getHvNotifications().catch(() => null);
  if (!d || mine !== asked) return;   // offline, or a newer answer is coming
  const before = new Map(state.items.map((n) => [n.id, n.at]));
  const fresh = state.loaded ? d.items.filter((n) => !n.read && before.get(n.id) !== n.at) : [];
  set({ ...d, loaded: true });
  if (!fresh.length) return;
  playChime();
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  try {
    const n = fresh[0];
    const sys = new Notification(n.kind === "notice" ? t("hvn.notice").replace("{by}", () => n.by ?? "Higoverse") : hvNotifText(n, t),
      { body: n.kind === "notice" ? n.text ?? "" : "", tag: `hvn-${n.id}`, icon: "/icon.png", silent: true });
    sys.onclick = () => window.focus();
  } catch { /* not allowed here */ }
}

/** Reads the bell and keeps it current. Used once, by the header. */
export function useHvNotifications(t: (k: string) => string): State {
  useEffect(() => { void load(t); }, [t]);
  useAutoRefresh(() => void load(t), 60_000, ["auth"]);
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state, () => state);
}

/** Marks these read (all when left out), here at once and on the server. */
export async function markHvRead(ids?: string[]) {
  const hit = (n: HvNotif) => !n.read && (!ids || ids.includes(n.id));
  const n = state.items.filter(hit).length;
  if (ids ? !n : !state.unread) return;
  asked++;   // an answer asked for before this is out of date
  set({ ...state, items: state.items.map((x) => (hit(x) ? { ...x, read: true } : x)), unread: ids ? Math.max(0, state.unread - n) : 0 });
  await readHvNotifications(ids).catch(() => {});
}
