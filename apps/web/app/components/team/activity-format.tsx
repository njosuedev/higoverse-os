// How one activity entry reads ("Opened · Expenses", "Downloaded · x.xlsx"),
// shared by the owner's Activity window and the admin's System logs.

import { Ban, Download, Eye, FileDown, KeyRound, LogIn, LogOut, Pencil, Plus, Printer, ShieldAlert, Trash2 } from "lucide-react";
import type { ActivityItem } from "@/lib/activity";

/** "Chrome · Windows" from a browser's user agent. */
export function deviceName(ua?: string | null): string {
  if (!ua) return "";
  if (/HigoverseApp|Dart/i.test(ua)) return "Higoverse app";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome"
    : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone" : /Windows/.test(ua) ? "Windows"
    : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, os].filter(Boolean).join(" · ");
}

/** Sign-in, sign-out, failed sign-in, password: shown with the device and address. */
export const isAccess = (a: string) => a === "login" || a === "logout" || a === "password" || a === "login_failed" || a === "denied";

/** A page or a resource ("expenses/…") by its name in the menu. */
export function placeName(t: (k: string) => string, p?: string): string {
  const seg = (p || "").replace(/^\/+/, "").split(/[/?]/)[0];
  if (!seg) return t("nav.dashboard");
  const k = `nav.${seg.replace(/-/g, "_")}`;
  const v = t(k);
  return v === k ? seg : v;
}

export function describeActivity(a: Pick<ActivityItem, "action" | "detail">, t: (k: string) => string, size = 15):
  { icon: React.ReactNode; text: string; sub?: string; tone: "danger" | "change" | "access" | "plain" } {
  const d = a.detail || {};
  switch (a.action) {
    case "login": return { icon: <LogIn size={size} />, text: t("actlog.login"), tone: "access" };
    case "login_failed": return { icon: <ShieldAlert size={size} />, text: t("actlog.login_failed"), tone: "danger" };
    case "logout": return { icon: <LogOut size={size} />, text: t("actlog.logout"), tone: "access" };
    case "password": return { icon: <KeyRound size={size} />, text: t("actlog.password"), tone: "access" };
    case "page": return { icon: <Eye size={size} />, text: `${t("actlog.page")} · ${placeName(t, d.path)}`, sub: d.path, tone: "plain" };
    case "download": {
      // From the browser: a file name. From a service: the export it served.
      if (d.file) return { icon: <Download size={size} />, text: `${t("actlog.download")} · ${d.file}`, tone: "plain" };
      return { icon: <FileDown size={size} />, text: `${t("actlog.download")} · ${placeName(t, d.what)}${labelOf(d) ? ` · ${labelOf(d)}` : ""}`, sub: d.what, tone: "plain" };
    }
    case "print": return { icon: <Printer size={size} />, text: `${t("actlog.print")}${d.title ? ` · ${d.title}` : ""}`, tone: "plain" };
    case "write": {
      const m = (d.method || "").toUpperCase();
      const verb = m === "POST" ? "actlog.added" : m === "DELETE" ? "actlog.deleted" : "actlog.changed";
      const icon = m === "POST" ? <Plus size={size} /> : m === "DELETE" ? <Trash2 size={size} /> : <Pencil size={size} />;
      const label = labelOf(d);
      return { icon, text: `${t(verb)} · ${placeName(t, d.what)}${label ? ` · ${label}` : ""}`, sub: subOf(d, t), tone: m === "DELETE" ? "danger" : "change" };
    }
    case "denied": {
      const m = (d.method || "").toUpperCase();
      const verb = m === "POST" ? "actlog.added" : m === "DELETE" ? "actlog.deleted" : m === "GET" ? "actlog.download" : "actlog.changed";
      return { icon: <Ban size={size} />, text: `${t("actlog.denied")} · ${t(verb)} · ${placeName(t, d.what)}`, sub: subOf(d, t), tone: "danger" };
    }
    default: return { icon: <Eye size={size} />, text: a.action, tone: "plain" };
  }
}

/** "RAD 123A · Toyota" from the words that name the record. */
function labelOf(d: ActivityItem["detail"]): string {
  return Object.values(d.label ?? {}).slice(0, 3).join(" · ");
}

/** The page's address and the fields sent ("Fields: price, quantity"). */
function subOf(d: ActivityItem["detail"], t: (k: string) => string): string | undefined {
  const parts = [d.what];
  if (d.fields?.length) parts.push(`${t("actlog.fields")}: ${d.fields.slice(0, 12).join(", ")}${d.fields.length > 12 ? "…" : ""}`);
  return parts.filter(Boolean).join(" — ") || undefined;
}
