"use client";

// The colleagues who have the panel open right now; a tap writes to them.

import Link from "next/link";
import { chatHref, useChat } from "@/lib/chat";
import { useLanguage } from "@/lib/language-context";

export default function OnlineColleagues() {
  const { t } = useLanguage();
  const { members, online, me } = useChat();
  const here = members.filter((m) => m.id !== me && online.includes(m.id));
  if (!here.length) return null;
  return (
    <div role="group" aria-label={t("chat.online")} className="flex items-center gap-1.5">
      <span className="text-[11px] text-white/60 max-sm:hidden">{t("chat.online")}</span>
      <div className="flex items-center gap-1">
        {here.slice(0, 6).map((m) => (
          <Link key={m.id} href={chatHref(m.id)} title={`${m.name} · ${t("chat.online")}`} aria-label={`${t("chat.title")}: ${m.name}`}
            className="relative flex h-6 w-6 items-center justify-center rounded-full bg-[#0a66c2] text-[10px] font-bold text-white">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL */}
            {m.photo ? <img src={m.photo} alt="" className="h-full w-full rounded-full object-cover" /> : m.name.trim()[0]?.toUpperCase()}
            <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-white bg-[#31a24c]" />
          </Link>
        ))}
        {here.length > 6 && <span className="text-[11px] text-white/60">+{here.length - 6}</span>}
      </div>
    </div>
  );
}
