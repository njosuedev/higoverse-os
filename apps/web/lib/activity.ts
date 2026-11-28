// Everyone's activity (auth-service /api/v1/activity), the system log the
// platform admin reads; a business's owner and admins read their
// accountant's. Sign-in, sign-out and password changes are recorded by the
// server; this records, from the browser of anyone in a company, the pages
// they open, the files they download or print and the changes they save.
// The platform admin's browser records nothing (admin_audit has their changes).

import { AUTH_API } from "@/lib/api-config";
import { authFetch } from "@/lib/session";

/** Whose activity a business's owner sees (mirrors TRACKED_ROLES in auth-service). */
export const TRACKED_ROLES = new Set(["accountant"]);

export type ActivityAction = "login" | "login_failed" | "logout" | "password" | "page" | "download" | "print" | "write";
export interface ActivityItem {
  id: string;
  at: string;
  action: ActivityAction;
  detail: { path?: string; file?: string; title?: string; method?: string; what?: string };
  ip?: string | null;
  device?: string | null;
}

type Pending = { action: ActivityAction; at: string; detail?: ActivityItem["detail"] };

let on = false;
let queue: Pending[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let patched = false;
const URL_ = () => `${AUTH_API}/api/v1/activity`;

/** Starts (or stops) recording for the signed-in user. */
export function setActivityTracking(role: string | null | undefined) {
  on = !!role && role !== "admin";
  if (on) patchDownloads();
  else queue = [];
}

export function logActivity(action: ActivityAction, detail?: ActivityItem["detail"]) {
  if (!on || typeof window === "undefined") return;
  const last = queue[queue.length - 1];
  // The same page twice in a row (a re-render) is one visit.
  if (action === "page" && last?.action === "page" && last.detail?.path === detail?.path) return;
  queue.push({ action, at: new Date().toISOString(), detail });
  if (queue.length >= 20) void flush();
  else if (!timer) timer = setTimeout(() => void flush(), 5000);
}

async function flush(keepalive = false) {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const events = queue.splice(0, 50);
  try {
    await authFetch(URL_(), {
      method: "POST", keepalive,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events }),
    });
  } catch { /* offline: these few events are lost, the work is not */ }
}

if (typeof window !== "undefined") {
  // Leaving or hiding the page: send what is waiting.
  window.addEventListener("pagehide", () => void flush(true));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void flush(true); });
}

/** Every download in the app (Excel, PDF, Word) ends in a click on a link
 *  with a file name: note the file name when the accountant downloads one. */
function patchDownloads() {
  if (patched || typeof HTMLAnchorElement === "undefined") return;
  patched = true;
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (this.download) logActivity("download", { file: this.download });
    return click.call(this);
  };
}

/** Called by authFetch after a change was saved (not for reading). */
export function logWrite(url: string, method: string, ok: boolean) {
  if (!on || !ok || method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  let path = url;
  try { path = new URL(url, window.location.origin).pathname; } catch { /* keep as is */ }
  // Its own reports, and the session's renewals, are not the accountant's doing.
  if (/\/api\/v1\/(activity|auth\/|heartbeat)/.test(path) || /heartbeat|presence|typing|\/read$|chat\/(devices|attachments)/.test(path)) return;
  const what = /\/api\/v\d+\/([^?]+)/.exec(path)?.[1] ?? path;
  logActivity("write", { method, what: what.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "…") });
}

/** One employee's activity (owner/admin). */
export async function loadActivity(userId: string, o: { before?: string; from?: string; to?: string; action?: string } = {}) {
  const q = new URLSearchParams({ user_id: userId, limit: "100" });
  if (o.before) q.set("before", o.before);
  if (o.from) q.set("from", o.from);
  if (o.to) q.set("to", o.to);
  if (o.action) q.set("action", o.action);
  const res = await authFetch(`${URL_()}?${q}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || `Error ${res.status}`);
  return body.data as { tracked: boolean; items: ActivityItem[]; more: boolean };
}
