"use client";

// The system log, for the platform admin: what everyone on Higoverse did —
// sign-ins (and failed ones), sign-outs, password changes, pages opened,
// files downloaded or printed, every change saved or refused (recorded by the
// services, from any app). Opens on the accountants;
// "Everyone" shows all. Two views: the timeline, and one line per person.

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Download, RefreshCw, ScrollText, Search, ShieldAlert, UserRound, Users, X } from "lucide-react";
import {
  getSystemLog, getSystemLogPeople, type AdminShop, type SystemLogEntry, type SystemLogFilter, type SystemLogPerson,
} from "@/lib/admin-api";
import { describeActivity, deviceName, isAccess } from "@/app/components/team/activity-format";
import { SkeletonRows } from "@/app/components/ui/Skeleton";
import { useAutoRefresh } from "@/lib/hooks";
import { usePageLoading } from "@/lib/page-load";

const ROLES = ["accountant", "", "owner", "manager", "cashier", "storekeeper", "admin"] as const;
const ACTIONS: [string, string][] = [
  ["", "actlog.all"], ["access", "actlog.f_access"], ["login_failed", "syslog.f_failed"], ["page", "actlog.f_pages"],
  ["download", "actlog.f_files"], ["print", "syslog.f_prints"], ["write", "actlog.f_changes"], ["denied", "syslog.f_denied"],
];

/** Rwanda's date (UTC+2), as the server counts days. */
const dayIso = (d: Date) => new Date(d.getTime() + 2 * 3600_000).toISOString().slice(0, 10);
const TONE: Record<string, string> = {
  danger: "bg-accent-soft text-accent-dark", change: "bg-warning-soft text-warning",
  access: "bg-ink-soft text-ink", plain: "bg-paper-dim text-text-muted",
};

/** A column of the timeline, from tablets up (on phones each entry is a block). */
const CELL = "sm:min-w-0 sm:border-l sm:border-slate-200 sm:px-2 sm:py-1 sm:text-xs sm:leading-5";

export default function SystemLogs({ t, lang, shops }: { t: (k: string) => string; lang: string; shops: AdminShop[] }) {
  const [view, setView] = useState<"timeline" | "people">("timeline");
  const [role, setRole] = useState<string>("accountant");
  const [action, setAction] = useState("");
  const [shopId, setShopId] = useState("");
  const [person, setPerson] = useState<{ id: string; label: string } | null>(null);
  const [from, setFrom] = useState(() => dayIso(new Date(Date.now() - 6 * 86400_000)));
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");

  const [items, setItems] = useState<SystemLogEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [people, setPeople] = useState<SystemLogPerson[] | null>(null);
  const [busy, setBusy] = useState(false);
  const older = useRef(false);
  const [error, setError] = useState<string | null>(null);
  usePageLoading(items === null && people === null && !error);

  // Typing in the search box: look once they pause.
  useEffect(() => { const id = setTimeout(() => setQ(text.trim()), 350); return () => clearTimeout(id); }, [text]);

  const filter: SystemLogFilter = useMemo(() => ({
    role: role || undefined, action: action || undefined, shopId: shopId || undefined,
    userId: person?.id, from: from || undefined, to: to || undefined, q: q || undefined,
  }), [role, action, shopId, person, from, to, q]);

  const load = useCallback(async (before?: string) => {
    if (before) older.current = true;
    setBusy(true); setError(null);
    try {
      if (view === "people") {
        setPeople((await getSystemLogPeople(filter)).people);
      } else {
        const d = await getSystemLog({ ...filter, before });
        setItems((cur) => (before && cur ? [...cur, ...d.items] : d.items));
        setMore(d.more);
      }
    } catch (e) { setError(e instanceof Error ? e.message : t("admin.err_load")); }
    finally { setBusy(false); }
  }, [view, filter, t]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads when the tab opens or a filter changes
  useEffect(() => { older.current = false; void load(); }, [load]);
  // New lines appear by themselves, unless someone is reading further back.
  useAutoRefresh(() => { if (!older.current) void load(); }, 60_000);

  const locale = lang === "fr" ? "fr-FR" : lang === "zh" ? "zh-CN" : "en-GB";
  const days = useMemo(() => {
    const out: { day: string; rows: SystemLogEntry[] }[] = [];
    for (const r of items ?? []) {
      const day = new Date(r.at).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
      if (out.at(-1)?.day !== day) out.push({ day, rows: [] });
      out.at(-1)!.rows.push(r);
    }
    return out;
  }, [items, locale]);

  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const whenOf = (iso: string | null) => iso ? `${new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short" })} ${timeOf(iso)}` : "-";
  const roleName = (r: string | null) => (r ? t(`role.${r}`) : "-");
  const who = (r: { user_name: string | null; user_email: string | null }) => r.user_name || r.user_email || t("syslog.deleted_user");
  const failedCount = (items ?? []).filter((r) => r.action === "login_failed").length;
  const sortedShops = useMemo(() => [...shops].sort((a, b) => a.name.localeCompare(b.name)), [shops]);

  function exportCsv() {
    const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines: string[] = [];
    if (view === "people") {
      lines.push(["Person", "Email", "Company", "Role", "Events", "Sign-ins", "Failed sign-ins", "Pages", "Downloads", "Prints", "Changes", "Refused", "Last sign-in", "Last seen"].map(cell).join(","));
      for (const p of people ?? []) lines.push([p.user_name, p.user_email, p.shop_name ?? (p.shop_id ? "" : "Higoverse"), p.role, p.events, p.logins, p.failed, p.pages, p.downloads, p.prints, p.changes, p.denied, p.last_login, p.last_at].map(cell).join(","));
    } else {
      lines.push(["Time", "Person", "Email", "Company", "Role", "Action", "What", "Details", "Device", "IP"].map(cell).join(","));
      for (const r of items ?? []) {
        lines.push([r.at, r.user_name, r.user_email, r.shop_name ?? (r.shop_id ? "" : "Higoverse"), r.role, r.action,
          describeActivity(r, t).text, describeActivity(r, t).sub, deviceName(r.device), r.ip].map(cell).join(","));
      }
    }
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `higoverse-system-log-${view}-${dayIso(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const chip = (on: boolean) => `whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold transition-colors ${on ? "bg-ink text-white" : "bg-paper-dim text-text-muted hover:text-text"}`;
  const inputCls = "rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-100";

  return (
    <div className="hgv-rows overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      {/* Title, view and tools */}
      <div className="flex flex-col gap-2 border-b border-gray-100 bg-slate-50/60 px-3 py-1.5 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-800"><ScrollText size={14} className="text-ink" /> {t("admin.tab_logs")}</h2>
          <p className="text-[11px] text-gray-400">{t("syslog.hint")}</p>
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <div role="radiogroup" aria-label={t("admin.tab_logs")} className="flex overflow-hidden rounded-lg border border-gray-200 text-xs">
            {([["timeline", t("syslog.view_timeline"), ScrollText], ["people", t("syslog.view_people"), Users]] as const).map(([k, label, Icon]) => (
              <button key={k} role="radio" aria-checked={view === k} onClick={() => setView(k)}
                className={`flex items-center gap-1 border-r border-gray-200 px-2 py-1 font-medium last:border-r-0 ${view === k ? "bg-ink text-white" : "bg-white text-gray-600"}`}>
                <Icon size={11} /> {label}
              </button>
            ))}
          </div>
          <button onClick={exportCsv} disabled={!(view === "people" ? people?.length : items?.length)}
            className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-40">
            <Download size={12} /> {t("admin.export_csv")}
          </button>
          <button onClick={() => void load()} disabled={busy} aria-label={t("common.refresh")}
            className="flex items-center justify-center rounded-lg border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-40">
            <RefreshCw size={12} className={busy ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-1.5 border-b border-gray-100 px-3 py-1.5">
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
          {ROLES.map((r) => (
            <button key={r || "all"} onClick={() => setRole(r)} aria-pressed={role === r} className={chip(role === r)}>
              {r ? t(`syslog.role_${r}`) : t("syslog.everyone")}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={shopId} onChange={(e) => setShopId(e.target.value)} aria-label={t("admin.shop_label")} className={`${inputCls} max-w-[200px]`}>
            <option value="">{t("syslog.all_companies")}</option>
            {sortedShops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <label className="flex items-center gap-1 text-[11px] text-gray-500">{t("actlog.from")}
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></label>
          <label className="flex items-center gap-1 text-[11px] text-gray-500">{t("actlog.to")}
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={inputCls} /></label>
          <div className="relative min-w-[160px] flex-1 sm:max-w-[240px]">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("syslog.search")} className={`${inputCls} w-full pl-7`} />
          </div>
          {person && (
            <span className="flex items-center gap-1 rounded-full bg-ink-soft py-1 pl-2.5 pr-1 text-xs font-semibold text-ink">
              <UserRound size={11} /> {person.label}
              <button onClick={() => setPerson(null)} aria-label={t("common.close")} className="rounded-full p-0.5 hover:bg-white/60"><X size={11} /></button>
            </span>
          )}
        </div>
        {view === "timeline" && (
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
            {ACTIONS.map(([a, k]) => (
              <button key={a || "all"} onClick={() => setAction(a)} aria-pressed={action === a}
                className={`whitespace-nowrap rounded-full border px-2 text-[11px] font-semibold ${action === a ? "border-ink bg-ink-soft text-ink" : "border-gray-200 text-gray-500"}`}>{t(k)}</button>
            ))}
          </div>
        )}
      </div>

      {error && <p className="px-4 py-3 text-sm text-red-600">{error}</p>}
      {view === "timeline" && failedCount > 0 && action !== "login_failed" && (
        <button onClick={() => setAction("login_failed")}
          className="flex w-full items-center gap-2 border-b border-accent/20 bg-accent-soft px-4 py-2 text-left text-xs font-semibold text-accent-dark">
          <ShieldAlert size={13} /> {t("syslog.failed_banner").replace("{n}", String(failedCount))}
        </button>
      )}

      {view === "timeline" ? (
        items === null && !error ? <SkeletonRows rows={14} avatar slim /> : days.length === 0 ? <Empty t={t} /> : (
          <div>
            {days.map((g) => (
              <section key={g.day}>
                <h3 className="sticky top-0 z-[1] border-b border-gray-100 bg-slate-50 px-3 py-1 text-center text-[11px] font-semibold uppercase tracking-wider text-gray-500">{g.day}</h3>
                <ul className="divide-y divide-gray-100">
                  {g.rows.map((r) => {
                    const d = describeActivity(r, t, 11);
                    const dev = deviceName(r.device);
                    return (
                      <li key={r.id} className="flex items-start gap-2 px-3 py-1 hover:bg-slate-50 sm:grid sm:grid-cols-[3rem_2.25rem_minmax(0,3fr)_minmax(0,1.8fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,2fr)] sm:items-stretch sm:gap-0 sm:py-0 sm:text-center">
                        <span className="w-9 shrink-0 text-[11px] !leading-5 tabular-nums text-gray-400 sm:w-auto sm:py-1">{timeOf(r.at)}</span>
                        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded sm:place-self-center ${TONE[d.tone]}`}>{d.icon}</span>
                        <span className="min-w-0 flex-1 text-xs !leading-5 sm:contents">
                          <span className={`block min-w-0 break-words text-gray-800 ${CELL}`}>
                            {d.text}
                            {d.sub && r.action !== "page" && <span className="ml-2 break-all text-gray-400">{d.sub}</span>}
                          </span>
                          <span className="block text-gray-400 sm:contents">
                            <span className={CELL}><button onClick={() => setPerson({ id: r.user_id, label: who(r) })} className="font-semibold text-gray-600 hover:underline sm:max-w-full sm:break-words">{who(r)}</button></span>
                            <span className="sm:hidden"> · </span>
                            <span className={CELL}>{roleName(r.role)}</span>
                            <span className="sm:hidden"> · </span>
                            <span className={CELL}>
                              {r.shop_id
                                ? <button onClick={() => setShopId(r.shop_id!)} className="hover:underline">{r.shop_name ?? "-"}</button>
                                : "Higoverse"}
                            </span>
                            <span className={`${CELL} sm:break-words`}>
                              {isAccess(r.action) && (dev || r.ip) && <><span className="sm:hidden"> · </span>{[dev, r.ip].filter(Boolean).join(" · ")}</>}
                            </span>
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {more && (
              <button onClick={() => void load(items?.at(-1)?.at)} disabled={busy}
                className="mx-auto my-3 block rounded-lg border border-gray-200 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-40">
                {busy ? t("common.loading") : t("actlog.more")}
              </button>
            )}
          </div>
        )
      ) : people === null && !error ? <SkeletonRows rows={14} avatar slim /> : !people?.length ? <Empty t={t} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-xs">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-gray-500">
              <tr>
                {[t("common.user"), t("admin.shop_label"), t("syslog.col_signins"), t("syslog.f_failed"), t("actlog.f_pages"),
                  t("actlog.f_files"), t("actlog.f_changes"), t("syslog.f_denied"), t("syslog.col_last_login"), t("syslog.col_last_seen")].map((h) => (
                  <th key={h} className="px-2 py-1 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {people.map((p) => (
                <tr key={`${p.user_id}-${p.shop_id}-${p.role}`} className="cursor-pointer hover:bg-slate-50"
                  onClick={() => { setPerson({ id: p.user_id, label: who(p) }); setView("timeline"); }}>
                  <td className="px-2 py-1">
                    <span className="font-semibold text-gray-800">{who(p)}</span>
                    <span className="ml-1.5 text-[11px] text-gray-400">{[p.user_name ? p.user_email : null, roleName(p.role)].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="px-2 py-1 text-gray-600">{p.shop_name ?? (p.shop_id ? "-" : "Higoverse")}</td>
                  <td className="px-2 py-1 tabular-nums">{p.logins}</td>
                  <td className={`px-2 py-1 tabular-nums ${p.failed ? "font-semibold text-accent-dark" : "text-gray-400"}`}>{p.failed}</td>
                  <td className="px-2 py-1 tabular-nums">{p.pages}</td>
                  <td className="px-2 py-1 tabular-nums">{p.downloads + p.prints}</td>
                  <td className="px-2 py-1 tabular-nums">{p.changes}</td>
                  <td className={`px-2 py-1 tabular-nums ${p.denied ? "font-semibold text-accent-dark" : "text-gray-400"}`}>{p.denied}</td>
                  <td className="px-2 py-1 text-gray-500">{whenOf(p.last_login)}</td>
                  <td className="px-2 py-1 text-gray-500">{whenOf(p.last_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Empty({ t }: { t: (k: string) => string }) {
  return (
    <div className="py-16 text-center">
      <ScrollText size={32} className="mx-auto mb-3 text-gray-200" />
      <p className="text-sm font-semibold text-gray-400">{t("actlog.empty")}</p>
      <p className="mt-1 text-xs text-gray-400">{t("syslog.empty_hint")}</p>
    </div>
  );
}
