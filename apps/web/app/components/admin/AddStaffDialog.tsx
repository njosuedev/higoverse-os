"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Eye, EyeOff, UserPlus, X } from "lucide-react";
import { createHvStaff, type AdminUser } from "@/lib/admin-api";
import Spinner from "@/app/components/ui/Spinner";

/** Adds Higoverse's own employees. Stays open after each one, so several can
 *  be added in a row. */
export default function AddStaffDialog({ t, onClose, onAdded }: {
  t: (k: string) => string; onClose: () => void; onAdded: (u: AdminUser) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  const [canTax, setCanTax] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setAdded("");
    if (!name.trim()) return setError(t("admin.err_name_required"));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError(t("admin.err_email_required"));
    if (password.length < 8) return setError(t("admin.err_password_min"));
    setBusy(true); setError("");
    try {
      const u = await createHvStaff({ name: name.trim(), email: email.trim(), password, can_edit_clients: canEdit, can_record_tax_payments: canTax });
      onAdded(u);
      setAdded(t("admin.staff_added").replace("{name}", () => u.name || u.email));
      setName(""); setEmail(""); setPassword(""); setShow(false); setCanEdit(false); setCanTax(false);
      nameRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("admin.err_generic"));
    } finally { setBusy(false); }
  }

  const input = "w-full h-10 rounded-lg border border-slate-200 px-3 text-sm focus:outline-none focus:border-[#0a66c2]";
  const label = "mb-1 block text-xs font-semibold text-slate-600";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={save} noValidate onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t("admin.add_staff")}
        className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-800"><UserPlus size={14} /> {t("admin.add_staff")}</h2>
          <button type="button" onClick={onClose} aria-label={t("common.close")} className="text-slate-400 hover:text-slate-600"><X size={16} /></button>
        </div>
        <div className="space-y-3 px-4 py-4">
          <p className="text-xs text-slate-500">{t("admin.staff_hint")}</p>
          {added && <p role="status" className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800"><CheckCircle2 size={14} className="shrink-0" /> {added}</p>}
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <label className="block">
            <span className={label}>{t("common.name")}</span>
            <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoFocus autoComplete="off" className={input} />
          </label>
          <label className="block">
            <span className={label}>{t("common.email")}</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className={input} />
          </label>
          <div>
            <label htmlFor="hv-staff-password" className={label}>{t("team.password")}</label>
            <div className="relative">
              <input id="hv-staff-password" type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
                maxLength={128} autoComplete="new-password" placeholder={t("admin.min_8_chars")} className={`${input} pr-10`} />
              <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-label={t(show ? "admin.hide_password" : "admin.show_password")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                {show ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3 py-2.5">
            <input type="checkbox" checked={canEdit} onChange={(e) => setCanEdit(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#0a66c2]" />
            <span>
              <span className="block text-sm font-medium text-slate-800">{t("perm.edit_clients")}</span>
              <span className="block text-xs text-slate-500">{t("perm.edit_clients_hint")}</span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3 py-2.5">
            <input type="checkbox" checked={canTax} onChange={(e) => setCanTax(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#0a66c2]" />
            <span>
              <span className="block text-sm font-medium text-slate-800">{t("perm.tax_payments")}</span>
              <span className="block text-xs text-slate-500">{t("perm.tax_payments_hint")}</span>
            </span>
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
            {t("common.close")}
          </button>
          <button type="submit" disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-[#0a66c2] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0958a8] disabled:opacity-50">
            {busy && <Spinner size={12} />} {t("common.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
