"use client";

import { useRef, useState } from "react";
import { Camera, CheckCircle2, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useLanguage } from "@/lib/language-context";
import { saveMyProfile, type HvProfile } from "@/lib/admin-api";
import { setMyProfile, useMyProfile } from "@/lib/my-profile";
import { getToken } from "@/lib/auth";
import { normalizePhone, prettyPhone } from "@/lib/company";
import { Bone, SkeletonRegion } from "@/app/components/ui/Skeleton";
import Spinner from "@/app/components/ui/Spinner";
import { usePageLoading } from "@/lib/page-load";

const CARD = "rounded-xl border border-slate-200 bg-white p-3";

/** The picked image cut to a centred square, as a small JPEG. */
async function squarePhoto(file: File, size = 256): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new window.Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error("empty image");
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/** A Higoverse person's own profile: photo, name, job title and phone. */
export default function ProfileCard() {
  const { t } = useLanguage();
  const { profile, failed } = useMyProfile();
  usePageLoading(!profile && !failed);
  if (failed) return <section className={`${CARD} text-sm text-red-600`}>{t("admin.err_load")}</section>;
  if (!profile) return (
    <SkeletonRegion className={CARD}>
      <div className="flex flex-col gap-4 sm:flex-row">
        <Bone className="h-16 w-16 shrink-0 !rounded-full" />
        <div className="grid flex-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i}><Bone className="mb-2 h-2.5 w-20" /><Bone className="h-8 rounded-lg" /></div>)}
        </div>
      </div>
    </SkeletonRegion>
  );
  return <ProfileForm profile={profile} />;
}

function ProfileForm({ profile }: { profile: HvProfile }) {
  const { t } = useLanguage();
  const { user, updateUser } = useAuth();
  const [name, setName] = useState(profile.name ?? "");
  const [job, setJob] = useState(profile.job_title ?? "");
  const [phone, setPhone] = useState(profile.phone ? prettyPhone(profile.phone) : "");
  const [photo, setPhoto] = useState(profile.photo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  async function pick(f: File | undefined) {
    if (!f) return;
    setError(""); setDone(false);
    try { setPhoto(await squarePhoto(f)); } catch { setError(t("prof.photo_bad")); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setDone(false);
    if (!name.trim()) return setError(t("admin.err_name_required"));
    const tel = phone.trim() ? normalizePhone(phone) : null;
    if (phone.trim() && !tel) return setError(t("company.err_phone"));
    setBusy(true);
    try {
      const p = await saveMyProfile({ name: name.trim(), job_title: job.trim() || null, phone: tel, photo });
      setMyProfile(p);
      setName(p.name ?? ""); setPhone(p.phone ? prettyPhone(p.phone) : "");
      // The name shown in the menu comes from the stored session.
      const token = getToken();
      if (user && token && p.name) updateUser({ access_token: token, user: { ...user, name: p.name } });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("admin.err_generic"));
    } finally { setBusy(false); }
  }

  const input = "w-full h-8 rounded-lg border border-slate-200 px-2.5 text-xs focus:outline-none focus:border-[#0a66c2]";
  const label = "mb-1 block text-xs font-semibold text-slate-600";
  return (
    <section className={CARD}>
      <h3 className="text-xs font-bold text-slate-900">{t("prof.title")}</h3>
      <p className="text-xs text-slate-600">{t("prof.hint")}</p>
      <form onSubmit={save} noValidate className="mt-2.5 flex flex-col gap-4 sm:flex-row">
        <div className="flex shrink-0 items-center gap-4 sm:w-24 sm:flex-col sm:gap-2">
          <button type="button" onClick={() => file.current?.click()} aria-label={t(photo ? "prof.photo_change" : "prof.photo_add")}
            className="relative h-16 w-16 shrink-0 rounded-full">
            {photo
              // eslint-disable-next-line @next/next/no-img-element -- a data URL
              ? <img src={photo} alt="" className="h-16 w-16 rounded-full object-cover" />
              : <span className="flex h-16 w-16 items-center justify-center rounded-full bg-ink-soft text-xl font-bold text-ink">{(name.trim() || profile.email)[0].toUpperCase()}</span>}
            <span className="absolute bottom-0 right-0 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-[#0a66c2] text-white"><Camera size={11} /></span>
          </button>
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          {photo && (
            <button type="button" onClick={() => { setPhoto(null); setDone(false); }}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-600"><Trash2 size={12} /> {t("prof.photo_remove")}</button>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block"><span className={label}>{t("common.name")}</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoComplete="name" className={input} /></label>
            <label className="block"><span className={label}>{t("prof.job")}</span>
              <input value={job} onChange={(e) => setJob(e.target.value)} maxLength={100} autoComplete="organization-title" className={input} /></label>
            <label className="block"><span className={label}>{t("common.phone")}</span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} inputMode="tel" autoComplete="tel" placeholder="0788 123 456" className={input} /></label>
            <label className="block"><span className={label}>{t("common.email")}</span>
              <input value={profile.email} readOnly className={`${input} bg-slate-50 text-slate-500`} />
              {profile.role !== "admin" && <span className="mt-1 block text-[11px] text-slate-500">{t("prof.email_hint")}</span>}</label>
          </div>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {done && <p role="status" className="flex items-center gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700"><CheckCircle2 size={14} /> {t("prof.saved")}</p>}
          <button type="submit" disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a66c2] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0958a8] disabled:opacity-50">
            {busy && <Spinner size={14} />} {t("common.save")}
          </button>
        </div>
      </form>
    </section>
  );
}
