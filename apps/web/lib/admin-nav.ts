import { Home, LayoutDashboard, Store, Users, Landmark, History, KeyRound, ScrollText, Receipt, Wallet, MessageCircle } from "lucide-react";

// The platform admin's sections. The admin manages companies, the people in
// them, Higoverse's own tax clients and Higoverse's own expenses — never a company's own sales, stock
// or money — so these are the only pages an admin sees (the shop pages
// redirect to /admin).
export const ADMIN_TABS = [
  { key: "home",     label: "nav.home",           icon: Home },   // staff only: Higoverse's daily growth
  { key: "overview", label: "admin.tab_overview", icon: LayoutDashboard },
  { key: "shops",    label: "admin.tab_shops",    icon: Store },
  { key: "users",    label: "admin.tab_users",    icon: Users },
  { key: "clients",  label: "admin.tab_clients",  icon: Landmark },
  { key: "income",   label: "admin.tab_income",   icon: Wallet },
  { key: "expenses", label: "admin.tab_expenses", icon: Receipt },
  { key: "messages", label: "chat.title",         icon: MessageCircle },
  { key: "logs",     label: "admin.tab_logs",     icon: ScrollText },
  { key: "activity", label: "admin.tab_activity", icon: History },
  { key: "account",  label: "admin.tab_account",  icon: KeyRound },
] as const;

export type AdminTab = (typeof ADMIN_TABS)[number]["key"];

// What a Higoverse employee sees of the panel (the server refuses the rest).
const STAFF_TABS: readonly AdminTab[] = ["home", "clients", "income", "expenses", "messages", "users", "account"];

/** The sections this person may open; the first one is where they start. */
export function adminTabsFor(role: string | null | undefined) {
  return role === "admin" ? ADMIN_TABS.filter((t) => t.key !== "home") : STAFF_TABS.map((k) => ADMIN_TABS.find((t) => t.key === k)!);
}

export function toAdminTab(v: string | null | undefined, role: string | null | undefined): AdminTab {
  const tabs = adminTabsFor(role);
  return tabs.find((t) => t.key === v)?.key ?? tabs[0].key;
}

export function adminTabHref(tab: AdminTab): string {
  return tab === "overview" ? "/admin" : `/admin?tab=${tab}`;
}

/** The only routes an admin may open; everything else goes to /admin. */
export function isAdminRoute(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}
