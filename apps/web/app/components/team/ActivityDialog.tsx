"use client";

// One employee's activity (the accountant's), for the business's owner and
// admins: sign-ins, pages opened, files downloaded or printed, changes saved.

import { useCallback, useEffect, useState } from "react";
import { Download, Eye, KeyRound, LogIn, LogOut, Pencil, Plus, Printer, Trash2, X } from "lucide-react";
import { useLanguage } from "@/lib/language-context";
import { loadActivity, type ActivityItem } from "@/lib/activity";

type Filter = "" | "access" | "page" | "download" | "write";
const FILTER_ACTION: Record<Filter, string | undefined> = { "": undefined, access: "login", page: "page", download: "download", write: "write" };

/** "Chrome on Windows" from a browser's user agent. */
function deviceName(ua?: string | null): string {
  if (!ua) return "";
  if (/HigoverseApp|Dart/i.test(ua)) return "Higoverse app";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome"
    : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone" : /Windows/.test(ua) ? "Windows"
    : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, os].filter(Boolean).join(" · ");
}

export default function ActivityDialog({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const { t, lang } = useLanguage();
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filter, setFilter] = useState<Filter>("");

  const fetchPage = useCallback(async (before?: string) => {
    setLoading(true); setError("");
    try {
      const d = await loadActivity(userId, { before, from: from || undefined, to: to || undefined, action: FILTER_ACTION[filter] });
      setItems((cur) => (before ? [...cur, ...d.items] : d.items));
      setMore(d.more);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setLoading(false); }
  }, [userId, from, to, filter]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads when the window opens or a filter changes
  useEffect(() => { void fetchPage(); }, [fetchPage]);

  /** A page or a resource ("expenses/…") by its name in the menu. */
  const place = (p?: string) => {
    const seg = (p || "").replace(/^\/+/, "").split(/[/?]/)[0];
    if (!seg) return t("nav.dashboard");
    const k = `nav.${seg.replace(/-/g, "_")}`;
    const v = t(k);
    return v === k ? seg : v;
  };

  const describe = (a: ActivityItem): { icon: React.ReactNode; text: string; sub?: string } => {
    const d = a.detail || {};
    switch (a.action) {
      case "login": return { icon: <LogIn size={15} />, text: t("actlog.login") };
      case "logout": return { icon: <LogOut size={15} />, text: t("actlog.logout") };
      case "password": return { icon: <KeyRound size={15} />, text: t("actlog.password") };
      case "page": return { icon: <Eye size={15} />, text: `${t("actlog.page")} · ${place(d.path)}`, sub: d.path };
      case "download": return { icon: <Download size={15} />, text: `${t("actlog.download")} · ${d.file || ""}` };
      case "print": return { icon: <Printer size={15} />, text: `${t("actlog.print")}${d.title ? ` · ${d.title}` : ""}` };
      case "write": {
        const m = (d.method || "").toUpperCase();
        const verb = m === "POST" ? "actlog.added" : m === "DELETE" ? "actlog.deleted" : "actlog.changed";
        const icon = m === "POST" ? <Plus size={15} /> : m === "DELETE" ? <Trash2 size={15} /> : <Pencil size={15} />;
        return { icon, text: `${t(verb)} · ${place(d.what)}`, sub: d.what };
      }
      default: return { icon: <Eye size={15} />, text: a.action };
    }
  };

  const locale = lang === "fr" ? "fr-FR" : lang === "zh" ? "zh-CN" : "en-GB";
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

  // Grouped by day, newest first.
  const days: { day: string; rows: ActivityItem[] }[] = [];
  for (const a of items) {
    const day = dayOf(a.at);
    if (days[days.length - 1]?.day !== day) days.push({ day, rows: [] });
    days[days.length - 1].rows.push(a);
  }

  const filters: [Filter, string][] = [["", "actlog.all"], ["access", "actlog.f_access"], ["page", "actlog.f_pages"], ["download", "actlog.f_files"], ["write", "actlog.f_changes"]];
  const dateCls = "rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-700";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-800">{t("actlog.title").replace("{name}", name)}</h3>
            <p className="mt-1 text-xs text-slate-500">{t("actlog.hint")}</p>
          </div>
          <button onClick={onClose} aria-label={t("common.close")} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={16} /></button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
          <label className="flex items-center gap-1.5 text-xs text-slate-500">{t("actlog.from")}
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={dateCls} /></label>
          <label className="flex items-center gap-1.5 text-xs text-slate-500">{t("actlog.to")}
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={dateCls} /></label>
          <div className="flex flex-wrap gap-1.5">
            {filters.map(([f, k]) => (
              <button key={f || "all"} type="button" onClick={() => setFilter(f)}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === f ? "bg-ink-soft text-ink" : "bg-slate-100 text-slate-600"}`}>{t(k)}</button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {error && <p className="py-4 text-sm text-red-600">{error}</p>}
          {!error && !loading && items.length === 0 && <p className="py-6 text-center text-sm text-slate-400">{t("actlog.empty")}</p>}
          {days.map((g) => (
            <div key={g.day} className="mb-4">
              <p className="sticky top-0 bg-white py-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{g.day}</p>
              <ul className="divide-y divide-slate-50">
                {g.rows.map((a) => {
                  const d = describe(a);
                  const dev = deviceName(a.device);
                  return (
                    <li key={a.id} className="flex items-start gap-3 py-2">
                      <span className="w-12 shrink-0 pt-0.5 text-xs tabular-nums text-slate-400">{timeOf(a.at)}</span>
                      <span className={`mt-0.5 shrink-0 ${a.action === "write" ? "text-amber-600" : a.action === "login" || a.action === "logout" ? "text-ink" : "text-slate-400"}`}>{d.icon}</span>
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm text-slate-700">{d.text}</p>
                        {(a.action === "login" || a.action === "logout" || a.action === "password") && (dev || a.ip) && (
                          <p className="text-xs text-slate-400">{[dev, a.ip].filter(Boolean).join(" · ")}</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {loading && <p className="py-4 text-center text-sm text-slate-400">{t("common.loading")}</p>}
          {more && !loading && (
            <button type="button" onClick={() => void fetchPage(items[items.length - 1]?.at)}
              className="mx-auto mb-2 block rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">{t("actlog.more")}</button>
          )}
        </div>
      </div>
    </div>
  );
}
