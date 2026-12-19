"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Activity, CalendarDays, Mail, Pencil, Phone, X } from "lucide-react";
import type { AdminUser } from "@/lib/admin-api";
import { adminTabHref } from "@/lib/admin-nav";
import { prettyPhone } from "@/lib/company";
import { useLanguage } from "@/lib/language-context";
import { ago } from "./insight-ui";

/** One of Higoverse's own people, as they filled in their profile: for their
 *  colleagues to see. Read-only; your own has a link to change it. */
export default function StaffProfileDialog({ person: p, isMe, onClose }: { person: AdminUser; isMe: boolean; onClose: () => void }) {
  const { t, lang } = useLanguage();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); before?.focus?.(); };
  }, [onClose]);

  const unset = <span className="text-slate-400">{t("prof.unset")}</span>;
  const link = "font-medium text-[#0a66c2] hover:underline break-all";
  const rows = [
    { icon: Phone, label: t("common.phone"), value: p.phone ? <a href={`tel:${p.phone}`} className={link}>{prettyPhone(p.phone)}</a> : unset },
    { icon: Mail, label: t("common.email"), value: <a href={`mailto:${p.email}`} className={link}>{p.email}</a> },
    { icon: Activity, label: t("admin.last_activity"), value: p.is_active ? ago(p.last_active_at, t) : t("admin.status_inactive") },
    ...(p.created_at ? [{ icon: CalendarDays, label: t("prof.since"), value: new Date(p.created_at).toLocaleDateString(lang, { year: "numeric", month: "long", day: "numeric" }) }] : []),
  ];
  const title = p.name || p.email;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="relative max-h-[92dvh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <button ref={close} type="button" onClick={onClose} aria-label={t("common.close")} className="absolute right-3 top-3 p-1 text-slate-400 hover:text-slate-600"><X size={18} /></button>
        <div className="flex flex-col items-center px-6 pb-5 pt-8 text-center">
          {p.photo
            // eslint-disable-next-line @next/next/no-img-element -- a data URL
            ? <img src={p.photo} alt="" className="h-28 w-28 rounded-full object-cover" />
            : <span className="flex h-28 w-28 items-center justify-center rounded-full bg-ink text-4xl font-bold text-white">{title[0].toUpperCase()}</span>}
          <h2 className="mt-4 max-w-full break-words text-lg font-bold text-slate-900">{title}</h2>
          <p className="text-sm text-slate-600">{p.job_title || "Higoverse"}</p>
          <span className="mt-2 rounded-full bg-ink-soft px-2.5 py-0.5 text-xs font-semibold text-ink">{t(p.role === "admin" ? "nav.admin" : `role.${p.role}`)}</span>
        </div>
        <dl className="space-y-3 border-t border-slate-100 px-6 py-4">
          {rows.map(({ icon: Icon, label, value }) => (
            <div key={label} className="flex items-start gap-3">
              <Icon size={15} className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
              <div className="min-w-0">
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className="text-sm text-slate-800">{value}</dd>
              </div>
            </div>
          ))}
        </dl>
        {isMe && (
          <div className="border-t border-slate-100 px-6 py-4">
            <Link href={adminTabHref("account")} onClick={onClose}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-[#0a66c2] px-3 py-2 text-sm font-semibold text-white hover:bg-[#0958a8]">
              <Pencil size={13} /> {t("prof.edit")}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
