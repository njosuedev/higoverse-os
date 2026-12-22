"use client";

// The bell in the admin panel's bar, for Higoverse's admin and staff: what
// colleagues did, and a small form to write a notice to everyone or to some.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellRing, CheckCheck, CheckCircle2, Landmark, Megaphone, Receipt, RotateCcw, Send, Trash2, Volume2, VolumeX, Wallet, X } from "lucide-react";
import { getHvTeam, sendHvNotice, type HvColleague, type HvNotif } from "@/lib/admin-api";
import { adminTabHref } from "@/lib/admin-nav";
import { useAuth } from "@/lib/auth-context";
import { hvNotifTab, hvNotifText, markHvRead, useHvNotifications } from "@/lib/hv-notifications";
import { useLanguage } from "@/lib/language-context";
import { playChime, setSoundOn, useSoundOn } from "@/lib/notifications";
import Spinner from "@/app/components/ui/Spinner";

function look(kind: string): { icon: typeof Bell; tone: string } {
  if (kind === "notice") return { icon: Megaphone, tone: "bg-amber-50 text-amber-700" };
  if (kind === "client_done" || kind === "tax_marked") return { icon: CheckCircle2, tone: "bg-emerald-50 text-emerald-700" };
  if (kind === "client_reopen" || kind === "tax_undone") return { icon: RotateCcw, tone: "bg-amber-50 text-amber-700" };
  if (kind.endsWith("_deleted")) return { icon: Trash2, tone: "bg-red-50 text-red-700" };
  if (kind.startsWith("expense_")) return { icon: Receipt, tone: "bg-slate-100 text-slate-600" };
  if (kind.startsWith("client_")) return { icon: Landmark, tone: "bg-blue-50 text-blue-700" };
  return { icon: Wallet, tone: "bg-emerald-50 text-emerald-700" };
}

const permListeners = new Set<() => void>();
const readPerm = () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

export default function StaffBell() {
  const { t } = useLanguage();
  const router = useRouter();
  const { items, unread } = useHvNotifications(t);
  const sound = useSoundOn();
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const ref = useRef<HTMLDivElement>(null);
  const perm = useSyncExternalStore((l) => { permListeners.add(l); return () => { permListeners.delete(l); }; }, readPerm, () => "unsupported");

  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { clearInterval(id); document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const ago = (iso: string) => {
    const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
    if (s < 60) return t("dash.time_now");
    if (s < 3600) return t("dash.time_min").replace("{n}", String(Math.floor(s / 60)));
    if (s < 86400) return t("dash.time_hour").replace("{n}", String(Math.floor(s / 3600)));
    const d = Math.floor(s / 86400);
    return d === 1 ? t("dash.time_day") : t("dash.days_ago_n").replace("{n}", String(d));
  };

  function go(n: HvNotif) {
    void markHvRead([n.id]);
    const tab = hvNotifTab(n.kind);
    if (!tab) return;
    setOpen(false);
    router.push(adminTabHref(tab));
  }

  const small = "rounded-md p-1 text-text-faint hover:bg-paper-dim hover:text-text";
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => { setNow(Date.now()); setOpen((o) => !o); }} aria-haspopup="dialog" aria-expanded={open}
        title={t("notif.title")} aria-label={unread ? `${t("notif.title")} (${unread})` : t("notif.title")}
        className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors ${open ? "bg-white/15" : "hover:bg-white/10"}`}>
        {unread ? <BellRing size={19} /> : <Bell size={19} />}
        <BarBadge n={unread} />
      </button>

      {open && (
        <div role="dialog" aria-label={t("notif.title")}
          className="fixed inset-x-2 top-[calc(56px+env(safe-area-inset-top))] z-50 overflow-hidden rounded-lg border border-border bg-white text-text shadow-[0_18px_40px_-16px_rgb(0_0_0_/_0.35)] md:absolute md:inset-x-auto md:right-0 md:top-12 md:w-[380px]">
          <div className="flex items-center gap-1 border-b border-border px-3 py-2">
            <p className="mr-auto text-[13px] font-semibold">{t("notif.title")}</p>
            {unread > 0 && (
              <button type="button" onClick={() => void markHvRead()} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-ink hover:bg-paper-dim">
                <CheckCheck size={13} /> {t("notif.mark_all")}
              </button>
            )}
            <button type="button" onClick={() => { setSoundOn(!sound); if (!sound) playChime(true); }} aria-pressed={!sound}
              title={t(sound ? "notif.mute" : "notif.unmute")} aria-label={t(sound ? "notif.mute" : "notif.unmute")} className={small}>
              {sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
            </button>
            <button type="button" onClick={() => setWriting((w) => !w)} aria-expanded={writing}
              className="flex items-center gap-1 rounded-md bg-ink px-2 py-1 text-[11.5px] font-semibold text-white hover:bg-ink-dark">
              {writing ? <X size={12} /> : <Megaphone size={12} />} {t(writing ? "common.cancel" : "hvn.write")}
            </button>
          </div>

          {writing && <NoticeForm t={t} onSent={() => setWriting(false)} />}

          {perm === "default" && !writing && (
            <div className="flex items-center gap-2 border-b border-border bg-[#EBF2FD]/60 px-3 py-2">
              <p className="flex-1 text-[11.5px] text-text-muted">{t("notif.enable_hint")}</p>
              <button type="button" onClick={() => void Notification.requestPermission().catch(() => "denied").then(() => permListeners.forEach((l) => l()))}
                className="shrink-0 rounded-md bg-ink px-2 py-0.5 text-[11.5px] font-semibold text-white hover:bg-ink-dark">{t("notif.enable")}</button>
            </div>
          )}

          <ul className="max-h-[calc(100dvh-220px)] overflow-y-auto md:max-h-[60dvh]">
            {items.length === 0 && <li className="px-4 py-8 text-center text-xs text-text-muted">{t("hvn.empty")}</li>}
            {items.map((n) => {
              const { icon: Icon, tone } = look(n.kind);
              const notice = n.kind === "notice";
              return (
                <li key={n.id} className="border-b border-border last:border-0">
                  <button type="button" onClick={() => go(n)}
                    className={`flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-paper-dim ${n.read ? "" : "bg-[#EBF2FD]/40"}`}>
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${tone}`}><Icon size={14} /></span>
                    <span className="min-w-0 flex-1">
                      <span className={`block break-words text-[12.5px] leading-snug ${n.read ? "" : "font-semibold"}`}>
                        {notice ? t("hvn.notice").replace("{by}", () => n.by ?? "Higoverse") : hvNotifText(n, t)}
                      </span>
                      {notice && <span className="mt-0.5 block whitespace-pre-wrap break-words text-[12.5px] leading-snug">{n.text}</span>}
                      <span className="block text-[11px] text-text-faint">{ago(n.at)}</span>
                    </span>
                    {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-ink" aria-label={t("notif.unread")} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The red number on an icon of the dark bar. */
export function BarBadge({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="absolute -right-0.5 top-0 h-[17px] min-w-[17px] rounded-full bg-[#e41e3f] px-1 text-center text-[10px] font-bold leading-[17px] text-white tabular-nums">
      {n > 99 ? "99+" : n}
    </span>
  );
}

function NoticeForm({ t, onSent }: { t: (k: string) => string; onSent: () => void }) {
  const { user } = useAuth();
  const [team, setTeam] = useState<HvColleague[] | null>(null);
  const [to, setTo] = useState<string[]>([]);   // none: everyone
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getHvTeam().then((v) => setTeam(v.filter((m) => m.id !== user?.id)))
      .catch((e: unknown) => { setTeam([]); setError(e instanceof Error ? e.message : String(e)); });
  }, [user?.id]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setError(null);
    try { await sendHvNotice(text.trim(), to.length ? to : undefined); onSent(); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  }

  const chip = (on: boolean) => `rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${on ? "bg-ink text-white" : "bg-paper-dim text-text"}`;
  return (
    <form onSubmit={submit} className="space-y-1.5 border-b border-border px-3 py-2">
      <div className="flex max-h-20 flex-wrap items-center gap-1 overflow-y-auto" role="group" aria-label={t("hvn.to")}>
        <button type="button" aria-pressed={!to.length} onClick={() => setTo([])} className={chip(!to.length)}>{t("hvn.everyone")}</button>
        {(team ?? []).map((m) => (
          <button key={m.id} type="button" aria-pressed={to.includes(m.id)} className={chip(to.includes(m.id))}
            onClick={() => setTo((v) => (v.includes(m.id) ? v.filter((x) => x !== m.id) : [...v, m.id]))}>{m.name}</button>
        ))}
      </div>
      <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={3} placeholder={t("hvn.placeholder")} aria-label={t("hvn.placeholder")}
        className="w-full resize-none rounded-md border border-slate-200 px-2 py-1.5 text-[12.5px] outline-none focus:border-[#0a66c2]" />
      {error && <p role="alert" className="text-[11.5px] text-accent-dark">{error}</p>}
      <div className="flex justify-end">
        <button type="submit" disabled={!text.trim() || busy} className="flex items-center gap-1 rounded-md bg-ink px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-ink-dark disabled:opacity-40">
          {busy ? <Spinner size={12} /> : <Send size={12} />} {t("chat.send")}
        </button>
      </div>
    </form>
  );
}
